package io.github.yvictor0.mico.capture

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Captura o SOM QUE TOCA NO CELULAR (AudioPlaybackCapture, Android 10+) e entrega ao JS em blocos PCM s16le,
 * 48 kHz estéreo, codificados em base64 (evento "onAudio").
 */
class MicoCaptureModule : Module() {
  private var pending: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("MicoCapture")

    Events("onAudio", "onStopped")

    Function("isSupported") { Build.VERSION.SDK_INT >= 29 }

    // Mostra o pedido do Android ("começar a gravar/transmitir?") e inicia o serviço de captura.
    AsyncFunction("start") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("E_NO_ACTIVITY", "Tela do app indisponível.", null)
      } else if (Build.VERSION.SDK_INT < 29) {
        promise.reject("E_UNSUPPORTED", "Precisa do Android 10 ou mais novo.", null)
      } else if (pending != null) {
        promise.reject("E_BUSY", "Já existe um pedido de permissão em andamento.", null)
      } else {
        pending = promise
        val mpm = activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        activity.startActivityForResult(mpm.createScreenCaptureIntent(), REQUEST_CODE)
      }
    }

    Function("stop") {
      val ctx = appContext.reactContext
      if (ctx != null) CaptureService.stop(ctx)
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != REQUEST_CODE) return@OnActivityResult
      val promise = pending ?: return@OnActivityResult
      pending = null
      val data = payload.data
      val ctx = appContext.reactContext
      if (payload.resultCode != Activity.RESULT_OK || data == null || ctx == null) {
        promise.reject("E_DENIED", "Permissão negada.", null)
        return@OnActivityResult
      }
      CaptureService.onAudio = { b64 -> sendEvent("onAudio", mapOf("data" to b64)) }
      CaptureService.onStopped = { reason -> sendEvent("onStopped", mapOf("reason" to reason)) }
      val intent = Intent(ctx, CaptureService::class.java)
        .putExtra(CaptureService.EXTRA_CODE, payload.resultCode)
        .putExtra(CaptureService.EXTRA_DATA, data)
      if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(intent) else ctx.startService(intent)
      promise.resolve(null)
    }

    OnDestroy {
      appContext.reactContext?.let { CaptureService.stop(it) }
    }
  }

  companion object {
    private const val REQUEST_CODE = 7311
  }
}
