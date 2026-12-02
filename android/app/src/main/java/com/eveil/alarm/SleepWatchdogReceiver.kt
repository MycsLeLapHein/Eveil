package com.eveil.alarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Periodic watchdog invoked via AlarmManager every 15 minutes while a sleep
 * tracking session is active. If Android / MIUI killed SleepMonitorService
 * mid-night, this receiver immediately restores it with the original session state.
 */
class SleepWatchdogReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        SleepMonitorService.ensureRunningIfExpected(context)
    }
}
