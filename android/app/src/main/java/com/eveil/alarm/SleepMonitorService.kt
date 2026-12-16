package com.eveil.alarm

import android.Manifest
import android.app.AlarmManager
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
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

class SleepMonitorService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null
    private var captureThread: Thread? = null
    private val capturing = AtomicBoolean(false)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_RESTORE
        if (action == ACTION_STOP) {
            cancelWatchdog(this)
            stopCaptureAndWait()
            markStopped(this)
            notifyListener(this)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        // Purge any previous week's temporary clips (Lundi -> Dimanche cycle)
        SleepAudioStorage.cleanupExpiredWeeks(this)

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val wasRunningInPrefs = prefs.getBoolean(KEY_RUNNING, false)
        val savedStartedAt = prefs.getLong(KEY_STARTED_AT, 0L)
        val savedMicEnabled = prefs.getBoolean(KEY_MIC_ENABLED, false)

        // If Android/MIUI restarted this service with intent == null or watchdog fired, restore saved state!
        val isRestore = (intent == null || action == ACTION_RESTORE || action == ACTION_WATCHDOG)
        if (isRestore && !wasRunningInPrefs) {
            stopSelf()
            return START_NOT_STICKY
        }

        val startedAt = if (isRestore && savedStartedAt > 0L) {
            savedStartedAt
        } else {
            intent?.getLongExtra(EXTRA_STARTED_AT, if (savedStartedAt > 0L) savedStartedAt else System.currentTimeMillis())
                ?: System.currentTimeMillis()
        }
        val micRequested = if (isRestore) {
            savedMicEnabled
        } else {
            intent?.getBooleanExtra(EXTRA_MIC_ENABLED, savedMicEnabled) ?: savedMicEnabled
        }

        val hasMicPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        var useMic = micRequested && hasMicPerm

        ensureChannel()
        val alreadyForeground = isRunning
        if (!alreadyForeground || action == ACTION_START) {
            val notification = buildNotification(useMic)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val desiredType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && useMic) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                } else {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                }
                try {
                    startForeground(NOTIFICATION_ID, notification, desiredType)
                } catch (_: SecurityException) {
                    // Android 14/15 interdit parfois de (re)démarrer un FGS MICROPHONE depuis l'arrière-plan :
                    // on bascule proprement en MEDIA_PLAYBACK pour ne jamais interrompre la session de nuit.
                    useMic = false
                    try {
                        startForeground(
                            NOTIFICATION_ID,
                            buildNotification(false),
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                        )
                    } catch (_: Exception) {
                        stopSelf()
                        return START_NOT_STICKY
                    }
                }
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }

        acquireWakeLock()

        val isSameSession = wasRunningInPrefs && savedStartedAt == startedAt
        if (!isSameSession) {
            currentPeaks = 0
            synchronized(dataLock) {
                recentEvents.clear()
                recordedClips.clear()
            }
            prefs.edit()
                .putBoolean(KEY_RUNNING, true)
                .putLong(KEY_STARTED_AT, startedAt)
                .putBoolean(KEY_MIC_ENABLED, micRequested)
                .putInt(KEY_PEAKS, 0)
                .putString(KEY_EVENTS_JSON, "[]")
                .putString(KEY_CLIPS_JSON, "[]")
                .apply()
        } else {
            currentPeaks = prefs.getInt(KEY_PEAKS, currentPeaks)
            restoreListsFromPrefs(prefs)
            prefs.edit()
                .putBoolean(KEY_RUNNING, true)
                .putBoolean(KEY_MIC_ENABLED, micRequested)
                .apply()
        }

        isRunning = true
        activeStartedAt = startedAt
        micEnabledFlag = micRequested
        micActiveFlag = useMic
        currentLevel = 0

        scheduleWatchdog(this)

        if (useMic) {
            if (!capturing.get() || captureThread?.isAlive != true) {
                stopCaptureAndWait()
                startMicCapture(startedAt)
            }
        } else {
            stopCaptureAndWait()
        }

        notifyListener(this)
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        // If user swipes Éveil away from Recents during the night, keep SleepMonitorService running
        if (isRunning) {
            scheduleWatchdog(this, delayMs = 4_000L)
        }
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "eveil:sleep_monitor").apply {
                setReferenceCounted(false)
                acquire(16L * 60L * 60L * 1000L)
            }
        } catch (_: Exception) {
        }
    }

    private fun startMicCapture(sessionStartedAt: Long) {
        capturing.set(true)
        val appCtx = applicationContext
        val weekKey = SleepAudioStorage.getMondayWeekKey(sessionStartedAt)
        val sessionFolderName = "${weekKey}_${sessionStartedAt}"
        val sessionDir = File(SleepAudioStorage.clipsRoot(appCtx), sessionFolderName).apply { mkdirs() }

        captureThread = Thread({
            captureThreadAlive = true
            val sampleRate = SleepAudioStorage.SAMPLE_RATE
            val chunkSamples = 2048 // ~128 ms per read
            val chunkBytes = chunkSamples * 2
            val preRollMaxChunks = 16 // ~2.0 seconds pre-roll so the first syllable is never cut off
            val preRollQueue = ArrayDeque<ByteArray>(preRollMaxChunks + 2)
            val timeFmt = SimpleDateFormat("HH:mm", Locale.FRANCE)
            val fileTimeFmt = SimpleDateFormat("HHmmss", Locale.US)

            var activeClipFile: File? = null
            var activeClipOut: FileOutputStream? = null
            var activeClipBytes = 0L
            var activeClipStartMs = 0L
            var activeClipPeakLevel = 0
            var lastVoiceMs = 0L
            var lastPeakCountMs = 0L
            var lastEmitMs = 0L

            fun finalizeCurrentClip() {
                val file = activeClipFile ?: return
                val out = activeClipOut
                activeClipFile = null
                activeClipOut = null
                val pcmBytes = activeClipBytes
                val startedMs = activeClipStartMs
                val peak = activeClipPeakLevel
                activeClipBytes = 0L
                activeClipStartMs = 0L
                activeClipPeakLevel = 0

                try {
                    out?.flush()
                    out?.close()
                } catch (_: Exception) {
                }

                // Keep clips at least ~1.2 seconds long (> 38 KB PCM)
                if (pcmBytes < 38_400L) {
                    file.delete()
                    return
                }

                try {
                    SleepAudioStorage.finalizeWavFile(file, pcmBytes)
                    val durationSec = max(1, (pcmBytes / (sampleRate * 2L)).toInt())
                    val relativePath = "$sessionFolderName/${file.name}"
                    val clipJson = JSONObject().apply {
                        put("id", "clip_${startedMs}")
                        put("fileName", file.name)
                        put("relativePath", relativePath)
                        put("url", "https://appassets.androidplatform.net/sleep-clips/$relativePath")
                        put("time", timeFmt.format(Date(startedMs)))
                        put("durationSec", durationSec)
                        put("peakLevel", peak)
                        put("weekKey", weekKey)
                    }

                    val clipsJsonStr = synchronized(dataLock) {
                        recordedClips.add(0, clipJson)
                        while (recordedClips.size > MAX_CLIPS_PER_NIGHT) {
                            val oldest = recordedClips.removeAt(recordedClips.lastIndex)
                            val oldRel = oldest.optString("relativePath", "")
                            if (oldRel.isNotBlank()) {
                                SleepAudioStorage.deleteClip(appCtx, oldRel)
                            }
                        }
                        JSONArray(recordedClips).toString()
                    }

                    appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putString(KEY_CLIPS_JSON, clipsJsonStr)
                        .apply()

                    notifyListener(appCtx)
                } catch (_: Exception) {
                    file.delete()
                }
            }

            // Outer recovery loop: if Android/MIUI temporarily interrupts AudioRecord, recover cleanly!
            while (capturing.get()) {
                val minBuf = AudioRecord.getMinBufferSize(
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                )
                if (minBuf <= 0) {
                    micActiveFlag = false
                    notifyListener(appCtx)
                    try {
                        Thread.sleep(2000L)
                    } catch (_: InterruptedException) {
                        break
                    }
                    continue
                }

                val bufferSize = maxOf(minBuf * 2, chunkBytes * 2)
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
                    try {
                        Thread.sleep(2000L)
                    } catch (_: InterruptedException) {
                        break
                    }
                    continue
                }

                val pcm = ShortArray(chunkSamples)
                var consecutiveErrors = 0

                try {
                    recorder.startRecording()
                    micActiveFlag = true
                    notifyListener(appCtx)

                    while (capturing.get()) {
                        val read = recorder.read(pcm, 0, pcm.size)
                        if (read <= 0) {
                            consecutiveErrors++
                            if (consecutiveErrors >= 15) {
                                // AudioRecord died — break inner loop to cleanly recreate it
                                break
                            }
                            Thread.sleep(80L)
                            continue
                        }
                        consecutiveErrors = 0

                        // Compute RMS level & convert to little-endian PCM16 bytes
                        val byteBuf = ByteArray(read * 2)
                        var sumSq = 0.0
                        for (i in 0 until read) {
                            val s = pcm[i]
                            val norm = s / 32768.0
                            sumSq += norm * norm
                            byteBuf[i * 2] = (s.toInt() and 0xFF).toByte()
                            byteBuf[i * 2 + 1] = ((s.toInt() shr 8) and 0xFF).toByte()
                        }
                        val rms = sqrt(sumSq / read)
                        val level = min(100, (rms * 420.0).roundToInt())
                        currentLevel = level

                        val now = System.currentTimeMillis()
                        var stateChanged = false

                        // Count sound peaks
                        if (level >= PEAK_THRESHOLD && now - lastPeakCountMs > PEAK_COOLDOWN_MS) {
                            lastPeakCountMs = now
                            currentPeaks += 1
                            val eventEntry = JSONObject().apply {
                                put("time", timeFmt.format(Date(now)))
                                put("level", level)
                            }
                            val eventsJsonStr = synchronized(dataLock) {
                                recentEvents.add(0, eventEntry)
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
                            stateChanged = true
                        }

                        // Voice-activated WAV clip recording with 2s pre-roll & 3.5s tail
                        if (activeClipOut == null) {
                            preRollQueue.addLast(byteBuf)
                            while (preRollQueue.size > preRollMaxChunks) {
                                preRollQueue.removeFirst()
                            }
                            if (level >= CLIP_TRIGGER_THRESHOLD) {
                                val clipName = "clip_${fileTimeFmt.format(Date(now))}_${now % 1000}.wav"
                                val newFile = File(sessionDir, clipName)
                                try {
                                    val fos = SleepAudioStorage.createWavFile(newFile)
                                    var written = 0L
                                    for (preChunk in preRollQueue) {
                                        fos.write(preChunk)
                                        written += preChunk.size
                                    }
                                    preRollQueue.clear()
                                    activeClipFile = newFile
                                    activeClipOut = fos
                                    activeClipBytes = written
                                    activeClipStartMs = now
                                    activeClipPeakLevel = level
                                    lastVoiceMs = now
                                } catch (_: Exception) {
                                    newFile.delete()
                                }
                            }
                        } else {
                            try {
                                activeClipOut?.write(byteBuf)
                                activeClipBytes += byteBuf.size
                                if (level > activeClipPeakLevel) {
                                    activeClipPeakLevel = level
                                }
                                if (level >= CLIP_KEEPALIVE_THRESHOLD) {
                                    lastVoiceMs = now
                                }
                                val clipElapsedMs = now - activeClipStartMs
                                val silenceElapsedMs = now - lastVoiceMs
                                if (silenceElapsedMs >= CLIP_SILENCE_TAIL_MS || clipElapsedMs >= MAX_CLIP_DURATION_MS) {
                                    finalizeCurrentClip()
                                }
                            } catch (_: Exception) {
                                finalizeCurrentClip()
                            }
                        }

                        if (stateChanged || now - lastEmitMs >= 200L) {
                            lastEmitMs = now
                            notifyListener(appCtx)
                        }
                    }
                } catch (_: InterruptedException) {
                    break
                } catch (_: Exception) {
                    // Recover after short pause
                    try {
                        Thread.sleep(1500L)
                    } catch (_: InterruptedException) {
                        break
                    }
                } finally {
                    finalizeCurrentClip()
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
                }
            }

            finalizeCurrentClip()
            captureThreadAlive = false
            micActiveFlag = false
            currentLevel = 0
            notifyListener(appCtx)
        }, "eveil-sleep-mic").apply {
            isDaemon = true
            start()
        }
    }

    private fun stopCaptureAndWait() {
        capturing.set(false)
        val t = captureThread
        captureThread = null
        t?.interrupt()
        try {
            t?.join(1500L)
        } catch (_: InterruptedException) {
        }
        captureThreadAlive = false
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
                description = "Maintient le suivi du sommeil et l’enregistrement sonore local pendant la nuit"
                setSound(null, null)
                enableVibration(false)
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(useMic: Boolean): Notification {
        val pi = MainActivity.createOpenAppPendingIntent(
            context = this,
            requestCode = 501,
            openTab = "tracking"
        )
        val text = if (useMic) {
            "Enregistrement des bruits nocturnes actif · 100 % local"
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
        stopCaptureAndWait()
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
        const val ACTION_RESTORE = "com.eveil.alarm.ACTION_RESTORE_SLEEP"
        const val ACTION_WATCHDOG = "com.eveil.alarm.ACTION_WATCHDOG_SLEEP"
        const val EXTRA_STARTED_AT = "started_at"
        const val EXTRA_MIC_ENABLED = "mic_enabled"

        private const val CHANNEL_ID = "eveil_sleep_tracking_channel"
        private const val NOTIFICATION_ID = 7703
        private const val WATCHDOG_REQ_CODE = 7704
        private const val WATCHDOG_INTERVAL_MS = 15L * 60L * 1000L

        private const val PREFS_NAME = "eveil_sleep_monitor_prefs"
        private const val KEY_RUNNING = "running"
        private const val KEY_STARTED_AT = "started_at"
        private const val KEY_MIC_ENABLED = "mic_enabled"
        private const val KEY_PEAKS = "peaks"
        private const val KEY_EVENTS_JSON = "events_json"
        private const val KEY_CLIPS_JSON = "clips_json"

        private const val PEAK_THRESHOLD = 32
        private const val PEAK_COOLDOWN_MS = 4000L
        private const val CLIP_TRIGGER_THRESHOLD = 26
        private const val CLIP_KEEPALIVE_THRESHOLD = 18
        private const val CLIP_SILENCE_TAIL_MS = 3500L
        private const val MAX_CLIP_DURATION_MS = 60_000L
        private const val MAX_EVENTS = 80
        private const val MAX_CLIPS_PER_NIGHT = 45

        private val dataLock = Any()
        private val recentEvents = mutableListOf<JSONObject>()
        private val recordedClips = mutableListOf<JSONObject>()

        @Volatile
        private var isRunning = false

        @Volatile
        private var activeStartedAt = 0L

        @Volatile
        private var micEnabledFlag = false

        @Volatile
        private var micActiveFlag = false

        @Volatile
        private var captureThreadAlive = false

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
            cancelWatchdog(context)
            val wasRunning = isRunning || context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_RUNNING, false)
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

        fun ensureRunningIfExpected(context: Context) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            if (!prefs.getBoolean(KEY_RUNNING, false)) return

            // Si le service tourne déjà sainement (et que le fil micro est vivant si demandé),
            // ne PAS rappeler startForegroundService en arrière-plan (évite SecurityException Android 14/15) :
            // on se contente de réarmer le watchdog pour les 15 prochaines minutes.
            val micExpected = prefs.getBoolean(KEY_MIC_ENABLED, false) &&
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
            if (isRunning && (!micExpected || captureThreadAlive)) {
                scheduleWatchdog(context)
                return
            }

            val intent = Intent(context, SleepMonitorService::class.java).apply {
                action = ACTION_WATCHDOG
            }
            try {
                if (isRunning) {
                    context.startService(intent)
                } else {
                    ContextCompat.startForegroundService(context, intent)
                }
            } catch (_: Exception) {
                scheduleWatchdog(context)
            }
        }

        private fun scheduleWatchdog(context: Context, delayMs: Long = WATCHDOG_INTERVAL_MS) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pi = watchdogPendingIntent(context)
            val triggerAt = SystemClock.elapsedRealtime() + delayMs
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (_: Exception) {
                try {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } catch (_: Exception) {
                }
            }
        }

        private fun cancelWatchdog(context: Context) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            am.cancel(watchdogPendingIntent(context))
        }

        private fun watchdogPendingIntent(context: Context): PendingIntent {
            val intent = Intent(context, SleepWatchdogReceiver::class.java)
            return PendingIntent.getBroadcast(
                context,
                WATCHDOG_REQ_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun restoreListsFromPrefs(prefs: android.content.SharedPreferences) {
            synchronized(dataLock) {
                if (recentEvents.isEmpty()) {
                    try {
                        val arr = JSONArray(prefs.getString(KEY_EVENTS_JSON, "[]") ?: "[]")
                        for (i in 0 until arr.length()) {
                            arr.optJSONObject(i)?.let { recentEvents.add(it) }
                        }
                    } catch (_: Exception) {
                    }
                }
                if (recordedClips.isEmpty()) {
                    try {
                        val arr = JSONArray(prefs.getString(KEY_CLIPS_JSON, "[]") ?: "[]")
                        for (i in 0 until arr.length()) {
                            arr.optJSONObject(i)?.let { recordedClips.add(it) }
                        }
                    } catch (_: Exception) {
                    }
                }
            }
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
            val eventsArray = synchronized(dataLock) {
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
            val clipsArray = synchronized(dataLock) {
                if (recordedClips.isNotEmpty()) {
                    JSONArray(recordedClips)
                } else {
                    try {
                        JSONArray(prefs.getString(KEY_CLIPS_JSON, "[]") ?: "[]")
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
                put("audioClips", clipsArray)
            }.toString()
        }

        private fun notifyListener(context: Context) {
            val cb = liveListener ?: return
            cb(getSnapshotJson(context))
        }
    }
}
