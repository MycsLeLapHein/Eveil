package com.eveil.alarm

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

object SleepAudioStorage {
    const val SAMPLE_RATE = 16000
    private const val CHANNELS = 1
    private const val BITS_PER_SAMPLE = 16
    private const val CLIPS_DIR_NAME = "sleep_clips"

    fun clipsRoot(context: Context): File {
        return File(context.filesDir, CLIPS_DIR_NAME).apply { mkdirs() }
    }

    /**
     * Returns the Monday date ("YYYY-MM-DD") of the ISO/French week (Lundi -> Dimanche)
     * containing [epochMs] in the device's local timezone.
     */
    fun getMondayWeekKey(epochMs: Long = System.currentTimeMillis()): String {
        val cal = Calendar.getInstance().apply {
            firstDayOfWeek = Calendar.MONDAY
            timeInMillis = epochMs
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val dow = cal.get(Calendar.DAY_OF_WEEK)
        val daysFromMonday = when (dow) {
            Calendar.MONDAY -> 0
            Calendar.TUESDAY -> 1
            Calendar.WEDNESDAY -> 2
            Calendar.THURSDAY -> 3
            Calendar.FRIDAY -> 4
            Calendar.SATURDAY -> 5
            Calendar.SUNDAY -> 6
            else -> 0
        }
        cal.add(Calendar.DAY_OF_MONTH, -daysFromMonday)
        return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(cal.time)
    }

    /**
     * Deletes all temporary night clip folders belonging to weeks strictly older
     * than the current Monday -> Sunday week.
     * Directory naming convention: "{weekKey}_{sessionId}" (e.g. "2026-12-07_1765065600000").
     */
    fun cleanupExpiredWeeks(context: Context): Int {
        val currentWeek = getMondayWeekKey()
        val root = clipsRoot(context)
        var deletedCount = 0
        root.listFiles()?.forEach { child ->
            val name = child.name
            val folderWeek = name.substringBefore("_")
            val looksLikeDate = folderWeek.length == 10 && folderWeek[4] == '-' && folderWeek[7] == '-'
            if (looksLikeDate && folderWeek < currentWeek) {
                if (child.deleteRecursively()) {
                    deletedCount++
                }
            }
        }
        return deletedCount
    }

    fun deleteClip(context: Context, relativePath: String) {
        val target = resolveSafeClipFile(context, relativePath) ?: return
        if (target.exists()) {
            target.delete()
        }
    }

    fun resolveSafeClipFile(context: Context, relativePath: String): File? {
        if (relativePath.isBlank() || relativePath.contains("..")) return null
        val root = clipsRoot(context).canonicalFile
        val target = File(root, relativePath).canonicalFile
        if (!target.path.startsWith(root.path + File.separator)) return null
        return target
    }

    fun createWavFile(file: File): FileOutputStream {
        file.parentFile?.mkdirs()
        val fos = FileOutputStream(file)
        fos.write(buildWavHeader(0L))
        return fos
    }

    fun finalizeWavFile(file: File, pcmDataBytes: Long) {
        RandomAccessFile(file, "rw").use { raf ->
            raf.seek(0)
            raf.write(buildWavHeader(pcmDataBytes))
        }
    }

    private fun buildWavHeader(pcmDataBytes: Long): ByteArray {
        val totalDataLen = pcmDataBytes + 36L
        val byteRate = (SAMPLE_RATE * CHANNELS * BITS_PER_SAMPLE / 8).toLong()
        val blockAlign = (CHANNELS * BITS_PER_SAMPLE / 8)
        val header = ByteArray(44)

        // RIFF
        header[0] = 'R'.code.toByte()
        header[1] = 'I'.code.toByte()
        header[2] = 'F'.code.toByte()
        header[3] = 'F'.code.toByte()
        writeIntLE(header, 4, totalDataLen.toInt())
        // WAVE
        header[8] = 'W'.code.toByte()
        header[9] = 'A'.code.toByte()
        header[10] = 'V'.code.toByte()
        header[11] = 'E'.code.toByte()
        // fmt
        header[12] = 'f'.code.toByte()
        header[13] = 'm'.code.toByte()
        header[14] = 't'.code.toByte()
        header[15] = ' '.code.toByte()
        writeIntLE(header, 16, 16) // PCM subchunk size
        writeShortLE(header, 20, 1) // AudioFormat = PCM
        writeShortLE(header, 22, CHANNELS)
        writeIntLE(header, 24, SAMPLE_RATE)
        writeIntLE(header, 28, byteRate.toInt())
        writeShortLE(header, 32, blockAlign)
        writeShortLE(header, 34, BITS_PER_SAMPLE)
        // data
        header[36] = 'd'.code.toByte()
        header[37] = 'a'.code.toByte()
        header[38] = 't'.code.toByte()
        header[39] = 'a'.code.toByte()
        writeIntLE(header, 40, pcmDataBytes.toInt())
        return header
    }

    private fun writeIntLE(buf: ByteArray, offset: Int, value: Int) {
        buf[offset] = (value and 0xFF).toByte()
        buf[offset + 1] = ((value shr 8) and 0xFF).toByte()
        buf[offset + 2] = ((value shr 16) and 0xFF).toByte()
        buf[offset + 3] = ((value shr 24) and 0xFF).toByte()
    }

    private fun writeShortLE(buf: ByteArray, offset: Int, value: Int) {
        buf[offset] = (value and 0xFF).toByte()
        buf[offset + 1] = ((value shr 8) and 0xFF).toByte()
    }

    fun exportClipToPhone(
        context: Context,
        relativePath: String,
        displayName: String
    ): String {
        val src = resolveSafeClipFile(context, relativePath)
        if (src == null || !src.exists() || src.length() <= 44L) {
            return JSONObject().apply {
                put("ok", false)
                put("error", "Extrait audio introuvable ou expiré.")
            }.toString()
        }
        val safeFileName = sanitizeFileName(displayName)
        return saveFileToPublicMusic(context, src, safeFileName)
    }

    fun exportMergedNightToPhone(
        context: Context,
        relativePathsJson: String,
        displayName: String
    ): String {
        val paths = try {
            val arr = JSONArray(relativePathsJson)
            List(arr.length()) { idx -> arr.optString(idx, "") }
                .filter { it.isNotBlank() }
        } catch (_: Exception) {
            emptyList()
        }
        val files = paths.mapNotNull { resolveSafeClipFile(context, it) }
            .filter { it.exists() && it.length() > 44L }

        if (files.isEmpty()) {
            return JSONObject().apply {
                put("ok", false)
                put("error", "Aucun extrait audio disponible pour cette nuit.")
            }.toString()
        }

        if (files.size == 1) {
            return saveFileToPublicMusic(context, files[0], sanitizeFileName(displayName))
        }

        val tempMerged = File(context.cacheDir, "eveil_merge_${System.currentTimeMillis()}.wav")
        try {
            var totalPcmBytes = 0L
            // 0.6s silence gap between clips (16000 Hz * 2 bytes * 0.6 = 19200 bytes)
            val silenceGap = ByteArray(19200)
            val buffer = ByteArray(16384)

            createWavFile(tempMerged).use { out ->
                files.forEachIndexed { index, clipFile ->
                    if (index > 0) {
                        out.write(silenceGap)
                        totalPcmBytes += silenceGap.size
                    }
                    FileInputStream(clipFile).use { fis ->
                        var skipped = 0L
                        while (skipped < 44L) {
                            val s = fis.skip(44L - skipped)
                            if (s <= 0L) break
                            skipped += s
                        }
                        while (true) {
                            val r = fis.read(buffer)
                            if (r <= 0) break
                            out.write(buffer, 0, r)
                            totalPcmBytes += r
                        }
                    }
                }
                out.flush()
            }
            finalizeWavFile(tempMerged, totalPcmBytes)
            return saveFileToPublicMusic(context, tempMerged, sanitizeFileName(displayName))
        } catch (e: Exception) {
            return JSONObject().apply {
                put("ok", false)
                put("error", "Erreur lors de l’export : ${e.localizedMessage ?: "échec écriture"}")
            }.toString()
        } finally {
            if (tempMerged.exists()) tempMerged.delete()
        }
    }

    private fun saveFileToPublicMusic(
        context: Context,
        sourceFile: File,
        fileName: String
    ): String {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = context.contentResolver
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                    put(MediaStore.MediaColumns.MIME_TYPE, "audio/wav")
                    put(
                        MediaStore.MediaColumns.RELATIVE_PATH,
                        "${Environment.DIRECTORY_MUSIC}/Eveil"
                    )
                    put(MediaStore.Audio.Media.IS_MUSIC, 1)
                    put(MediaStore.Audio.Media.IS_PENDING, 1)
                }
                val uri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("Impossible de créer le fichier dans Musique/Eveil")

                resolver.openOutputStream(uri)?.use { out ->
                    FileInputStream(sourceFile).use { input ->
                        input.copyTo(out)
                    }
                    out.flush()
                } ?: throw IllegalStateException("Flux de sortie indisponible")

                val done = ContentValues().apply {
                    put(MediaStore.Audio.Media.IS_PENDING, 0)
                }
                resolver.update(uri, done, null, null)

                JSONObject().apply {
                    put("ok", true)
                    put("fileName", fileName)
                    put("location", "Musique/Eveil/$fileName")
                }.toString()
            } else {
                val outDir = File(
                    context.getExternalFilesDir(Environment.DIRECTORY_MUSIC),
                    "Eveil"
                ).apply { mkdirs() }
                val dest = File(outDir, fileName)
                sourceFile.copyTo(dest, overwrite = true)
                MediaScannerConnection.scanFile(
                    context,
                    arrayOf(dest.absolutePath),
                    arrayOf("audio/wav"),
                    null
                )
                JSONObject().apply {
                    put("ok", true)
                    put("fileName", fileName)
                    put("location", dest.absolutePath)
                }.toString()
            }
        } catch (e: Exception) {
            JSONObject().apply {
                put("ok", false)
                put("error", e.localizedMessage ?: "Échec de la sauvegarde sur le téléphone")
            }.toString()
        }
    }

    private fun sanitizeFileName(raw: String): String {
        val base = raw.trim()
            .replace(Regex("[^A-Za-z0-9._-]"), "_")
            .ifBlank {
                "Eveil_${SimpleDateFormat("yyyy-MM-dd_HHmmss", Locale.US).format(Date())}"
            }
        return if (base.endsWith(".wav", ignoreCase = true)) base else "$base.wav"
    }
}
