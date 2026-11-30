package com.windock.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * One-shot speech to text for the Tara voice tab. Only the recognised text goes back to the page;
 * no audio is stored or sent by Pairy. Call every method on the main thread.
 */
class VoiceInput(private val activity: Activity, private val deliver: (text: String, error: String) -> Unit) {
    private var recognizer: SpeechRecognizer? = null
    private var waitingForPermission = false

    fun start() {
        if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            waitingForPermission = true
            activity.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQUEST)
            return
        }
        listen()
    }

    fun onPermissionResult(requestCode: Int, grantResults: IntArray) {
        if (requestCode != REQUEST || !waitingForPermission) return
        waitingForPermission = false
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) listen() else deliver("", "not-allowed")
    }

    private fun listen() {
        stop()
        if (!SpeechRecognizer.isRecognitionAvailable(activity)) { deliver("", "unavailable"); return }
        val engine = SpeechRecognizer.createSpeechRecognizer(activity)
        recognizer = engine
        engine.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle?) {
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                deliver(text, "")
            }
            override fun onError(error: Int) {
                deliver("", when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
                    else -> "error-$error"
                })
            }
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        engine.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1))
    }

    fun stop() {
        waitingForPermission = false
        recognizer?.let { it.cancel(); it.destroy() }
        recognizer = null
    }

    private companion object { const val REQUEST = 4127 }
}
