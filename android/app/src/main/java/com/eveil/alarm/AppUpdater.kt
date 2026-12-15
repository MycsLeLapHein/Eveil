package com.eveil.alarm

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

object AppUpdater {
    private const val PREFS_NAME = "eveil_updater_prefs"
    private const val KEY_AUTO_UPDATE = "auto_update_enabled"
    private const val KEY_REPO_OVERRIDE = "github_repo_override"
    private val SHA256_REGEX = Regex("^[0-9a-f]{64}$")
    private val REPO_REGEX = Regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")

    private val executor = Executors.newSingleThreadExecutor()
    private val busy = AtomicBoolean(false)

    @Volatile
    private var state: String = "idle" // idle, checking, up_to_date, available, downloading, ready, error

    @Volatile
    private var latestVersionName: String = ""

    @Volatile
    private var latestVersionCode: Int = 0

    @Volatile
    private var progress: Int = 0

    @Volatile
    private var notes: String = ""

    @Volatile
    private var message: String = ""

    @Volatile
    private var downloadedFilePath: String = ""

    private data class RemoteRelease(
        val versionCode: Int,
        val versionName: String,
        val apkUrl: String,
        val notes: String,
        val sha256: String
    )

    fun isAutoUpdateEnabled(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getBoolean(KEY_AUTO_UPDATE, true)
    }

    // Le dépôt des mises à jour est fixé à la compilation : plus de remplacement possible depuis le JS.
    fun getEffectiveRepo(@Suppress("UNUSED_PARAMETER") context: Context): String {
        return BuildConfig.GITHUB_REPO.trim()
    }

