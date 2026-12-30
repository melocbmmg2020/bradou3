package br.mg.cbmmg.bradou.alarme

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import org.json.JSONObject
import java.util.Locale

/**
 * Serviço em primeiro plano que toca o alarme de acionamento até o "A POSTOS":
 *   2 bipes → voz (natureza/endereço/mensagem) → 2 bipes → voz ...
 * em VOLUME DE ALARME (elevado ao máximo e restaurado no fim), com lanterna
 * piscando, vibração contínua e a tela de alarme aberta sobre a tela bloqueada.
 * Para sozinho após 10 minutos.
 */
class AlarmeService : Service() {
  companion object {
    const val ACAO_INICIAR = "br.mg.cbmmg.bradou.alarme.INICIAR"
    const val ACAO_PARAR = "br.mg.cbmmg.bradou.alarme.PARAR"
    const val ACAO_APOSTOS = "br.mg.cbmmg.bradou.alarme.APOSTOS"
    const val CANAL = "bradou_alarme_nativo"
    const val CANAL_FALHA = "bradou_alarme_falha"
    private const val NOTIF_ID = 5001
    private const val NOTIF_FALHA = 5002
    private const val DURACAO_MAX_MS = 10 * 60 * 1000L
    private const val PISCA_MS = 350L

    /** Alarme em andamento (lido pela tela de alarme e pelo módulo JS). */
    @Volatile var atual: DadosAlarme? = null
      private set

    /** Inicia (ou mantém, se já for o mesmo acionamento). Retorna false se o sistema recusar. */
    fun iniciar(ctx: Context, dados: DadosAlarme): Boolean {
      if (atual?.acionamentoId == dados.acionamentoId) return true
      return try {
        val i = Intent(ctx, AlarmeService::class.java).setAction(ACAO_INICIAR).putExtra("dados", dados.paraJson())
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        true
      } catch (e: Exception) {
        Log.e(TAG, "não foi possível iniciar o alarme: ${e.message}")
        false
      }
    }

    fun parar(ctx: Context) {
      if (atual == null) return
      try {
        ctx.startService(Intent(ctx, AlarmeService::class.java).setAction(ACAO_PARAR))
      } catch (e: Exception) {
        Log.w(TAG, "parar: ${e.message}")
      }
    }
  }

