package com.eveil.alarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

object AlarmScheduler {
    private const val PREFS_NAME = "eveil_native_alarms"
    private const val KEY_LIST = "scheduled_json"

    /**
     * Remplace toutes les alarmes programmées par la liste envoyée par l'app web.
     * Renvoie le nombre d'alarmes qu'Android a refusé de programmer (limite ~500 par app).
     */
    @Synchronized
    fun syncAll(context: Context, alarmsJson: String): Int {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val previousRaw = prefs.getString(KEY_LIST, "[]") ?: "[]"

        // Cancel previous pending intents
        try {
            val prevArr = JSONArray(previousRaw)
            for (i in 0 until prevArr.length()) {
                val obj = prevArr.optJSONObject(i) ?: continue
                cancelPendingIntent(context, obj.optString("id"))
            }
        } catch (_: Exception) {
        }

        prefs.edit().putString(KEY_LIST, alarmsJson).apply()
        return scheduleFromJson(context, alarmsJson)
    }

    /** Après un redémarrage : reprogramme tout, en avançant les réveils récurrents déjà passés. */
    @Synchronized
    fun rescheduleAll(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_LIST, "[]") ?: "[]"
        val now = System.currentTimeMillis()
        val updated = JSONArray()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                if (obj.optLong("triggerAtMs", 0L) <= now) {
                    val next = nextOccurrence(obj, now) ?: continue
                    obj.put("triggerAtMs", next)
                }
                updated.put(obj)
            }
        } catch (_: Exception) {
            return
        }
        prefs.edit().putString(KEY_LIST, updated.toString()).apply()
        scheduleFromJson(context, updated.toString())
    }

    /**
     * Appelé quand une alarme sonne : un réveil récurrent est aussitôt reprogrammé pour sa
     * prochaine occurrence (sans attendre l'app web), un réveil unique est retiré de la liste.
     */
    @Synchronized
    fun onAlarmFired(context: Context, alarmId: String?) {
        if (alarmId.isNullOrEmpty()) return
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_LIST, "[]") ?: "[]"
        val now = System.currentTimeMillis()
        val updated = JSONArray()
        var toSchedule: JSONObject? = null
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                if (obj.optString("id") != alarmId) {
                    updated.put(obj)
                    continue
                }
                // Base : l'heure prévue (ou maintenant si plus tard), pour ne pas reprogrammer
                // la même minute si l'alarme arrive un peu en avance.
                val base = maxOf(now, obj.optLong("triggerAtMs", 0L))
                val next = nextOccurrence(obj, base) ?: continue // réveil unique : retiré
                obj.put("triggerAtMs", next)
                updated.put(obj)
                toSchedule = obj
            }
        } catch (_: Exception) {
            return
        }
        prefs.edit().putString(KEY_LIST, updated.toString()).apply()
        toSchedule?.let { scheduleOne(context, it) }
    }

    /**
     * Prochaine occurrence strictement après [afterMs] pour un réveil récurrent
     * ("time" = "HH:MM", "days" = jours 0 = dimanche … 6 = samedi). Null pour un réveil unique.
     */
    internal fun nextOccurrence(obj: JSONObject, afterMs: Long): Long? {
        val days = obj.optJSONArray("days") ?: return null
        if (days.length() == 0) return null
        val parts = obj.optString("time").split(":")
        if (parts.size != 2) return null
        val hour = parts[0].toIntOrNull() ?: return null
        val minute = parts[1].toIntOrNull() ?: return null
        val daySet = (0 until days.length()).map { days.optInt(it, -1) }.toSet()

        for (offset in 0..7) {
            val cal = Calendar.getInstance().apply {
                timeInMillis = afterMs
                add(Calendar.DAY_OF_YEAR, offset)
                set(Calendar.HOUR_OF_DAY, hour)
                set(Calendar.MINUTE, minute)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }
            if (cal.timeInMillis <= afterMs) continue
            val jsDay = cal.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY // 0 = dimanche
            if (jsDay in daySet) return cal.timeInMillis
        }
        return null
    }

    /** Programme chaque alarme ; une erreur n'empêche plus les suivantes. Renvoie les échecs. */
    private fun scheduleFromJson(context: Context, raw: String): Int {
        var failed = 0
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                if (!scheduleOne(context, obj)) failed++
            }
        } catch (_: Exception) {
        }
        return failed
    }

    /** Programme une alarme. Renvoie false seulement si Android a refusé (ex. trop d'alarmes). */
    private fun scheduleOne(context: Context, obj: JSONObject): Boolean {
        val id = obj.optString("id")
        val triggerAt = obj.optLong("triggerAtMs", 0L)
        if (id.isEmpty() || triggerAt <= System.currentTimeMillis()) return true
        return try {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val isWakeCheck = obj.optBoolean("isWakeCheck", false)
            val targetAlarmId = obj.optString("alarmId", id)
            val intent = Intent(context, AlarmReceiver::class.java).apply {
                putExtra(AlarmForegroundService.EXTRA_ALARM_ID, if (isWakeCheck) targetAlarmId else id)
                putExtra(AlarmForegroundService.EXTRA_LABEL, obj.optString("label", "Réveil"))
                putExtra(AlarmForegroundService.EXTRA_RINGTONE, obj.optString("ringtone", "aube-carillon"))
                putExtra(AlarmForegroundService.EXTRA_VOLUME, obj.optDouble("volume", 0.85).toFloat())
                putExtra(AlarmForegroundService.EXTRA_CRESCENDO, obj.optBoolean("crescendo", true))
                putExtra(AlarmForegroundService.EXTRA_WATCH_VIBRATION, obj.optBoolean("watchVibration", true))
                putExtra(AlarmForegroundService.EXTRA_IS_WAKE_CHECK, isWakeCheck)
                putExtra(EXTRA_SCHEDULED_ID, id)
            }

            val pendingIntent = PendingIntent.getBroadcast(
                context,
                id.hashCode(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val showIntent = MainActivity.createOpenAppPendingIntent(
                context = context,
                requestCode = id.hashCode() + 1,
                openTab = "alarms"
            )

            val info = AlarmManager.AlarmClockInfo(triggerAt, showIntent)
            alarmManager.setAlarmClock(info, pendingIntent)
            true
        } catch (_: Exception) {
            false
        }
    }

    const val EXTRA_SCHEDULED_ID = "extra_scheduled_id"

    private fun cancelPendingIntent(context: Context, id: String) {
        if (id.isEmpty()) return
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, AlarmReceiver::class.java)
        val pi = PendingIntent.getBroadcast(
            context,
            id.hashCode(),
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        if (pi != null) {
            alarmManager.cancel(pi)
            pi.cancel()
        }
    }
}
