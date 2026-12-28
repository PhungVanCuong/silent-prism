package com.wipegemini.reader

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Native Audio Engine for "Giọng Chị Google":
 *  - Plays MP3 bytes via `MediaPlayer` + `PlaybackParams` (1.0x–3.0x, pitch 1.0f, zero distortion)
 *  - Stores & LRU-prunes MP3 files in `cacheDir/tts_cache` + background pre-fetching
 *  - Seamless automatic fallback to `android.speech.tts.TextToSpeech` (vi-VN / en-US / multi-lang)
 *  - Requests `AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK` & toggles `FLAG_KEEP_SCREEN_ON`
 */
class NativeAudioEngine(
    private val context: Context,
    private val onEvent: (playId: String, event: String) -> Unit,
    private val onKeepScreenOn: (keepOn: Boolean) -> Unit
) : TextToSpeech.OnInitListener {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val cacheDir = File(context.cacheDir, "tts_cache").apply { mkdirs() }
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .build()

    private var mediaPlayer: MediaPlayer? = null
    private var activePlayId: String? = null
    private var currentSpeed: Float = 1.25f
    private var ttsReady = false
    private var textToSpeech: TextToSpeech? = null
    private var audioFocusRequest: AudioFocusRequest? = null

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            pause()
        }
    }

    init {
        mainHandler.post {
            try {
                textToSpeech = TextToSpeech(context.applicationContext, this)
            } catch (_: Exception) {
            }
        }
    }

    override fun onInit(status: Int) {
        ttsReady = status == TextToSpeech.SUCCESS
        textToSpeech?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                val id = utteranceId ?: return
                mainHandler.post {
                    onKeepScreenOn(false)
                    onEvent(id, "ended")
                }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                val id = utteranceId ?: return
                mainHandler.post {
                    onKeepScreenOn(false)
                    onEvent(id, "error")
                }
            }

            override fun onError(utteranceId: String?, errorCode: Int) {
                val id = utteranceId ?: return
                mainHandler.post {
                    onKeepScreenOn(false)
                    onEvent(id, "error")
                }
            }
        })
    }

    fun playBase64Mp3(playId: String, base64Mp3: String, speed: Float) {
        currentSpeed = speed.coerceIn(1.0f, 3.0f)
        scope.launch {
            try {
                val bytes = Base64.decode(base64Mp3, Base64.DEFAULT)
                val file = File(cacheDir, "${md5(bytes)}.mp3")
                if (!file.exists()) {
                    file.writeBytes(bytes)
                    pruneCacheIfNeeded()
                }
                mainHandler.post {
                    startMediaPlayerFile(playId, file, currentSpeed)
                }
            } catch (_: Exception) {
                mainHandler.post { onEvent(playId, "error") }
            }
        }
    }

    fun prefetchGoogleTts(text: String, lang: String) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        scope.launch {
            try {
                val tl = normalizeLang(lang)
                val target = File(cacheDir, "url_${md5("$tl:$clean".toByteArray())}.mp3")
                if (target.exists() && target.length() > 128) return@launch
                val encoded = URLEncoder.encode(clean.take(180), "UTF-8")
                val url = "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=$tl&q=$encoded"
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", NativeHttpClient.DEFAULT_UA)
                    .build()
                httpClient.newCall(req).execute().use { res ->
                    if (res.isSuccessful) {
                        val bytes = res.body?.bytes() ?: return@use
                        if (bytes.size > 128) {
                            target.writeBytes(bytes)
                            pruneCacheIfNeeded()
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun speakFallback(utterId: String, text: String, lang: String, speed: Float) {
        currentSpeed = speed.coerceIn(1.0f, 3.0f)
        mainHandler.post {
            stopInternal(notify = false)
            if (!ttsReady || textToSpeech == null) {
                onEvent(utterId, "error")
                return@post
            }
            requestAudioFocus()
            onKeepScreenOn(true)
            activePlayId = utterId
            val tts = textToSpeech!!
            val locale = toLocale(lang)
            val langStatus = tts.isLanguageAvailable(locale)
            if (langStatus >= TextToSpeech.LANG_AVAILABLE) {
                tts.language = locale
            } else {
                tts.language = Locale("vi", "VN")
            }
            tts.setSpeechRate(currentSpeed)
            tts.setPitch(1.0f)
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utterId)
        }
    }

    fun pause() {
        mainHandler.post {
            try {
                if (mediaPlayer?.isPlaying == true) mediaPlayer?.pause()
            } catch (_: Exception) {
            }
            try {
                textToSpeech?.stop()
            } catch (_: Exception) {
            }
            onKeepScreenOn(false)
        }
    }

    fun resume() {
        mainHandler.post {
            try {
                val mp = mediaPlayer
                if (mp != null && !mp.isPlaying) {
                    requestAudioFocus()
                    mp.start()
                    onKeepScreenOn(true)
                }
            } catch (_: Exception) {
            }
        }
    }

    fun stop() {
        mainHandler.post {
            stopInternal(notify = true)
        }
    }

    fun release() {
        mainHandler.post {
            stopInternal(notify = false)
            try {
                textToSpeech?.shutdown()
            } catch (_: Exception) {
            }
            textToSpeech = null
        }
    }

    private fun startMediaPlayerFile(playId: String, file: File, speed: Float) {
        stopInternal(notify = false)
        if (!requestAudioFocus()) {
            onEvent(playId, "error")
            return
        }
        try {
            val mp = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                setDataSource(file.absolutePath)
                setOnCompletionListener {
                    mainHandler.post {
                        if (activePlayId == playId) {
                            releasePlayerOnly()
                            abandonAudioFocus()
                            onKeepScreenOn(false)
                            onEvent(playId, "ended")
                        }
                    }
                }
                setOnErrorListener { _, _, _ ->
                    mainHandler.post {
                        if (activePlayId == playId) {
                            releasePlayerOnly()
                            abandonAudioFocus()
                            onKeepScreenOn(false)
                            onEvent(playId, "error")
                        }
                    }
                    true
                }
                prepare()
                playbackParams = PlaybackParams().setSpeed(speed).setPitch(1.0f)
                start()
            }
            mediaPlayer = mp
            activePlayId = playId
            onKeepScreenOn(true)
        } catch (_: Exception) {
            releasePlayerOnly()
            abandonAudioFocus()
            onKeepScreenOn(false)
            onEvent(playId, "error")
        }
    }

    private fun stopInternal(notify: Boolean) {
        val oldId = activePlayId
        activePlayId = null
        releasePlayerOnly()
        try {
            textToSpeech?.stop()
        } catch (_: Exception) {
        }
        abandonAudioFocus()
        onKeepScreenOn(false)
        if (notify && oldId != null) {
            onEvent(oldId, "stopped")
        }
    }

    private fun releasePlayerOnly() {
        try {
            mediaPlayer?.stop()
        } catch (_: Exception) {
        }
        try {
            mediaPlayer?.release()
        } catch (_: Exception) {
        }
        mediaPlayer = null
    }

    private fun requestAudioFocus(): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setOnAudioFocusChangeListener(focusListener)
                    .build()
                audioFocusRequest = req
                audioManager.requestAudioFocus(req) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            } else {
                @Suppress("DEPRECATION")
                audioManager.requestAudioFocus(
                    focusListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                ) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            }
        } catch (_: Exception) {
            true
        }
    }

    private fun abandonAudioFocus() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
            } else {
                @Suppress("DEPRECATION")
                audioManager.abandonAudioFocus(focusListener)
            }
        } catch (_: Exception) {
        }
    }

    private fun pruneCacheIfNeeded() {
        val files = cacheDir.listFiles() ?: return
        var total = files.sumOf { it.length() }
        val limit = 20L * 1024L * 1024L
        if (total <= limit) return
        files.sortBy { it.lastModified() }
        for (f in files) {
            if (total <= limit * 3 / 4) break
            val len = f.length()
            if (f.delete()) total -= len
        }
    }

    private fun normalizeLang(lang: String): String {
        val lower = lang.trim().lowercase(Locale.ROOT)
        return when {
            lower.startsWith("vi") -> "vi"
            lower.startsWith("en") -> "en"
            lower.startsWith("ja") || lower == "jp" -> "ja"
            lower.startsWith("ko") || lower == "kr" -> "ko"
            lower.startsWith("zh-tw") || lower.startsWith("zh-hk") -> "zh-TW"
            lower.startsWith("zh") -> "zh-CN"
            lower.isBlank() -> "vi"
            else -> lower
        }
    }

    private fun toLocale(lang: String): Locale {
        val norm = normalizeLang(lang)
        return when (norm) {
            "vi" -> Locale("vi", "VN")
            "en" -> Locale.US
            "ja" -> Locale.JAPAN
            "ko" -> Locale.KOREA
            "zh-TW" -> Locale.TRADITIONAL_CHINESE
            "zh-CN" -> Locale.SIMPLIFIED_CHINESE
            else -> Locale.forLanguageTag(norm)
        }
    }

    private fun md5(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("MD5").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }
}
