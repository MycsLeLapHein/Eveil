package com.eveil.alarm

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.KeyguardManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.KeyEvent
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var pendingAlarmIdToTrigger: String? = null
    private var pendingWakeCheckAlarmId: String? = null
    private var pendingTabToOpen: String? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var webReady = false
    private var startupUpdateChecked = false
    private var isActivityInForeground = false
    @Volatile
    private var currentActiveAlarmId: String = ""
    private val mainHandler = Handler(Looper.getMainLooper())
    private var bounceBackRunnable: Runnable? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_ALARM

        // Block Back button while an alarm is ringing if preventAppExit is enabled
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (AntiCheatPrefs.isAlarmRinging && AntiCheatPrefs.preventAppExit(this@MainActivity)) {
                    // Consume Back press so user must finish the wake-up mission
                    return
                }
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        })

        // Allow Activity to wake screen and appear above lock screen when alarm fires
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            val km = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
            km.requestDismissKeyguard(this, null)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
            )
        }

        // Purge previous week's temporary recordings automatically on the next Monday
        SleepAudioStorage.cleanupExpiredWeeks(this)

        val sleepClipsDir = SleepAudioStorage.clipsRoot(this)
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler(
                "/sleep-clips/",
                WebViewAssetLoader.InternalStoragePathHandler(this, sleepClipsDir)
            )
            .build()

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    webReady = true
                    flushPendingTrigger()
                    scheduleStartupAutoUpdateCheck()
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    runOnUiThread {
                        val neededAndroidPerms = mutableListOf<String>()
                        if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) &&
                            !hasPermission(Manifest.permission.RECORD_AUDIO)
                        ) {
                            neededAndroidPerms.add(Manifest.permission.RECORD_AUDIO)
                        }
                        if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) &&
                            !hasPermission(Manifest.permission.CAMERA)
                        ) {
                            neededAndroidPerms.add(Manifest.permission.CAMERA)
                        }
                        if (neededAndroidPerms.isEmpty()) {
                            request.grant(request.resources)
                        } else {
                            pendingWebPermissionRequest?.deny()
                            pendingWebPermissionRequest = request
                            ActivityCompat.requestPermissions(
                                this@MainActivity,
                                neededAndroidPerms.toTypedArray(),
                                REQ_WEB_MEDIA_PERMS
                            )
                        }
                    }
                }
            }

            addJavascriptInterface(EveilAndroidBridge(), "EveilAndroid")
        }

        SleepMonitorService.setListener { json ->
            dispatchSleepMonitorUpdate(json)
        }

        setContentView(webView)
        handleIncomingIntent(intent)
        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (AntiCheatPrefs.isAlarmRinging && AntiCheatPrefs.preventVolumeDown(this)) {
            if (event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN ||
                event.keyCode == KeyEvent.KEYCODE_VOLUME_MUTE
            ) {
                AlarmAudioPlayer.enforceLockedVolume(this)
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onPause() {
        isActivityInForeground = false
        super.onPause()
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        isActivityInForeground = false
        scheduleReturnToForegroundIfRinging()
    }

    override fun onStop() {
        super.onStop()
        isActivityInForeground = false
        scheduleReturnToForegroundIfRinging()
    }

    override fun onResume() {
        super.onResume()
        isActivityInForeground = true
        cancelBounceBack()
        if (webReady) {
            webView.evaluateJavascript(
                "window.dispatchEvent(new Event('eveil-android-permissions-updated'))",
                null
            )
        }
    }

    override fun onDestroy() {
        SleepMonitorService.setListener(null)
        pendingWebPermissionRequest?.deny()
        pendingWebPermissionRequest = null
        cancelBounceBack()
        super.onDestroy()
    }

    private fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)

        if (requestCode == REQ_WEB_MEDIA_PERMS) {
            val req = pendingWebPermissionRequest
            pendingWebPermissionRequest = null
            if (req != null) {
                val grantedResources = req.resources.filter { res ->
                    when (res) {
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> hasPermission(Manifest.permission.RECORD_AUDIO)
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> hasPermission(Manifest.permission.CAMERA)
                        else -> true
                    }
                }.toTypedArray()
                if (grantedResources.isNotEmpty()) {
                    req.grant(grantedResources)
                } else {
                    req.deny()
                }
            }
        }

        if (requestCode == REQ_RECORD_AUDIO || requestCode == REQ_WEB_MEDIA_PERMS) {
            val micGranted = hasPermission(Manifest.permission.RECORD_AUDIO)
            if (webReady) {
                runOnUiThread {
                    if (!::webView.isInitialized) return@runOnUiThread
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('eveil-mic-permission-result', { detail: { granted: $micGranted } }));",
                        null
                    )
                }
            }
        }

        if (webReady) {
            runOnUiThread {
                if (!::webView.isInitialized) return@runOnUiThread
                webView.evaluateJavascript(
                    "window.dispatchEvent(new Event('eveil-android-permissions-updated'))",
                    null
                )
            }
        }
    }

    private fun dispatchSleepMonitorUpdate(snapshotJson: String) {
        if (!webReady) return
        val escaped = JSONObject.quote(snapshotJson)
        runOnUiThread {
            if (!::webView.isInitialized) return@runOnUiThread
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('eveil-sleep-monitor-update', { detail: JSON.parse($escaped) }));",
                null
            )
        }
    }

    private fun cancelBounceBack() {
        bounceBackRunnable?.let { mainHandler.removeCallbacks(it) }
        bounceBackRunnable = null
    }

    private fun scheduleReturnToForegroundIfRinging() {
        if (!AntiCheatPrefs.isAlarmRinging || !AntiCheatPrefs.preventAppExit(this)) return
        if (!Settings.canDrawOverlays(this)) return

        cancelBounceBack()
        val runnable = object : Runnable {
            override fun run() {
                if (isActivityInForeground ||
                    !AntiCheatPrefs.isAlarmRinging ||
                    !AntiCheatPrefs.preventAppExit(this@MainActivity)
                ) {
                    bounceBackRunnable = null
                    return
                }
                val bringBack = createOpenAppIntent(
                    context = this@MainActivity,
                    alarmId = currentActiveAlarmId.ifBlank { null }
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
                }
                // Utilise la fenêtre overlay 1 px pour fonctionner aussi sur Android 15+
                AlarmForegroundService.launchActivityWithOverlay(this@MainActivity, bringBack)
                // Réessaie régulièrement tant que l'utilisateur reste hors de l'app pendant la sonnerie
                mainHandler.postDelayed(this, 900L)
            }
        }
        bounceBackRunnable = runnable
        mainHandler.postDelayed(runnable, 350L)
    }

    private fun openActivitySafely(intent: Intent, fallbackToAppDetails: Boolean = true) {
        runOnUiThread {
            try {
                startActivity(intent)
            } catch (_: Exception) {
                if (fallbackToAppDetails) {
                    try {
                        val details = Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:$packageName")
                        ).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(details)
                    } catch (_: Exception) {
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        val alarmId = intent?.getStringExtra(AlarmForegroundService.EXTRA_ALARM_ID)
        if (!alarmId.isNullOrEmpty()) {
            currentActiveAlarmId = alarmId
            AntiCheatPrefs.isAlarmRinging = true
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            pendingAlarmIdToTrigger = alarmId
        }
        val wakeCheckId = intent?.getStringExtra(EXTRA_WAKE_CHECK_ALARM_ID)
        if (!wakeCheckId.isNullOrEmpty()) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            pendingWakeCheckAlarmId = wakeCheckId
        }
        val targetTab = intent?.getStringExtra(EXTRA_OPEN_TAB)
        if (!targetTab.isNullOrEmpty()) {
            pendingTabToOpen = targetTab
        }
        flushPendingTrigger()
    }

    private fun flushPendingTrigger() {
        if (!webReady) return
        val tab = pendingTabToOpen
        if (tab != null) {
            pendingTabToOpen = null
            val escapedTab = JSONObject.quote(tab)
            runOnUiThread {
                if (!::webView.isInitialized) return@runOnUiThread
                webView.evaluateJavascript(
                    "window.__eveilNativeOpenTab && window.__eveilNativeOpenTab($escapedTab);",
                    null
                )
            }
        }
        val wakeCheckId = pendingWakeCheckAlarmId
        if (wakeCheckId != null) {
            pendingWakeCheckAlarmId = null
            val escapedWake = JSONObject.quote(wakeCheckId)
            runOnUiThread {
                if (!::webView.isInitialized) return@runOnUiThread
                webView.evaluateJavascript(
                    "window.__eveilNativeTriggerWakeCheck && window.__eveilNativeTriggerWakeCheck($escapedWake);",
                    null
                )
            }
        }
        val id = pendingAlarmIdToTrigger ?: return
        pendingAlarmIdToTrigger = null
        val escaped = JSONObject.quote(id)
        runOnUiThread {
            if (!::webView.isInitialized) return@runOnUiThread
            webView.evaluateJavascript(
                "window.__eveilNativeTriggerAlarm && window.__eveilNativeTriggerAlarm($escaped);",
                null
            )
        }
    }

    private fun deviceAdminComponent(): ComponentName {
        return ComponentName(this, EveilDeviceAdminReceiver::class.java)
    }

    private fun isDeviceAdminEnabled(): Boolean {
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        return dpm.isAdminActive(deviceAdminComponent())
    }

    private fun scheduleStartupAutoUpdateCheck() {
        if (startupUpdateChecked) return
        startupUpdateChecked = true
        mainHandler.postDelayed({
            if (AntiCheatPrefs.isAlarmRinging) return@postDelayed
            if (!AppUpdater.isAutoUpdateEnabled(this)) return@postDelayed
            if (AppUpdater.getEffectiveRepo(this).isBlank()) return@postDelayed
            AppUpdater.checkForUpdate(this, autoDownload = true) { json ->
                dispatchUpdateStatus(json)
            }
        }, 2500L)
    }

    private fun dispatchUpdateStatus(statusJson: String) {
        if (!webReady) return
        val escaped = JSONObject.quote(statusJson)
        runOnUiThread {
            if (!::webView.isInitialized) return@runOnUiThread
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('eveil-update-status', { detail: JSON.parse($escaped) }));",
                null
            )
        }
    }

    inner class EveilAndroidBridge {
        @JavascriptInterface
        fun getPermissionsJson(): String {
            val canOverlay = Settings.canDrawOverlays(this@MainActivity)
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                am.canScheduleExactAlarms()
            } else true
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            val ignoringBattery = pm.isIgnoringBatteryOptimizations(packageName)
            val notifEnabled = NotificationManagerCompat.from(this@MainActivity).areNotificationsEnabled()
            val notifications = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                hasPermission(Manifest.permission.POST_NOTIFICATIONS) && notifEnabled
            } else {
                notifEnabled
            }
            val fullScreenIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.canUseFullScreenIntent()
            } else {
                true
            }
            val microphone = hasPermission(Manifest.permission.RECORD_AUDIO)
            val camera = hasPermission(Manifest.permission.CAMERA)
            val alarmVol = AlarmAudioPlayer.getAlarmVolumePercent(this@MainActivity)

            return JSONObject().apply {
                put("overlay", canOverlay)
                put("exactAlarm", canExact)
                put("battery", ignoringBattery)
                put("notifications", notifications)
                put("fullScreenIntent", fullScreenIntent)
                put("microphone", microphone)
                put("camera", camera)
                put("deviceAdmin", isDeviceAdminEnabled())
                put("canInstallPackages", AppUpdater.canInstallPackages(this@MainActivity))
                put("alarmVolumePercent", alarmVol)
            }.toString()
        }

        @JavascriptInterface
        fun requestMicrophonePermission() {
            runOnUiThread {
                if (hasPermission(Manifest.permission.RECORD_AUDIO)) {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('eveil-mic-permission-result', { detail: { granted: true } }));",
                        null
                    )
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new Event('eveil-android-permissions-updated'))",
                        null
                    )
                    return@runOnUiThread
                }
                val prefs = getSharedPreferences("eveil_perm_prefs", Context.MODE_PRIVATE)
                val askedBefore = prefs.getBoolean("asked_mic", false)
                val shouldShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
                    this@MainActivity,
                    Manifest.permission.RECORD_AUDIO
                )
                if (askedBefore && !shouldShowRationale) {
                    val intent = Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:$packageName")
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                } else {
                    prefs.edit().putBoolean("asked_mic", true).apply()
                    ActivityCompat.requestPermissions(
                        this@MainActivity,
                        arrayOf(Manifest.permission.RECORD_AUDIO),
                        REQ_RECORD_AUDIO
                    )
                }
            }
        }

        @JavascriptInterface
        fun requestCameraPermission() {
            runOnUiThread {
                if (hasPermission(Manifest.permission.CAMERA)) return@runOnUiThread
                ActivityCompat.requestPermissions(
                    this@MainActivity,
                    arrayOf(Manifest.permission.CAMERA),
                    REQ_CAMERA
                )
            }
        }

        @JavascriptInterface
        fun startNativeSleepMonitor(startedAtMs: Long, micEnabled: Boolean) {
            SleepMonitorService.start(this@MainActivity, startedAtMs, micEnabled)
        }

        @JavascriptInterface
        fun stopNativeSleepMonitor() {
            SleepMonitorService.stop(this@MainActivity)
        }

        @JavascriptInterface
        fun getNativeSleepMonitorJson(): String {
            return SleepMonitorService.getSnapshotJson(this@MainActivity)
        }

        @JavascriptInterface
        fun saveSleepClipToPhone(relativePath: String, displayName: String): String {
            return SleepAudioStorage.exportClipToPhone(this@MainActivity, relativePath, displayName)
        }

        @JavascriptInterface
        fun saveNightAudioToPhone(relativePathsJson: String, displayName: String): String {
            return SleepAudioStorage.exportMergedNightToPhone(
                this@MainActivity,
                relativePathsJson,
                displayName
            )
        }

        @JavascriptInterface
        fun deleteSleepClip(relativePath: String) {
            SleepAudioStorage.deleteClip(this@MainActivity, relativePath)
        }

        @JavascriptInterface
        fun purgeExpiredSleepClips(): Int {
            return SleepAudioStorage.cleanupExpiredWeeks(this@MainActivity)
        }

        @JavascriptInterface
        fun getUpdateStateJson(): String {
            return AppUpdater.getStateJson(this@MainActivity)
        }

        @JavascriptInterface
        fun setAutoUpdateConfig(enabled: Boolean, repoOverride: String) {
            AppUpdater.saveConfig(this@MainActivity, enabled, repoOverride)
            dispatchUpdateStatus(AppUpdater.getStateJson(this@MainActivity))
        }

        @JavascriptInterface
        fun checkForUpdates(autoDownload: Boolean) {
            AppUpdater.checkForUpdate(this@MainActivity, autoDownload) { json ->
                dispatchUpdateStatus(json)
            }
        }

        @JavascriptInterface
        fun installDownloadedUpdate() {
            AppUpdater.installDownloadedUpdate(this@MainActivity) { json ->
                dispatchUpdateStatus(json)
            }
        }

        @JavascriptInterface
        fun requestInstallPackagesPermission() {
            AppUpdater.requestInstallPermission(this@MainActivity)
        }

        @JavascriptInterface
        fun setRandomRingtoneExclusions(excludedCsv: String) {
            AlarmAudioPlayer.saveRandomExclusions(this@MainActivity, excludedCsv)
        }

        @JavascriptInterface
        fun setAntiCheatConfig(preventVolumeDown: Boolean, preventAppExit: Boolean) {
            AntiCheatPrefs.save(this@MainActivity, preventVolumeDown, preventAppExit)
        }

        @JavascriptInterface
        fun requestDeviceAdmin() {
            val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, deviceAdminComponent())
                putExtra(
                    DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    "Empêche de désinstaller ou désactiver Éveil pendant qu’une alarme sonne."
                )
            }
            openActivitySafely(intent)
        }

        @JavascriptInterface
        fun removeDeviceAdmin() {
            if (AntiCheatPrefs.isAlarmRinging && AntiCheatPrefs.preventAppExit(this@MainActivity)) {
                return
            }
            try {
                val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                if (dpm.isAdminActive(deviceAdminComponent())) {
                    dpm.removeActiveAdmin(deviceAdminComponent())
                }
            } catch (_: Exception) {
            }
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new Event('eveil-android-permissions-updated'))",
                    null
                )
            }
        }

        @JavascriptInterface
        fun requestOverlayPermission() {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            openActivitySafely(intent)
        }

        @JavascriptInterface
        fun requestExactAlarmPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val intent = Intent(
                    Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.parse("package:$packageName")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                openActivitySafely(intent)
            }
        }

        @JavascriptInterface
        fun requestIgnoreBatteryOptimization() {
            @SuppressLint("BatteryLife")
            val intent = Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:$packageName")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            openActivitySafely(intent)
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            runOnUiThread {
                val notifSettingsIntent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    val runtimeGranted = hasPermission(Manifest.permission.POST_NOTIFICATIONS)
                    val prefs = getSharedPreferences("eveil_perm_prefs", Context.MODE_PRIVATE)
                    val askedBefore = prefs.getBoolean("asked_notif", false)
                    val shouldShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
                        this@MainActivity,
                        Manifest.permission.POST_NOTIFICATIONS
                    )
                    if (runtimeGranted || (askedBefore && !shouldShowRationale)) {
                        // Permission déjà refusée définitivement ou notifications coupées dans les paramètres
                        openActivitySafely(notifSettingsIntent)
                    } else {
                        prefs.edit().putBoolean("asked_notif", true).apply()
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                            REQ_NOTIFICATIONS
                        )
                    }
                } else {
                    openActivitySafely(notifSettingsIntent)
                }
            }
        }

        @JavascriptInterface
        fun requestFullScreenIntentPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val intent = Intent(
                    Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                    Uri.parse("package:$packageName")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                openActivitySafely(intent)
            }
        }

        @JavascriptInterface
        fun setActiveAlarmId(alarmId: String) {
            currentActiveAlarmId = alarmId
        }

        @JavascriptInterface
        fun startAlarmSound(
            ringtoneId: String,
            volume: Float,
            crescendo: Boolean,
            vibrate: Boolean,
            watchVibration: Boolean,
            label: String,
            isActiveAlarm: Boolean
        ) {
            runOnUiThread {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            if (!isActiveAlarm) {
                AlarmForegroundService.stopIfRunning(this@MainActivity)
            }
            AntiCheatPrefs.isAlarmRinging = isActiveAlarm
            val shouldLockVolume = isActiveAlarm && AntiCheatPrefs.preventVolumeDown(this@MainActivity)
            AlarmAudioPlayer.start(
                this@MainActivity,
                ringtoneId,
                volume,
                crescendo,
                vibrate,
                lockVolume = shouldLockVolume
            )
            if (isActiveAlarm && !AlarmForegroundService.isRunning) {
                // Maintient le service d'alarme actif même si l'alarme s'est déclenchée app ouverte
                AlarmForegroundService.ensureGuardRunning(
                    this@MainActivity,
                    currentActiveAlarmId,
                    label.ifBlank { "Réveil" }
                )
            }
            if (watchVibration) {
                WatchNotifier.startRingingPulses(
                    this@MainActivity,
                    label.ifBlank { "Réveil" },
                    currentActiveAlarmId.ifBlank { null }
                )
            }
        }

        @JavascriptInterface
        fun stopAlarmSound() {
            AntiCheatPrefs.isAlarmRinging = false
            currentActiveAlarmId = ""
            cancelBounceBack()
            AlarmAudioPlayer.stop()
            WatchNotifier.stop(this@MainActivity)
            AlarmForegroundService.stopIfRunning(this@MainActivity)
            runOnUiThread {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }

        @JavascriptInterface
        fun playCheckChime() {
            AlarmAudioPlayer.playCheckChime()
            WatchNotifier.sendSinglePulse(
                this@MainActivity,
                "Éveil · Vérification",
                "Êtes-vous bien réveillé(e) ? Confirmez dans 60 s"
            )
        }

        @JavascriptInterface
        fun testWatchVibration() {
            WatchNotifier.sendSinglePulse(
                this@MainActivity,
                "Éveil · Test montre",
                "Vibration montre connectée opérationnelle"
            )
        }

        @JavascriptInterface
        fun syncScheduledAlarms(alarmsJson: String): Int {
            return AlarmScheduler.syncAll(this@MainActivity, alarmsJson)
        }

        @JavascriptInterface
        fun setSystemBarsTheme(isDark: Boolean) {
            runOnUiThread {
                val bgColor = Color.parseColor(if (isDark) "#141413" else "#FAF9F6")
                window.statusBarColor = bgColor
                window.navigationBarColor = bgColor
                val controller = WindowCompat.getInsetsController(window, window.decorView)
                controller.isAppearanceLightStatusBars = !isDark
                controller.isAppearanceLightNavigationBars = !isDark
            }
        }

        @JavascriptInterface
        fun getSystemAccentHex(isDark: Boolean): String {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val resId = if (isDark) {
                    android.R.color.system_accent1_300
                } else {
                    android.R.color.system_accent1_600
                }
                val colorInt = ContextCompat.getColor(this@MainActivity, resId)
                String.format("#%06X", 0xFFFFFF and colorInt)
            } else {
                ""
            }
        }
    }

    companion object {
        const val EXTRA_OPEN_TAB = "extra_open_tab"
        const val EXTRA_WAKE_CHECK_ALARM_ID = "extra_wake_check_alarm_id"

        private const val REQ_NOTIFICATIONS = 1001
        private const val REQ_RECORD_AUDIO = 1002
        private const val REQ_CAMERA = 1003
        private const val REQ_WEB_MEDIA_PERMS = 1004

        fun createOpenAppIntent(
            context: Context,
            openTab: String? = null,
            alarmId: String? = null,
            wakeCheckAlarmId: String? = null
        ): Intent {
            return Intent(context, MainActivity::class.java).apply {
                action = Intent.ACTION_MAIN
                addCategory(Intent.CATEGORY_LAUNCHER)
                `package` = context.packageName
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
                if (!openTab.isNullOrEmpty()) {
                    putExtra(EXTRA_OPEN_TAB, openTab)
                }
                if (!alarmId.isNullOrEmpty()) {
                    putExtra(AlarmForegroundService.EXTRA_ALARM_ID, alarmId)
                }
                if (!wakeCheckAlarmId.isNullOrEmpty()) {
                    putExtra(EXTRA_WAKE_CHECK_ALARM_ID, wakeCheckAlarmId)
                }
            }
        }

        fun createOpenAppPendingIntent(
            context: Context,
            requestCode: Int,
            openTab: String? = null,
            alarmId: String? = null
        ): PendingIntent {
            val intent = createOpenAppIntent(context, openTab = openTab, alarmId = alarmId)
            return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
    }
}