    @Suppress("UNUSED_PARAMETER")
    fun saveConfig(context: Context, autoUpdateEnabled: Boolean, repoOverride: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_AUTO_UPDATE, autoUpdateEnabled)
            .remove(KEY_REPO_OVERRIDE) // purge d'un ancien remplacement éventuel
            .apply()
    }

    fun canInstallPackages(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    fun requestInstallPermission(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }
    }

    fun getStateJson(context: Context): String {
        return JSONObject().apply {
            put("state", state)
            put("autoUpdateEnabled", isAutoUpdateEnabled(context))
            put("repo", getEffectiveRepo(context))
            put("repoOverride", "")
            put("defaultRepo", BuildConfig.GITHUB_REPO.trim())
            put("currentVersionName", BuildConfig.VERSION_NAME)
            put("currentVersionCode", BuildConfig.VERSION_CODE)
            put("latestVersionName", latestVersionName)
            put("latestVersionCode", latestVersionCode)
            put("progress", progress)
            put("notes", notes)
            put("message", message)
            put("canInstallPackages", canInstallPackages(context))
            put("hasDownloadedApk", hasReadyApk())
        }.toString()
    }

    private fun hasReadyApk(): Boolean {
        if (downloadedFilePath.isBlank()) return false
        val file = File(downloadedFilePath)
        return file.exists() && file.length() > 200_000L
    }

    fun checkForUpdate(
        context: Context,
        autoDownload: Boolean,
        onStatusChanged: (String) -> Unit
    ) {
        val appCtx = context.applicationContext
        val repo = sanitizeRepo(getEffectiveRepo(appCtx))
        if (repo.isBlank() || !REPO_REGEX.matches(repo)) {
            state = "error"
            message = "Indiquez votre dépôt GitHub (ex : utilisateur/depot) pour vérifier les mises à jour."
            onStatusChanged(getStateJson(appCtx))
            return
        }

        if (!busy.compareAndSet(false, true)) {
            onStatusChanged(getStateJson(appCtx))
            return
        }

        executor.execute {
            try {
                state = "checking"
                progress = 0
                message = "Vérification sur GitHub ($repo)…"
                onStatusChanged(getStateJson(appCtx))

                val remote = fetchLatestRelease(repo)
                if (remote == null) {
                    state = "error"
                    message = "Aucune release trouvée sur GitHub ($repo). Vérifiez que le dépôt est public et qu’un build a réussi."
                    onStatusChanged(getStateJson(appCtx))
                    return@execute
                }

                latestVersionCode = remote.versionCode
                latestVersionName = remote.versionName
                notes = remote.notes

                val isNewer = remote.versionCode > BuildConfig.VERSION_CODE ||
                    (remote.versionCode == 0 && remote.versionName.isNotBlank() && remote.versionName != BuildConfig.VERSION_NAME)

                if (!isNewer) {
                    state = "up_to_date"
                    progress = 100
                    message = "Éveil est à jour (v${BuildConfig.VERSION_NAME})."
                    onStatusChanged(getStateJson(appCtx))
                    return@execute
                }

                if (!autoDownload) {
                    state = "available"
                    progress = 0
                    message = "Nouvelle version v${remote.versionName} disponible."
                    onStatusChanged(getStateJson(appCtx))
                    return@execute
                }

                // Automatically download the updated APK
                state = "downloading"
                progress = 0
                message = "Téléchargement de la mise à jour v${remote.versionName}…"
                onStatusChanged(getStateJson(appCtx))

                if (!SHA256_REGEX.matches(remote.sha256)) {
                    state = "error"
                    message = "Mise à jour refusée : empreinte SHA-256 absente ou invalide dans version.json."
                    onStatusChanged(getStateJson(appCtx))
                    return@execute
                }

                val apkFile = downloadApk(appCtx, remote.apkUrl, remote.sha256) { pct ->
                    progress = pct
                    message = if (pct > 0) {
                        "Téléchargement de v${remote.versionName} ($pct %)…"
                    } else {
                        "Téléchargement de v${remote.versionName}…"
                    }
                    onStatusChanged(getStateJson(appCtx))
                }

                downloadedFilePath = apkFile.absolutePath
                state = "ready"
                progress = 100

                if (AntiCheatPrefs.isAlarmRinging) {
                    message = "Mise à jour v${remote.versionName} téléchargée. Installez-la après votre alarme."
                    onStatusChanged(getStateJson(appCtx))
                } else if (canInstallPackages(appCtx)) {
                    message = "Mise à jour v${remote.versionName} prête — ouverture de l’installateur…"
                    onStatusChanged(getStateJson(appCtx))
                    launchApkInstaller(appCtx, apkFile)
                } else {
                    message = "Mise à jour v${remote.versionName} téléchargée. Autorisez l’installation d’APK puis appuyez sur Installer."
                    onStatusChanged(getStateJson(appCtx))
                }
            } catch (e: Exception) {
                state = "error"
                message = "Échec de la mise à jour : ${e.localizedMessage ?: "erreur réseau"}"
                onStatusChanged(getStateJson(appCtx))
            } finally {
                busy.set(false)
            }
        }
    }

    fun installDownloadedUpdate(context: Context, onStatusChanged: (String) -> Unit) {
        val appCtx = context.applicationContext
        if (!hasReadyApk()) {
            checkForUpdate(appCtx, autoDownload = true, onStatusChanged = onStatusChanged)
            return
        }
        if (!canInstallPackages(appCtx)) {
            message = "Autorisez « Installer des applications inconnues » pour Éveil puis revenez installer."
            onStatusChanged(getStateJson(appCtx))
            requestInstallPermission(context)
            return
        }
        launchApkInstaller(appCtx, File(downloadedFilePath))
    }

    private fun launchApkInstaller(context: Context, apkFile: File) {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            apkFile
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    private fun fetchLatestRelease(repo: String): RemoteRelease? {
        // 1. Fast path: direct version.json published on the rolling `latest` release
        val versionJsonUrl = "https://github.com/$repo/releases/download/latest/version.json"
        val directBody = httpGetString(versionJsonUrl)
        if (directBody != null) {
            try {
                val obj = JSONObject(directBody)
                val vCode = obj.optInt("versionCode", 0)
                val vName = obj.optString("versionName", "").trim()
                val apkUrl = obj.optString(
                    "apkUrl",
                    "https://github.com/$repo/releases/download/latest/eveil-latest.apk"
                ).trim()
                val notesStr = obj.optString("notes", "").trim()
                val sha = obj.optString("sha256", "").trim().lowercase()
                if (apkUrl.isNotBlank() && isTrustedGithubUrl(apkUrl)) {
                    return RemoteRelease(vCode, vName.ifBlank { "1.0.$vCode" }, apkUrl, notesStr, sha)
                }
            } catch (_: Exception) {
            }
        }

        // 2. Fallback: GitHub Releases REST API
        val apiBody = httpGetString("https://api.github.com/repos/$repo/releases/latest") ?: return null
        val json = JSONObject(apiBody)
        val assets = json.optJSONArray("assets") ?: return null
        var apkUrl = ""
        for (i in 0 until assets.length()) {
            val asset = assets.optJSONObject(i) ?: continue
            val name = asset.optString("name", "")
            val url = asset.optString("browser_download_url", "")
            if (name.endsWith(".apk", ignoreCase = true) && isTrustedGithubUrl(url)) {
                apkUrl = url
                break
            }
        }
        if (apkUrl.isBlank()) return null

        val rawName = json.optString("name", "").ifBlank { json.optString("tag_name", "") }
        val cleanVersion = rawName.removePrefix("Éveil ").removePrefix("v").trim()
        val lastNum = cleanVersion.split(".").lastOrNull()?.toIntOrNull()
        val inferredCode = if (lastNum != null) 100 + lastNum else 0
        val bodyNotes = json.optString("body", "").trim()
        return RemoteRelease(inferredCode, cleanVersion.ifBlank { "latest" }, apkUrl, bodyNotes, "")
    }

    private fun httpGetString(urlStr: String): String? {
        var conn: HttpURLConnection? = null
        return try {
            conn = openFollowingRedirects(urlStr)
            if (conn.responseCode !in 200..299) return null
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun downloadApk(
        context: Context,
        apkUrl: String,
        expectedSha256: String,
        onProgress: (Int) -> Unit
    ): File {
        require(isTrustedGithubUrl(apkUrl)) { "URL de mise à jour non autorisée" }

        val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
        val tempFile = File(updatesDir, "eveil-latest.apk.part")
        val finalFile = File(updatesDir, "eveil-latest.apk")
        if (tempFile.exists()) tempFile.delete()

        var conn: HttpURLConnection? = null
        try {
            conn = openFollowingRedirects(apkUrl)
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IllegalStateException("HTTP $code")
            }

            val totalBytes = conn.contentLengthLong
            var downloadedBytes = 0L
            var lastReportedPct = -1
            var lastReportTime = 0L

            val digest = MessageDigest.getInstance("SHA-256")

            BufferedInputStream(conn.inputStream).use { input ->
                FileOutputStream(tempFile).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read == -1) break
                        output.write(buffer, 0, read)
                        digest.update(buffer, 0, read)
                        downloadedBytes += read

                        val now = System.currentTimeMillis()
                        if (totalBytes > 0L) {
                            val pct = ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
                            if (pct != lastReportedPct && (pct - lastReportedPct >= 3 || now - lastReportTime >= 250L)) {
                                lastReportedPct = pct
                                lastReportTime = now
                                onProgress(pct)
                            }
                        } else if (now - lastReportTime >= 400L) {
                            lastReportTime = now
                            onProgress(0)
                        }
                    }
                    output.flush()
                }
            }

            if (tempFile.length() < 200_000L) {
                tempFile.delete()
                throw IllegalStateException("Fichier APK incomplet")
            }

            val actualSha256 = digest.digest().joinToString("") { "%02x".format(it) }
            if (actualSha256 != expectedSha256) {
                tempFile.delete()
                throw SecurityException("Empreinte SHA-256 incorrecte : APK refusé")
            }

            if (finalFile.exists()) finalFile.delete()
            if (!tempFile.renameTo(finalFile)) {
                tempFile.copyTo(finalFile, overwrite = true)
                tempFile.delete()
            }
            return finalFile
        } finally {
            conn?.disconnect()
        }
    }

    private fun openFollowingRedirects(initialUrl: String): HttpURLConnection {
        var currentUrl = initialUrl
        var redirects = 0
        while (redirects < 6) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                useCaches = false
                setRequestProperty("User-Agent", "Eveil-Android/${BuildConfig.VERSION_NAME}")
                setRequestProperty("Cache-Control", "no-cache")
            }
            val code = conn.responseCode
            if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                if (location.isNullOrBlank()) {
                    throw IllegalStateException("Redirection invalide")
                }
                val resolved = URL(URL(currentUrl), location).toString()
                if (!isTrustedGithubUrl(resolved)) {
                    throw SecurityException("Hôte de redirection non autorisé")
                }
                currentUrl = resolved
                redirects++
            } else {
                return conn
            }
        }
        throw IllegalStateException("Trop de redirections")
    }

    private fun sanitizeRepo(raw: String): String {
        val trimmed = raw.trim()
            .removePrefix("https://github.com/")
            .removePrefix("http://github.com/")
            .removeSuffix(".git")
            .trim('/')
        return trimmed
    }

    private fun isTrustedGithubUrl(url: String): Boolean {
        return try {
            val uri = Uri.parse(url)
            val host = uri.host?.lowercase().orEmpty()
            uri.scheme.equals("https", ignoreCase = true) && (
                host == "github.com" ||
                    host == "api.github.com" ||
                    host == "objects.githubusercontent.com" ||
                    host == "release-assets.githubusercontent.com" ||
                    host.endsWith(".githubusercontent.com")
                )
        } catch (_: Exception) {
            false
        }
    }
}
