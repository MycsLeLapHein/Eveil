package com.eveil.alarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val scheduledId = intent.getStringExtra(AlarmScheduler.EXTRA_SCHEDULED_ID)
            ?: intent.getStringExtra(AlarmForegroundService.EXTRA_ALARM_ID)
        val isWakeCheck = intent.getBooleanExtra(AlarmForegroundService.EXTRA_IS_WAKE_CHECK, false)

        if (isWakeCheck) {
            val alarmId = intent.getStringExtra(AlarmForegroundService.EXTRA_ALARM_ID) ?: ""
            val label = intent.getStringExtra(AlarmForegroundService.EXTRA_LABEL) ?: "Réveil"
            AlarmAudioPlayer.playCheckChime()
            WatchNotifier.sendSinglePulse(
                context,
                "Éveil · Vérification ($label)",
                "Êtes-vous bien réveillé(e) ? Confirmez dans 60 s"
            )
            val openIntent = MainActivity.createOpenAppIntent(
                context = context,
                wakeCheckAlarmId = alarmId
            )
            AlarmForegroundService.launchActivityWithOverlay(context, openIntent)
            try {
                AlarmScheduler.onAlarmFired(context, scheduledId)
            } catch (_: Exception) {
            }
            return
        }

        val serviceIntent = Intent(context, AlarmForegroundService::class.java).apply {
            putExtra(
                AlarmForegroundService.EXTRA_ALARM_ID,
                intent.getStringExtra(AlarmForegroundService.EXTRA_ALARM_ID)
            )
            putExtra(
                AlarmForegroundService.EXTRA_LABEL,
                intent.getStringExtra(AlarmForegroundService.EXTRA_LABEL)
            )
            putExtra(
                AlarmForegroundService.EXTRA_RINGTONE,
                intent.getStringExtra(AlarmForegroundService.EXTRA_RINGTONE)
            )
            putExtra(
                AlarmForegroundService.EXTRA_VOLUME,
                intent.getFloatExtra(AlarmForegroundService.EXTRA_VOLUME, 0.85f)
            )
            putExtra(
                AlarmForegroundService.EXTRA_CRESCENDO,
                intent.getBooleanExtra(AlarmForegroundService.EXTRA_CRESCENDO, true)
            )
            putExtra(
                AlarmForegroundService.EXTRA_WATCH_VIBRATION,
                intent.getBooleanExtra(AlarmForegroundService.EXTRA_WATCH_VIBRATION, true)
            )
        }
        ContextCompat.startForegroundService(context, serviceIntent)
        // Reprogramme tout de suite la prochaine occurrence d'un réveil récurrent, même si
        // l'app web reste en arrière-plan et ne resynchronise pas.
        try {
            AlarmScheduler.onAlarmFired(context, scheduledId)
        } catch (_: Exception) {
        }
    }
}
