package br.mg.cbmmg.bradou.alarme

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

/** Ponte JS ↔ alarme nativo. */
class BradouAlarmeModule : Module() {
  private val ctx: Context
    get() = appContext.reactContext ?: throw IllegalStateException("contexto indisponível")

  override fun definition() = ModuleDefinition {
    Name("BradouAlarme")

    /** Servidor e sessão, para o "A POSTOS" funcionar com o app fechado. */
    Function("configurar") { servidor: String, token: String? ->
      Preferencias.configurar(ctx, servidor, token)
    }

    Function("iniciar") { json: String ->
      val d = DadosAlarme.deJson(JSONObject(json)) ?: return@Function false
      AlarmeService.iniciar(ctx, d)
    }

    Function("parar") {
      AlarmeService.parar(ctx)
    }

    Function("tocando") {
      AlarmeService.atual?.acionamentoId
    }

    Function("marcarAPostos") { id: String ->
      Preferencias.marcarAPostos(ctx, id)
    }

    /** Android 14+: a permissão de tela cheia precisa ser liberada pelo usuário. */
    Function("podeTelaCheia") {
      if (Build.VERSION.SDK_INT >= 34) {
        (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).canUseFullScreenIntent()
      } else true
    }

    Function("abrirConfigTelaCheia") {
      val i = if (Build.VERSION.SDK_INT >= 34) {
        Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${ctx.packageName}"))
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
      }
      ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Acesso ao "Não perturbe": permite pôr o volume de alarme no máximo mesmo nele. */
    Function("temAcessoNaoPerturbe") {
      (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).isNotificationPolicyAccessGranted
    }

    Function("abrirConfigNaoPerturbe") {
      ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }
}
