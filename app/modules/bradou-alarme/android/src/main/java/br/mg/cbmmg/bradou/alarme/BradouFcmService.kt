package br.mg.cbmmg.bradou.alarme

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Recebe TODOS os pushes do app (prioridade maior que a do expo-notifications).
 *
 * - "ACIONAMENTO": dispara o alarme nativo (som + voz + lanterna + tela),
 *   que funciona com o celular bloqueado e o app fechado.
 * - Qualquer outro: repassa ao expo-notifications, que segue funcionando
 *   normalmente (avisos, push silencioso, token).
 *
 * O repasse usa reflexão para não depender, na compilação, da estrutura
 * interna do expo-notifications. Se a classe mudar numa versão futura do
 * Expo, o log mostra "delegado do Expo indisponível" — os acionamentos
 * continuam funcionando, mas avisos comuns deixariam de aparecer.
 */
class BradouFcmService : FirebaseMessagingService() {
  private val expo by lazy { DelegadoExpo(this) }

  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val json = DadosAlarme.dePush(remoteMessage.data)
    if (json?.optString("tipo") == "ACIONAMENTO") {
      val dados = DadosAlarme.deJson(json)
      if (dados != null && Preferencias.jaAPostos(this, dados.acionamentoId)) return // reenvio após "a postos"
      if (dados != null && Preferencias.logado(this) && AlarmeService.iniciar(this, dados)) return
      // Falhou (sistema recusou o serviço, ou sessão do alarme nativo vazia):
      // o acionamento vem só com dados, então o Expo não mostraria nada. Mostra aqui.
      avisoReserva(json)
      return
    }
    expo.chamar("onMessageReceived", RemoteMessage::class.java, remoteMessage)
  }

  private fun avisoReserva(json: org.json.JSONObject) {
    try {
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val canal = "acionamento_reserva"
      if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(canal) == null) {
        val som = resources.getIdentifier("alarme", "raw", packageName)
        nm.createNotificationChannel(NotificationChannel(canal, "Acionamento (reserva)", NotificationManager.IMPORTANCE_HIGH).apply {
          if (som != 0) setSound(Uri.parse("android.resource://$packageName/$som"),
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
          enableVibration(true)
          vibrationPattern = longArrayOf(0, 500, 500, 500, 500, 500, 500)
          lockscreenVisibility = Notification.VISIBILITY_PUBLIC
          setBypassDnd(true)
        })
      }
      val abrir = packageManager.getLaunchIntentForPackage(packageName)
      val pi = abrir?.let { PendingIntent.getActivity(this, 7, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }
      @Suppress("DEPRECATION")
      val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, canal) else Notification.Builder(this).setPriority(Notification.PRIORITY_MAX)
      val id = resources.getIdentifier("notification_icon", "drawable", packageName)
      b.setSmallIcon(if (id != 0) id else applicationInfo.icon)
        .setContentTitle(json.optString("titulo").ifBlank { "🚨 ACIONAMENTO — ${json.optString("guarnicao")}" })
        .setContentText(json.optString("corpo").ifBlank { json.optString("natureza") })
        .setCategory(Notification.CATEGORY_ALARM)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setAutoCancel(true)
      if (pi != null) b.setContentIntent(pi).setFullScreenIntent(pi, true)
      nm.notify(json.optString("acionamentoId").hashCode(), b.build().apply { flags = flags or Notification.FLAG_INSISTENT })
    } catch (e: Throwable) {
      Log.e(TAG, "aviso de reserva: ${e.message}")
    }
  }

  override fun onNewToken(token: String) {
    expo.chamar("onNewToken", String::class.java, token)
  }

  override fun onDeletedMessages() {
    expo.chamar("onDeletedMessages", null, null)
  }
}

internal class DelegadoExpo(ctx: Context) {
  private val alvo: Any? = try {
    Class.forName("expo.modules.notifications.service.delegates.FirebaseMessagingDelegate")
      .getConstructor(Context::class.java)
      .newInstance(ctx)
  } catch (e: Throwable) {
    Log.e(TAG, "delegado do Expo indisponível: ${e.message}")
    null
  }

  fun chamar(metodo: String, tipo: Class<*>?, arg: Any?) {
    val d = alvo ?: return
    try {
      if (tipo == null) d.javaClass.getMethod(metodo).invoke(d)
      else d.javaClass.getMethod(metodo, tipo).invoke(d, arg)
    } catch (e: Throwable) {
      Log.e(TAG, "falha ao repassar $metodo ao Expo: ${e.message}")
    }
  }
}
