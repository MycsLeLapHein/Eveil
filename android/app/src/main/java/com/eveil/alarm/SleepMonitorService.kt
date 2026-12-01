package com.eveil.alarm

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

class SleepMonitorService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null
    private var captureThread: Thread? = null
    private val capturing = AtomicBoolean(false)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_START
        if (action == ACTION_STOP) {
            stopCapture()
            markStopped(this)
            notifyListener(this)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val startedAt = intent?.getLongExtra(EXTRA_STARTED_AT, System.currentTimeMillis())
            ?: System.currentTimeMillis()
        val micRequested = intent?.getBooleanExtra(EXTRA_MIC_ENABLED, false) ?: false
        val hasMicPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        val useMic = micRequested && hasMicPerm

        ensureChannel()
        val notification = buildNotification(useMic)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val fgType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && useMic) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            }
            startForeground(NOTIFICATION_ID, notification, fgType)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        acquireWakeLock()

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val prevStartedAt = prefs.getLong(KEY_STARTED_AT, 0L)
        val isSameSession = prefs.getBoolean(KEY_RUNNING, false) && prevStartedAt == startedAt

        if (!isSameSession) {
            currentPeaks = 0
            synchronized(eventsLock) {
                recentEvents.clear()
            }
            prefs.edit()
                .putBoolean(KEY_RUNNING, true)
                .putLong(KEY_STARTED_AT, startedAt)
                .putBoolean(KEY_MIC_ENABLED, micRequested)
                .putInt(KEY_PEAKS, 0)
                .putString(KEY_EVENTS_JSON, "[]")
                .apply()
        } else {
            currentPeaks = prefs.getInt(KEY_PEAKS, currentPeaks)
            prefs.edit()
                .putBoolean(KEY_MIC_ENABLED, micRequested)
                .apply()
        }

        isRunning = true
        activeStartedAt = startedAt
        micEnabledFlag = micRequested
        micActiveFlag = useMic
        currentLevel = 0

        stopCapture()
        if (useMic) {
            startMicCapture()
        }
        notifyListener(this)

        return START_STICKY
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "eveil:sleep_monitor").apply {
            setReferenceCounted(false)
            acquire(14L * 60L * 60L * 1000L) // up to 14 hours
        }
    }

    private fun startMicCapture() {
        capturing.set(true)
        val appCtx = applicationContext
        captureThread = Thread({
            val sampleRate = 16000
            val minBuf = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            )
            if (minBuf <= 0) {
                micActiveFlag = false
                notifyListener(appCtx)
                return@Thread
            }
            val bufferSize = maxOf(minBuf * 2, 4096)
            val recorder = try {
                @Suppress("MissingPermission")
                AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferSize
                )
            } catch (_: Exception) {
                null
            }

            if (recorder == null || recorder.state != AudioRecord.STATE_INITIALIZED) {
                recorder?.release()
                micActiveFlag = false
                notifyListener(appCtx)
                return@Thread
            }

            val pcm = ShortArray(2048)
            var lastPeakAt = 0L
            var lastEmitAt = 0L
            val timeFmt = SimpleDateFormat("HH:mm", Locale.FRANCE)

            try {
                recorder.startRecording()
                micActiveFlag = true
                notifyListener(appCtx)

                while (capturing.get()) {
                    val read = recorder.read(pcm, 0, pcm.size)
                    if (read <= 0) {
                        Thread.sleep(60)
                        continue
                    }
                    var sumSq = 0.0
                    for (i in 0 until read) {
                        val norm = pcm[i] / 32768.0
                        sumSq += norm * norm
                    }
                    val rms = sqrt(sumSq / read)
                    // Calibrated gain so normal bedroom noise sits at 5-20% and snores/claps hit 45-95%
                    val level = min(100, (rms * 380.0).roundToInt())
                    currentLevel = level

                    val now = System.currentTimeMillis()
                    var recordedPeak = false
                    if (level >= PEAK_THRESHOLD && now - lastPeakAt > PEAK_COOLDOWN_MS) {
                        lastPeakAt = now
                        currentPeaks += 1
                        val entry = JSONObject().apply {
                            put("time", timeFmt.format(Date(now)))
                            put("level", level)
                        }
                        val eventsJsonStr = synchronized(eventsLock) {
                            recentEvents.add(0, entry)
                            while (recentEvents.size > MAX_EVENTS) {
                                recentEvents.removeAt(recentEvents.lastIndex)
                            }
                            JSONArray(recentEvents).toString()
                        }
                        appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                            .edit()
                            .putInt(KEY_PEAKS, currentPeaks)
                            .putString(KEY_EVENTS_JSON, eventsJsonStr)
                            .apply()
                        recordedPeak = true
                    }

                    if (recordedPeak || now - lastEmitAt >= 180L) {
                        lastEmitAt = now
                        notifyListener(appCtx)
                    }
                }
            } catch (_: Exception) {
            } finally {
                try {
                    if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                        recorder.stop()
                    }
                } catch (_: Exception) {
                }
                try {
                    recorder.release()
                } catch (_: Exception) {
                }
                micActiveFlag = false
                currentLevel = 0
            }
        }, "eveil-sleep-mic").apply {
            isDaemon = true
            start()
        }
    }

    private fun stopCapture() {
        capturing.set(false)
        captureThread?.interrupt()
        captureThread = null
        currentLevel = 0
        micActiveFlag = false
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Suivi nocturne Éveil",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Maintient le suivi du sommeil et la détection sonore pendant la nuit"
                setSound(null, null)
                enableVibration(false)
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(useMic: Boolean): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            501,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val text = if (useMic) {
            "Détection sonore locale active · aucun audio envoyé"
        } else {
            "Chronométrage de la nuit actif"
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Éveil · Suivi de nuit en cours")
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(pi)
            .build()
    }

    override fun onDestroy() {
        stopCapture()
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        wakeLock = null
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "com.eveil.alarm.ACTION_START_SLEEP"
        const val ACTION_STOP = "com.eveil.alarm.ACTION_STOP_SLEEP"
        const val EXTRA_STARTED_AT = "started_at"
        const val EXTRA_MIC_ENABLED = "mic_enabled"

        private const val CHANNEL_ID = "eveil_sleep_tracking_channel"
        private const val NOTIFICATION_ID = 7703
        private const val PREFS_NAME = "eveil_sleep_monitor_prefs"
        private const val KEY_RUNNING = "running"
        private const val KEY_STARTED_AT = "started_at"
        private const val KEY_MIC_ENABLED = "mic_enabled"
        private const val KEY_PEAKS = "peaks"
        private const val KEY_EVENTS_JSON = "events_json"

        private const val PEAK_THRESHOLD = 36
        private const val PEAK_COOLDOWN_MS = 4000L
        private const val MAX_EVENTS = 60

        private val eventsLock = Any()
        private val recentEvents = mutableListOf<JSONObject>()

        @Volatile
        private var isRunning = false

        @Volatile
        private var activeStartedAt = 0L

        @Volatile
        private var micEnabledFlag = false

        @Volatile
        private var micActiveFlag = false

        @Volatile
        private var currentLevel = 0

        @Volatile
        private var currentPeaks = 0

        @Volatile
        private var liveListener: ((String) -> Unit)? = null

        fun setListener(listener: ((String) -> Unit)?) {
            liveListener = listener
        }

        fun start(context: Context, startedAtMs: Long, micEnabled: Boolean) {
            val intent = Intent(context, SleepMonitorService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_STARTED_AT, startedAtMs)
                putExtra(EXTRA_MIC_ENABLED, micEnabled)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val wasRunning = isRunning
            markStopped(context)
            if (wasRunning) {
                val intent = Intent(context, SleepMonitorService::class.java).apply {
                    action = ACTION_STOP
                }
                try {
                    context.startService(intent)
                } catch (_: Exception) {
                }
            }
            notifyListener(context)
        }

        private fun markStopped(context: Context) {
            isRunning = false
            micActiveFlag = false
            currentLevel = 0
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_RUNNING, false)
                .apply()
        }

        fun getSnapshotJson(context: Context): String {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val running = isRunning || prefs.getBoolean(KEY_RUNNING, false)
            val startedAt = if (activeStartedAt > 0L) activeStartedAt else prefs.getLong(KEY_STARTED_AT, 0L)
            val micEnabled = if (isRunning) micEnabledFlag else prefs.getBoolean(KEY_MIC_ENABLED, false)
            val peaks = if (isRunning) currentPeaks else prefs.getInt(KEY_PEAKS, 0)
            val eventsArray = synchronized(eventsLock) {
                if (recentEvents.isNotEmpty()) {
                    JSONArray(recentEvents)
                } else {
                    try {
                        JSONArray(prefs.getString(KEY_EVENTS_JSON, "[]") ?: "[]")
                    } catch (_: Exception) {
                        JSONArray()
                    }
                }
            }
            return JSONObject().apply {
                put("running", running)
                put("startedAt", startedAt)
                put("micEnabled", micEnabled)
                put("micActive", micActiveFlag)
                put("level", currentLevel)
                put("soundPeaks", peaks)
                put("soundEvents", eventsArray)
            }.toString()
        }

        private fun notifyListener(context: Context) {
            val cb = liveListener ?: return
            cb(getSnapshotJson(context))
        }
    }
}
