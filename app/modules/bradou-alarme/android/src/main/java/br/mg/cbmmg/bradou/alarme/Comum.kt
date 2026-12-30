package br.mg.cbmmg.bradou.alarme

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

internal const val TAG = "BradouAlarme"

/** Dados de um acionamento, como chegam no push do servidor. */
data class DadosAlarme(
  val acionamentoId: String,
  val guarnicao: String,
  val viatura: String,
  val natureza: String,
  val endereco: String,
  val mensagem: String,
  val obs: String,
  val teste: Boolean,
  /** Localização da ocorrência (links prontos do servidor); vazio se a central não informou. */
  val mapa: String = "",
  val waze: String = "",
  /** Mensagem de voz gravada na central (link relativo ao servidor); vazio se não houver. */
  val audioVoz: String = "",
) {
  /** Texto lido em voz alta. Siglas como "ABT" são soletradas: "A B T". */
  fun textoFalado(): String {
    val sigla = Regex("\\b([A-Z]{2,4})\\b").replace(guarnicao) { m -> m.value.toCharArray().joinToString(" ") }.replace("-", " ")
    val partes = mutableListOf("Atenção, $sigla.", if (teste) "Teste de alarme." else "Acionamento.", "$natureza.")
    if (endereco.isNotBlank()) partes.add("Endereço: $endereco.")
    if (mensagem.isNotBlank()) partes.add(mensagem)
    return partes.joinToString(" ")
  }

  fun paraJson(): String = JSONObject()
    .put("acionamentoId", acionamentoId).put("guarnicao", guarnicao).put("viatura", viatura)
    .put("natureza", natureza).put("endereco", endereco).put("mensagem", mensagem)
    .put("obs", obs).put("teste", teste).put("mapa", mapa).put("waze", waze).put("audioVoz", audioVoz).toString()

  companion object {
    fun deJson(j: JSONObject): DadosAlarme? {
      val id = j.optString("acionamentoId")
      if (id.isBlank()) return null
      return DadosAlarme(
        acionamentoId = id,
        guarnicao = j.optString("guarnicao", "Guarnição"),
        viatura = j.optString("viatura"),
        natureza = j.optString("natureza", "Acionamento"),
        endereco = j.optString("endereco"),
        mensagem = j.optString("mensagem"),
        obs = j.optString("obs"),
        teste = j.optBoolean("teste", false),
        mapa = j.optString("mapa"),
        waze = j.optString("waze"),
        audioVoz = j.optString("audioVoz"),
      )
    }

    /**
     * O Expo entrega os dados do push dentro de data["body"] (JSON em texto).
     * Aceita também os campos soltos em data, para outros remetentes.
     */
    fun dePush(data: Map<String, String>): JSONObject? {
      return try {
        data["body"]?.let { JSONObject(it) } ?: JSONObject(data as Map<*, *>)
      } catch (e: Exception) {
        null
      }
    }
  }
}

/** Servidor, sessão e "a postos" já dados (SharedPreferences privadas do app). */
object Preferencias {
  private const val ARQ = "bradou_alarme"

  private fun p(ctx: Context) = ctx.getSharedPreferences(ARQ, Context.MODE_PRIVATE)

  fun configurar(ctx: Context, servidor: String?, token: String?) {
    p(ctx).edit().putString("servidor", servidor ?: "").putString("token", token ?: "").apply()
  }

  fun servidor(ctx: Context) = p(ctx).getString("servidor", "") ?: ""
  fun token(ctx: Context) = p(ctx).getString("token", "") ?: ""
  fun logado(ctx: Context) = token(ctx).isNotBlank()

  fun marcarAPostos(ctx: Context, id: String) {
    val atuais = (p(ctx).getStringSet("apostos", emptySet()) ?: emptySet()).toMutableSet()
    atuais.add(id)
    // guarda só os 50 mais recentes
    p(ctx).edit().putStringSet("apostos", atuais.toList().takeLast(50).toSet()).apply()
  }

  fun jaAPostos(ctx: Context, id: String) = p(ctx).getStringSet("apostos", emptySet())?.contains(id) == true
}

/** Chamadas HTTP simples ao servidor do Bradou (sem bibliotecas extras). */
object Servidor {
  /** Baixa um arquivo do servidor (ex.: a mensagem de voz) para o cache. */
  fun baixar(ctx: Context, caminho: String, destino: java.io.File): Boolean {
    val base = Preferencias.servidor(ctx).trimEnd('/')
    val url = if (caminho.startsWith("http")) caminho else base + caminho
    if (!url.startsWith("http")) return false
    var con: HttpURLConnection? = null
    return try {
      con = (URL(url).openConnection() as HttpURLConnection).apply { connectTimeout = 10000; readTimeout = 20000 }
      if (con.responseCode !in 200..299) return false
      val tmp = java.io.File(destino.path + ".tmp")
      con.inputStream.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
      tmp.renameTo(destino)
    } catch (e: Exception) {
      Log.w(TAG, "falha ao baixar $caminho: ${e.message}")
      false
    } finally {
      con?.disconnect()
    }
  }

  fun aPostos(ctx: Context, acionamentoId: String): Boolean =
    chamar(ctx, "POST", "/api/acionamentos/$acionamentoId/ciencia") != null

  fun estado(ctx: Context): JSONObject? = chamar(ctx, "GET", "/api/me/estado")?.let {
    try { JSONObject(it) } catch (e: Exception) { null }
  }

  private fun chamar(ctx: Context, metodo: String, caminho: String): String? {
    val base = Preferencias.servidor(ctx).trimEnd('/')
    val token = Preferencias.token(ctx)
    if (base.isBlank() || token.isBlank()) return null
    var con: HttpURLConnection? = null
    return try {
      con = (URL(base + caminho).openConnection() as HttpURLConnection).apply {
        requestMethod = metodo
        connectTimeout = 8000
        readTimeout = 8000
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("Content-Type", "application/json")
        if (metodo == "POST") {
          doOutput = true
          outputStream.use { it.write("{}".toByteArray()) }
        }
      }
      if (con.responseCode in 200..299) con.inputStream.bufferedReader().use { it.readText() } else null
    } catch (e: Exception) {
      Log.w(TAG, "falha $metodo $caminho: ${e.message}")
      null
    } finally {
      con?.disconnect()
    }
  }
}
