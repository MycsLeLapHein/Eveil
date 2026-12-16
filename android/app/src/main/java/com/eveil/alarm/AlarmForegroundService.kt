package com.eveil.alarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import androidx.core.app.NotificationCompat

class AlarmForegroundService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null
    private var ownedAudioSession: Int? = null
    private var activeAlarmId: String = ""

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action == ACTION_STOP) {
            AntiCheatPrefs.isAlarmRinging = false
            AlarmAudioPlayer.stop(ownedAudioSession)
            ownedAudioSession = null
            WatchNotifier.stop(this)
            releaseWakeLock()
            isRunning = false
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        if (action == ACTION_GUARD) {
            // Garde le service au premier plan quand l'alarme a été lancée alors que l'app était déjà ouverte,
            // afin que onTaskRemoved puisse rouvrir l'app si l'utilisateur la ferme depuis les récents.
            isRunning = true
            AntiCheatPrefs.isAlarmRinging = true
            val alarmId = intent?.getStringExtra(EXTRA_ALARM_ID) ?: activeAlarmId
            activeAlarmId = alarmId
            val label = intent?.getStringExtra(EXTRA_LABEL) ?: "Réveil"

            acquireWakeLock()
            createChannel()

            val fullScreenPendingIntent = MainActivity.createOpenAppPendingIntent(
                context = this,
                requestCode = alarmId.hashCode(),
                alarmId = alarmId
            )

            val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Éveil — $label")
                .setContentText("Terminez votre défi pour couper la sonnerie")
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setOngoing(true)
                .setFullScreenIntent(fullScreenPendingIntent, true)
                .setContentIntent(fullScreenPendingIntent)
                .build()

            startForeground(NOTIFICATION_ID, notification)
            return START_STICKY
        }

        isRunning = true
        AntiCheatPrefs.isAlarmRinging = true
        val alarmId = intent?.getStringExtra(EXTRA_ALARM_ID) ?: ""
        activeAlarmId = alarmId
        val label = intent?.getStringExtra(EXTRA_LABEL) ?: "Réveil"
        val ringtone = intent?.getStringExtra(EXTRA_RINGTONE) ?: "aube-carillon"
        val volume = intent?.getFloatExtra(EXTRA_VOLUME, 0.85f) ?: 0.85f
        val crescendo = intent?.getBooleanExtra(EXTRA_CRESCENDO, true) ?: true
        val watchVibration = intent?.getBooleanExtra(EXTRA_WATCH_VIBRATION, true) ?: true

        acquireWakeLock()
        createChannel()

        val fullScreenIntent = MainActivity.createOpenAppIntent(
            context = this,
            alarmId = alarmId
        )

        val fullScreenPendingIntent = MainActivity.createOpenAppPendingIntent(
            context = this,
            requestCode = alarmId.hashCode(),
            alarmId = alarmId
        )

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Éveil — $label")
            .setContentText("Terminez votre défi pour couper la sonnerie")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(true)
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .setContentIntent(fullScreenPendingIntent)
            .build()

        startForeground(NOTIFICATION_ID, notification)

        ownedAudioSession = AlarmAudioPlayer.start(
            context = this,
            ringtoneId = ringtone,
            volume = volume,
            crescendo = crescendo,
            vibrate = true,
            lockVolume = AntiCheatPrefs.preventVolumeDown(this)
        )

        if (watchVibration) {
            WatchNotifier.startRingingPulses(this, label, alarmId)
        }

        // Bring UI above other apps & lock screen immediately (Android 15+ safe via 1px overlay)
        launchActivityWithOverlay(this, fullScreenIntent)

        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (AntiCheatPrefs.isAlarmRinging && AntiCheatPrefs.preventAppExit(this)) {
            val reopen = MainActivity.createOpenAppIntent(
                context = this,
                alarmId = activeAlarmId.ifBlank { null }
            )
            launchActivityWithOverlay(this, reopen)
        }
    }

    override fun onDestroy() {
        isRunning = false
        AlarmAudioPlayer.stop(ownedAudioSession)
        ownedAudioSession = null
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "Eveil::AlarmWakeLock"
        ).apply {
            acquire(10 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        wakeLock = null
    }

    private fun createChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Alarmes Éveil",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Déclenchement des alarmes en plein écran"
            setSound(null, null)
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        manager.createNotificationChannel(channel)
    }

    companion object {
        @Volatile
        var isRunning: Boolean = false

        const val CHANNEL_ID = "eveil_alarm_channel"
        const val NOTIFICATION_ID = 4201
        const val ACTION_STOP = "com.eveil.alarm.ACTION_STOP"
        const val ACTION_GUARD = "com.eveil.alarm.ACTION_GUARD"
        const val EXTRA_ALARM_ID = "extra_alarm_id"
        const val EXTRA_LABEL = "extra_label"
        const val EXTRA_RINGTONE = "extra_ringtone"
        const val EXTRA_VOLUME = "extra_volume"
        const val EXTRA_CRESCENDO = "extra_crescendo"
        const val EXTRA_WATCH_VIBRATION = "extra_watch_vibration"
        const val EXTRA_IS_WAKE_CHECK = "extra_is_wake_check"

        private val mainHandler = Handler(Looper.getMainLooper())

        /**
         * Ouvre une activité par-dessus les autres apps (compatible Android 15+).
         * Depuis Android 15, lancer une activité depuis l'arrière-plan via SYSTEM_ALERT_WINDOW
         * nécessite qu'une fenêtre de superposition visible soit attachée au moment du lancement.
         * On pose donc une fenêtre quasi invisible de 1 px le temps de lancer l'activité, puis on la retire.
         */
        fun launchActivityWithOverlay(context: Context, intent: Intent) {
            val appCtx = context.applicationContext
            val runLaunch = Runnable {
                val overlay = showLaunchOverlay(appCtx)
                try {
                    appCtx.startActivity(intent)
                } catch (_: Exception) {
                }
                if (overlay != null) {
                    mainHandler.postDelayed({
                        try {
                            (appCtx.getSystemService(Context.WINDOW_SERVICE) as WindowManager)
                                .removeView(overlay)
                        } catch (_: Exception) {
                        }
                    }, 2200L)
                }
            }
            if (Looper.myLooper() == Looper.getMainLooper()) {
                runLaunch.run()
            } else {
                mainHandler.post(runLaunch)
            }
        }

        private fun showLaunchOverlay(context: Context): View? {
            if (!Settings.canDrawOverlays(context)) return null
            return try {
                val view = View(context).apply { alpha = 0.01f }
                val params = WindowManager.LayoutParams(
                    1,
                    1,
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                        WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                    PixelFormat.TRANSLUCENT
                ).apply { gravity = Gravity.TOP or Gravity.START }
                (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager)
                    .addView(view, params)
                view
            } catch (_: Exception) {
                null
            }
        }

        fun ensureGuardRunning(context: Context, alarmId: String, label: String) {
            val intent = Intent(context, AlarmForegroundService::class.java).apply {
                action = ACTION_GUARD
                putExtra(EXTRA_ALARM_ID, alarmId)
                putExtra(EXTRA_LABEL, label)
            }
            try {
                androidx.core.content.ContextCompat.startForegroundService(context, intent)
            } catch (_: Exception) {
            }
        }

        fun stopIfRunning(context: Context) {
            if (!isRunning) return
            isRunning = false
            try {
                context.stopService(Intent(context, AlarmForegroundService::class.java))
            } catch (_: Exception) {
            }
        }
    }
}
