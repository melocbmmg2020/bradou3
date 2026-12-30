package br.mg.cbmmg.bradou.alarme

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.net.Uri
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Tela de alarme nativa: abre sobre a tela bloqueada, acende a tela no brilho
 * máximo e pisca vermelho/branco. Mostra quem da guarnição já está a postos.
 * O botão "A POSTOS" funciona sem desbloquear o celular.
 */
class AlarmeActivity : Activity() {
  private val VERMELHO = Color.parseColor("#D7141A")
  private val LARANJA = Color.parseColor("#F47920")
  private val CINZA = Color.parseColor("#434A4F")
  private val VERDE = Color.parseColor("#2E7D32")

  private val h = Handler(Looper.getMainLooper())
  private lateinit var raiz: LinearLayout
  private lateinit var titulo: TextView
  private lateinit var guarnicao: TextView
  private lateinit var natureza: TextView
  private lateinit var detalhes: TextView
  private lateinit var equipe: TextView
  private lateinit var botao: Button
  private lateinit var linhaMapa: LinearLayout
  private var aPostosDado = false
  private var claro = false
  private var ultimaConsulta = 0L

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    window.attributes = window.attributes.apply { screenBrightness = 1f }
    montar()
  }

  private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

  private fun texto(tam: Float, negrito: Boolean = false) = TextView(this).apply {
    setTextSize(TypedValue.COMPLEX_UNIT_SP, tam)
    setTextColor(Color.WHITE)
    gravity = Gravity.CENTER_HORIZONTAL
    if (negrito) typeface = Typeface.DEFAULT_BOLD
  }

  private fun montar() {
    raiz = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(20), dp(36), dp(20), dp(28))
      setBackgroundColor(VERMELHO)
    }
    titulo = texto(34f, true).apply { letterSpacing = 0.1f }
    guarnicao = texto(22f, true)
    val caixa = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(16), dp(14), dp(16), dp(14))
      background = GradientDrawable().apply { setColor(CINZA); cornerRadius = dp(6).toFloat() }
    }
    natureza = texto(24f, true).apply { gravity = Gravity.START }
    detalhes = texto(17f).apply { gravity = Gravity.START; setPadding(0, dp(6), 0, 0) }
    caixa.addView(natureza)
    caixa.addView(detalhes)
    // botões da localização da ocorrência (só aparecem se a central informou)
    linhaMapa = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; visibility = android.view.View.GONE }
    caixa.addView(linhaMapa, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })

    equipe = texto(16f).apply {
      gravity = Gravity.START
      setPadding(dp(14), dp(10), dp(14), dp(10))
      background = GradientDrawable().apply { setColor(Color.argb(170, 0, 0, 0)); cornerRadius = dp(6).toFloat() }
      text = "Consultando a guarnição…"
    }
    val rolagem = ScrollView(this).apply { addView(equipe) }

    botao = Button(this).apply {
      text = "A POSTOS"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(Color.WHITE)
      letterSpacing = 0.15f
      background = GradientDrawable().apply { setColor(VERDE); cornerRadius = dp(10).toFloat(); setStroke(dp(4), Color.WHITE) }
      setPadding(0, dp(24), 0, dp(24))
      setOnClickListener {
        if (aPostosDado) { finish(); return@setOnClickListener }
        val tinhaMapa = AlarmeService.atual?.let { it.mapa.isNotBlank() || it.waze.isNotBlank() } == true
        startService(Intent(this@AlarmeActivity, AlarmeService::class.java).setAction(AlarmeService.ACAO_APOSTOS))
        if (!tinhaMapa) { finish(); return@setOnClickListener }
        // com localização: fica na tela (sem piscar) para o militar abrir o Maps/Waze
        aPostosDado = true
        h.removeCallbacksAndMessages(null)
        raiz.setBackgroundColor(VERDE)
        titulo.setTextColor(Color.WHITE); guarnicao.setTextColor(Color.WHITE)
        titulo.text = "A POSTOS REGISTRADO"
        text = "FECHAR"
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
        background = GradientDrawable().apply { setColor(CINZA); cornerRadius = dp(10).toFloat(); setStroke(dp(3), Color.WHITE) }
      }
    }

    val esp = { a: Int -> LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(a) } }
    raiz.addView(titulo, esp(0))
    raiz.addView(guarnicao, esp(4))
    raiz.addView(caixa, esp(18))
    raiz.addView(rolagem, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f).apply { topMargin = dp(14) })
    raiz.addView(botao, esp(14))
    setContentView(raiz)
  }

  override fun onResume() {
    super.onResume()
    preencher()
    if (!aPostosDado) h.post(pisca)
  }

  override fun onPause() {
    super.onPause()
    h.removeCallbacksAndMessages(null)
  }

  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    // não fecha o alarme: só manda para trás; o som continua até "A POSTOS"
    moveTaskToBack(true)
  }

  private fun preencher() {
    if (aPostosDado) return
    val d = AlarmeService.atual ?: run { finish(); return }
    titulo.text = if (d.teste) "TESTE DE ALARME" else "ACIONAMENTO"
    guarnicao.text = if (d.viatura.isNotBlank()) "${d.guarnicao} · ${d.viatura}" else d.guarnicao
    natureza.text = d.natureza
    detalhes.text = listOf(d.endereco, if (d.mensagem.isNotBlank()) "🔊 ${d.mensagem}" else "", if (d.audioVoz.isNotBlank()) "🎙️ Mensagem de voz da central" else "", d.obs).filter { it.isNotBlank() }.joinToString("\n")
    if (d.teste) equipe.text = "Teste: confira som, voz, vibração, lanterna e esta tela."
    montarMapa(d)
  }

  private var dadosMapa: DadosAlarme? = null

  private fun montarMapa(d: DadosAlarme) {
    if (dadosMapa === d) return
    dadosMapa = d
    linhaMapa.removeAllViews()
    val itens = listOf("🗺️ GOOGLE MAPS" to d.mapa, "🚗 WAZE" to d.waze).filter { it.second.isNotBlank() }
    linhaMapa.visibility = if (itens.isEmpty()) android.view.View.GONE else android.view.View.VISIBLE
    itens.forEachIndexed { i, (rotulo, url) ->
      val b = Button(this).apply {
        text = rotulo
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(Color.WHITE)
        background = GradientDrawable().apply { setColor(if (url == d.waze) Color.parseColor("#0F8CC4") else Color.parseColor("#1E4FA0")); cornerRadius = dp(6).toFloat() }
        setOnClickListener { abrirLink(url) }
      }
      linhaMapa.addView(b, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { if (i > 0) leftMargin = dp(8) })
    }
  }

  /** Abre o Maps/Waze. Com o celular bloqueado, pede o desbloqueio antes. */
  private fun abrirLink(url: String) {
    val abrir = {
      try {
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (e: Exception) {
        android.widget.Toast.makeText(this, "Nenhum app de mapa encontrado", android.widget.Toast.LENGTH_LONG).show()
      }
    }
    val km = getSystemService(KEYGUARD_SERVICE) as KeyguardManager
    if (Build.VERSION.SDK_INT >= 26 && km.isKeyguardLocked) {
      km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
        override fun onDismissSucceeded() { abrir() }
      })
    } else abrir()
  }

  private val pisca = object : Runnable {
    override fun run() {
      val d = AlarmeService.atual
      if (d == null) { finish(); return } // "a postos" dado por outro caminho
      claro = !claro
      raiz.setBackgroundColor(if (claro) Color.WHITE else VERMELHO)
      val cor = if (claro) VERMELHO else Color.WHITE
      titulo.setTextColor(cor)
      guarnicao.setTextColor(cor)
      val agora = System.currentTimeMillis()
      if (!d.teste && agora - ultimaConsulta > 3000) {
        ultimaConsulta = agora
        consultarEquipe(d.acionamentoId)
      }
      h.postDelayed(this, 350)
    }
  }

  /** Busca no servidor quem já deu "a postos" (atualiza a cada 3 s). */
  private fun consultarEquipe(id: String) {
    val ctx = applicationContext
    Thread {
      val estado = Servidor.estado(ctx) ?: return@Thread
      val ativos = estado.optJSONArray("ativos") ?: return@Thread
      for (i in 0 until ativos.length()) {
        val a = ativos.getJSONObject(i)
        if (a.optString("id") != id) continue
        val ap = a.optJSONObject("aPostos")
        val n = ap?.optInt("n") ?: 0
        val total = ap?.optInt("total") ?: 0
        val membros = a.optJSONArray("membrosDetalhe")
        val linhas = StringBuilder(if (n == total && total > 0) "✅ TODOS A POSTOS $n/$total\n" else "A POSTOS $n/$total\n")
        if (membros != null) for (j in 0 until membros.length()) {
          val m = membros.getJSONObject(j)
          linhas.append(if (m.optBoolean("ciente")) "✅ " else "⏳ ")
            .append("${m.optString("posto")} ${m.optString("nome")}".trim()).append('\n')
        }
        runOnUiThread { equipe.text = linhas.toString().trim() }
      }
    }.start()
  }
}
