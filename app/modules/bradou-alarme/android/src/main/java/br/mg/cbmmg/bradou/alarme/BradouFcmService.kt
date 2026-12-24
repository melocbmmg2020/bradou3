package br.mg.cbmmg.bradou.alarme

import android.content.Context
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
    if (json?.optString("tipo") == "ACIONAMENTO" && Preferencias.logado(this)) {
      val dados = DadosAlarme.deJson(json)
      if (dados != null) {
        if (Preferencias.jaAPostos(this, dados.acionamentoId)) return // reenvio após "a postos"
        if (AlarmeService.iniciar(this, dados)) return
        // falhou (ex.: sistema recusou o serviço): o Expo mostra a notificação comum com som
      }
    }
    expo.chamar("onMessageReceived", RemoteMessage::class.java, remoteMessage)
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