  private val principal = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var tts: TextToSpeech? = null
  private var ttsPronto = false
  private var lanternaId: String? = null
  private var lanternaAcesa = false
  private var volumeAnterior: Int? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var tocando = false
  private var vozGravada: MediaPlayer? = null
  @Volatile private var vozPronta = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACAO_INICIAR -> {
        val dados = intent.getStringExtra("dados")?.let { DadosAlarme.deJson(JSONObject(it)) }
        if (dados == null) { stopSelf(); return START_NOT_STICKY }
        comecar(dados)
      }
      ACAO_APOSTOS -> {
        val id = atual?.acionamentoId
        val teste = atual?.teste == true
        encerrar()
        if (id != null && !teste) enviarAPostos(id)
      }
      ACAO_PARAR -> encerrar()
      else -> if (atual == null) stopSelf()
    }
    return START_NOT_STICKY
  }

  // ------------------------------------------------------------------ início
  private fun comecar(dados: DadosAlarme) {
    val trocando = atual != null
    atual = dados
    entrarEmPrimeiroPlano(dados)
    if (trocando) return // novo acionamento enquanto tocava: só atualiza a tela/notificação
    tocando = true

    wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bradou:alarme")
      .apply { acquire(DURACAO_MAX_MS + 5000) }

    volumeNoMaximo()
    prepararSom()
    prepararVoz()
    prepararVozGravada(dados)
    vibrar()
    prepararLanterna()
    principal.post(piscaLanterna)
    principal.post { ciclo() }
    principal.postDelayed({ encerrar() }, DURACAO_MAX_MS)
    abrirTela()
  }

  private fun entrarEmPrimeiroPlano(dados: DadosAlarme) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      val canal = NotificationChannel(CANAL, "Alarme de acionamento (tela cheia)", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "Abre a tela de alarme sobre a tela bloqueada"
        setSound(null, null) // o som vem do próprio serviço (volume de alarme)
        enableVibration(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setBypassDnd(true)
      }
      nm.createNotificationChannel(canal)
    }
    val flagsPi = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0)
    val tela = PendingIntent.getActivity(this, 1, Intent(this, AlarmeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flagsPi)
    val aPostos = PendingIntent.getService(this, 2, Intent(this, AlarmeService::class.java).setAction(ACAO_APOSTOS), flagsPi)

    @Suppress("DEPRECATION")
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CANAL) else Notification.Builder(this).setPriority(Notification.PRIORITY_MAX)
    b.setSmallIcon(iconePequeno())
      .setContentTitle("🚨 ACIONAMENTO — ${dados.guarnicao}")
      .setContentText(listOf(dados.natureza, dados.endereco).filter { it.isNotBlank() }.joinToString(" — "))
      .setStyle(Notification.BigTextStyle().bigText(listOf(dados.natureza, dados.endereco, dados.mensagem).filter { it.isNotBlank() }.joinToString("\n")))
      .setCategory(Notification.CATEGORY_ALARM)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setColor(Color.parseColor("#F47920"))
      .setOngoing(true)
      .setAutoCancel(false)
      .setContentIntent(tela)
      .setFullScreenIntent(tela, true)
      .addAction(Notification.Action.Builder(null, "A POSTOS", aPostos).build())
    val n = b.build().apply { flags = flags or Notification.FLAG_INSISTENT }

    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    else startForeground(NOTIF_ID, n)
  }

  private fun iconePequeno(): Int {
    // ícone monocromático gerado pelo plugin do expo-notifications; senão, o do app
    val id = resources.getIdentifier("notification_icon", "drawable", packageName)
    return if (id != 0) id else applicationInfo.icon
  }

  private fun abrirTela() {
    // Com a tela bloqueada o sistema abre pelo fullScreenIntent; com o app em uso
    // esta chamada pode ser bloqueada (Android 10+) — aí vale a notificação.
    try {
      startActivity(Intent(this, AlarmeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (e: Exception) {
      Log.i(TAG, "tela de alarme pela notificação: ${e.message}")
    }
  }

  // ------------------------------------------------------------------ som
  private val atributosAlarme: AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ALARM)
    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
    .build()

  private fun volumeNoMaximo() {
    try {
      val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
      volumeAnterior = am.getStreamVolume(AudioManager.STREAM_ALARM)
      am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
    } catch (e: Exception) {
      Log.w(TAG, "volume: ${e.message}") // ex.: "Não perturbe" sem acesso concedido
    }
  }

  private fun restaurarVolume() {
    val v = volumeAnterior ?: return
    try {
      (getSystemService(Context.AUDIO_SERVICE) as AudioManager).setStreamVolume(AudioManager.STREAM_ALARM, v, 0)
    } catch (e: Exception) { /* ignora */ }
    volumeAnterior = null
  }

  private fun prepararSom() {
    // "alarme" = assets/sounds/alarme.wav, copiado para res/raw pelo expo-notifications
    val res = resources.getIdentifier("alarme", "raw", packageName)
    if (res == 0) return
    try {
      val afd = resources.openRawResourceFd(res)
      player = MediaPlayer().apply {
        setAudioAttributes(atributosAlarme)
        setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
        afd.close()
        isLooping = true
        prepare()
      }
    } catch (e: Exception) {
      Log.w(TAG, "som: ${e.message}")
    }
  }

  private fun prepararVoz() {
    tts = TextToSpeech(applicationContext) { status ->
      if (status == TextToSpeech.SUCCESS) {
        tts?.let { t ->
          val r = t.setLanguage(Locale("pt", "BR"))
          if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) t.setLanguage(Locale("pt"))
          t.setAudioAttributes(atributosAlarme)
          t.setSpeechRate(0.95f)
          t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) { principal.postDelayed({ depoisDaFala() }, 600) }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { principal.postDelayed({ depoisDaFala() }, 600) }
          })
          ttsPronto = true
        }
      } else {
        Log.w(TAG, "voz indisponível (status $status): só bipes")
      }
    }
  }

  /** Um ciclo: 2 bipes (≈4,2 s) e depois a voz; o fim da voz agenda o próximo ciclo. */
  private fun ciclo() {
    if (!tocando) return
    val d = atual ?: return
    try { player?.seekTo(0); player?.start() } catch (e: Exception) { /* ignora */ }
    principal.postDelayed({
      if (!tocando) return@postDelayed
      try { player?.pause() } catch (e: Exception) { /* ignora */ }
      val t = tts
      if (ttsPronto && t != null) {
        val params = Bundle().apply { putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f) }
        val r = t.speak(d.textoFalado(), TextToSpeech.QUEUE_FLUSH, params, "bradou-${System.currentTimeMillis()}")
        if (r != TextToSpeech.SUCCESS) principal.postDelayed({ depoisDaFala() }, 500)
      } else {
        principal.postDelayed({ depoisDaFala() }, 500)
      }
    }, 4200)
  }

  /** Depois da natureza falada: toca a mensagem de voz gravada (se houver) e volta aos bipes. */
  private fun depoisDaFala() {
    if (!tocando) return
    val v = vozGravada
    if (vozPronta && v != null) {
      try {
        v.setOnCompletionListener { principal.postDelayed({ ciclo() }, 700) }
        v.seekTo(0)
        v.start()
        return
      } catch (e: Exception) {
        Log.w(TAG, "voz gravada: ${e.message}")
      }
    }
    ciclo()
  }

  /** Baixa a mensagem de voz da central em segundo plano; enquanto não chega, o alarme segue normal. */
  private fun prepararVozGravada(dados: DadosAlarme) {
    if (dados.audioVoz.isBlank()) return
    val ctx = applicationContext
    Thread {
      val arq = java.io.File(ctx.cacheDir, "voz-${dados.acionamentoId}.wav")
      if (!arq.exists() && !Servidor.baixar(ctx, dados.audioVoz, arq)) return@Thread
      principal.post {
        if (!tocando || atual?.acionamentoId != dados.acionamentoId) return@post
        try {
          vozGravada = MediaPlayer().apply {
            setAudioAttributes(atributosAlarme)
            setDataSource(arq.path)
            prepare()
          }
          vozPronta = true
        } catch (e: Exception) {
          Log.w(TAG, "voz gravada: ${e.message}")
        }
      }
    }.start()
  }

  // ------------------------------------------------------------------ vibração
  private fun vibrador(): Vibrator? =
    if (Build.VERSION.SDK_INT >= 31) (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
    else @Suppress("DEPRECATION") (getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator)

  private fun vibrar() {
    val v = vibrador() ?: return
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        @Suppress("DEPRECATION")
        v.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 500, 500), 0), atributosAlarme)
      } else {
        @Suppress("DEPRECATION")
        v.vibrate(longArrayOf(0, 500, 500), 0)
      }
    } catch (e: Exception) { Log.w(TAG, "vibração: ${e.message}") }
  }

  // ------------------------------------------------------------------ lanterna
  private fun prepararLanterna() {
    try {
      val cm = getSystemService(Context.CAMERA_SERVICE) as CameraManager
      lanternaId = cm.cameraIdList.firstOrNull { id ->
        val c = cm.getCameraCharacteristics(id)
        c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true &&
          c.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
      } ?: cm.cameraIdList.firstOrNull { cm.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true }
    } catch (e: Exception) {
      Log.w(TAG, "lanterna indisponível: ${e.message}")
    }
  }

  private val piscaLanterna = object : Runnable {
    override fun run() {
      if (!tocando) return
      lanterna(!lanternaAcesa)
      principal.postDelayed(this, PISCA_MS)
    }
  }

  private fun lanterna(acesa: Boolean) {
    val id = lanternaId ?: return
    try {
      (getSystemService(Context.CAMERA_SERVICE) as CameraManager).setTorchMode(id, acesa)
      lanternaAcesa = acesa
    } catch (e: Exception) {
      // câmera em uso por outro app, ou o fabricante bloqueia em 2º plano
      lanternaId = null
      Log.w(TAG, "lanterna: ${e.message}")
    }
  }

  // ------------------------------------------------------------------ fim
  private fun encerrar() {
    tocando = false
    atual = null
    principal.removeCallbacksAndMessages(null)
    lanterna(false)
    try { player?.stop(); player?.release() } catch (e: Exception) { /* ignora */ }
    player = null
    vozPronta = false
    try { vozGravada?.stop(); vozGravada?.release() } catch (e: Exception) { /* ignora */ }
    vozGravada = null
    try { cacheDir.listFiles { f -> f.name.startsWith("voz-") }?.forEach { it.delete() } } catch (e: Exception) { /* ignora */ }
    try { tts?.stop(); tts?.shutdown() } catch (e: Exception) { /* ignora */ }
    tts = null
    ttsPronto = false
    try { vibrador()?.cancel() } catch (e: Exception) { /* ignora */ }
    restaurarVolume()
    try { wakeLock?.takeIf { it.isHeld }?.release() } catch (e: Exception) { /* ignora */ }
    wakeLock = null
    if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
    stopSelf()
  }

  override fun onDestroy() {
    if (tocando) encerrar()
    super.onDestroy()
  }

  /** Envia o "A POSTOS" ao servidor em 2º plano, com 3 tentativas. */
  private fun enviarAPostos(id: String) {
    Preferencias.marcarAPostos(applicationContext, id)
    val ctx = applicationContext
    Thread {
      var ok = false
      for (tentativa in 1..3) {
        if (Servidor.aPostos(ctx, id)) { ok = true; break }
        Thread.sleep(3000L * tentativa)
      }
      if (!ok) avisarFalha(ctx)
    }.start()
  }

  private fun avisarFalha(ctx: Context) {
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(NotificationChannel(CANAL_FALHA, "Falhas de envio", NotificationManager.IMPORTANCE_HIGH))
    }
    @Suppress("DEPRECATION")
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(ctx, CANAL_FALHA) else Notification.Builder(ctx)
    val abrir = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
    val flagsPi = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0)
    b.setSmallIcon(iconePequeno())
      .setContentTitle("A POSTOS não enviado")
      .setContentText("Sem conexão com o servidor. Abra o Bradou e confirme de novo.")
      .setAutoCancel(true)
    if (abrir != null) b.setContentIntent(PendingIntent.getActivity(ctx, 3, abrir, flagsPi))
    nm.notify(NOTIF_FALHA, b.build())
  }
}
