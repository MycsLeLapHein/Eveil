package com.eveil.alarm

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

/**
 * Optional Android Device Administrator receiver (same mechanism used by Alarmy)
 * to prevent uninstalling or force-disabling the alarm app while half-asleep.
 * Users can enable or disable this protection at any time from Éveil's settings.
 */
class EveilDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onDisableRequested(context: Context, intent: Intent): CharSequence {
        return "Désactiver cette protection permettra de supprimer ou désactiver Éveil pendant une alarme."
    }
}
