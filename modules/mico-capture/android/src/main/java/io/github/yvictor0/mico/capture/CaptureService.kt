package io.github.yvictor0.mico.capture

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioAttributes
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Base64

/** Serviço em primeiro plano (obrigatório para capturar áudio do sistema) que lê o som do celular. */
class CaptureService : Service() {
  private var projection: MediaProjection? = null
  private var record: AudioRecord? = null
  private var worker: Thread? = null
  @Volatile private var running = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    goForeground()
    val code = intent?.getIntExtra(EXTRA_CODE, 0) ?: 0
    @Suppress("DEPRECATION")
    val data: Intent? =
      if (Build.VERSION.SDK_INT >= 33) intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
      else intent?.getParcelableExtra(EXTRA_DATA)
    if (data == null) {
      fail("Sem permissão de captura.")
      return START_NOT_STICKY
    }
    try {
      begin(code, data)
    } catch (e: Exception) {
      fail(e.message ?: "Falha ao iniciar a captura.")
    }
    return START_NOT_STICKY
  }

  private fun goForeground() {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "mic.o", NotificationManager.IMPORTANCE_LOW))
    }
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    val n = builder
      .setContentTitle("mic.o")
      .setContentText("Enviando o som do celular para o PC")
      .setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setOngoing(true)
      .build()
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
    } else {
      startForeground(NOTIF_ID, n)
    }
  }

  @SuppressLint("MissingPermission") // RECORD_AUDIO é pedido pelo app antes de iniciar
  private fun begin(code: Int, data: Intent) {
    val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    val proj = mpm.getMediaProjection(code, data)
    projection = proj
    // Obrigatório no Android 14+: registrar o callback antes de usar a projeção.
    proj.registerCallback(object : MediaProjection.Callback() {
      override fun onStop() {
        fail("A captura foi encerrada pelo sistema.")
      }
    }, Handler(Looper.getMainLooper()))

    val cfg = AudioPlaybackCaptureConfiguration.Builder(proj)
      .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
      .addMatchingUsage(AudioAttributes.USAGE_GAME)
      .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
      .build()
    val fmt = AudioFormat.Builder()
      .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
      .setSampleRate(SAMPLE_RATE)
      .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
      .build()
    val min = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT)
    val rec = AudioRecord.Builder()
      .setAudioFormat(fmt)
      .setBufferSizeInBytes(maxOf(min * 2, 16384))
      .setAudioPlaybackCaptureConfig(cfg)
      .build()
    record = rec
    rec.startRecording()
    running = true
    worker = Thread {
      val buf = ByteArray(CHUNK)
      while (running) {
        val n = rec.read(buf, 0, buf.size)
        if (n > 0) onAudio?.invoke(Base64.encodeToString(buf, 0, n, Base64.NO_WRAP))
        else if (n < 0) break
      }
    }.also {
      it.isDaemon = true
      it.start()
    }
  }

  private fun fail(reason: String) {
    onStopped?.invoke(reason)
    stopSelf()
  }

  override fun onDestroy() {
    running = false
    try { record?.stop() } catch (_: Exception) {}
    try { record?.release() } catch (_: Exception) {}
    try { projection?.stop() } catch (_: Exception) {}
    record = null
    projection = null
    super.onDestroy()
  }

  companion object {
    const val EXTRA_CODE = "mico_code"
    const val EXTRA_DATA = "mico_data"
    private const val CHANNEL = "mico_capture"
    private const val NOTIF_ID = 7311
    private const val SAMPLE_RATE = 48000
    private const val CHUNK = 4096

    @Volatile var onAudio: ((String) -> Unit)? = null
    @Volatile var onStopped: ((String) -> Unit)? = null

    fun stop(ctx: Context) {
      ctx.stopService(Intent(ctx, CaptureService::class.java))
    }
  }
}
