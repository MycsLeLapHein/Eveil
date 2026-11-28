package com.eveil.alarm

import android.content.Context

object AntiCheatPrefs {
    private const val PREFS = "eveil_anticheat_prefs"
    private const val KEY_LOCK_VOLUME = "prevent_volume_down"
    private const val KEY_PREVENT_EXIT = "prevent_app_exit"

    @Volatile
    var isAlarmRinging: Boolean = false

    fun save(context: Context, preventVolumeDown: Boolean, preventAppExit: Boolean) {
        context.applicationContext
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_LOCK_VOLUME, preventVolumeDown)
            .putBoolean(KEY_PREVENT_EXIT, preventAppExit)
            .apply()
    }

    fun preventVolumeDown(context: Context): Boolean {
        return context.applicationContext
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_LOCK_VOLUME, true)
    }

    fun preventAppExit(context: Context): Boolean {
        return context.applicationContext
            .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_PREVENT_EXIT, true)
    }
}
