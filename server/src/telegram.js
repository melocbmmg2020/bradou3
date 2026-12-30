'use strict';
/**
 * Acionamento pelo Telegram (para quem usa iPhone, sem conta paga da Apple).
 *
 * - O administrador cria um robô no @BotFather e cola a chave na central.
 * - O militar abre o robô e se identifica: pelo link que a central gera
 *   (/start <código>) ou mandando "número senha" (a mensagem com a senha é
 *   apagada em seguida).
 * - No acionamento, o robô manda a mensagem com o botão ✅ A POSTOS; a central
 *   reenvia (como no app) até ele tocar no botão, que vale como A POSTOS.
 *
 * Usa "long polling" (getUpdates): o PC do COBOM só faz conexões de saída
 * para api.telegram.org; não precisa de endereço público nem de webhook.
 */
const crypto = require('crypto');
const auth = require('./auth');

const TENTATIVAS_MAX = 5;
const BLOQUEIO_MS = 15 * 60000;
const CODIGO_VALIDADE_MS = 7 * 24 * 3600000;

/** Botões que abrem a localização da ocorrência no Google Maps e no Waze. */
function botoesMapa(local) {
  const b = [];
  if (local?.maps) b.push({ text: '🗺️ Google Maps', url: local.maps });
  if (local?.waze) b.push({ text: '🚗 Waze', url: local.waze });
  return b.length ? [b] : [];
}
const tecladoAlarme = (ac, oc) => [[{ text: '✅ A POSTOS', callback_data: `ap:${ac.id}` }], ...botoesMapa(oc.local)];

class Telegram {
  constructor(store, servico, opcoes = {}) {
    this.store = store;
    this.servico = servico;
    this.log = opcoes.log || console;
    this.chamarHttp = opcoes.chamarHttp || chamarHttp;
    this.enviarArquivoHttp = opcoes.enviarArquivoHttp || enviarArquivoHttp;
    this.offset = 0;
    this.rodando = false;
    this.geracao = 0;
    this.falhas = new Map(); // chatId -> { n, ate }
    this.aguardandoSenha = new Map(); // chatId -> { matricula, ate }
    this.mensagens = new Map(); // "ocorrenciaId:militarId" -> [{ chat_id, message_id }]
    servico.telegram = this;
    servico.on('aPostos', ({ militarId, ocorrenciaId }) => this.marcarAPostos(militarId, ocorrenciaId).catch(() => {}));
  }

  get cfg() {
    return this.store.db.config.telegram || {};
  }

  ativo() {
    return !!this.cfg.token;
  }

  usuario() {
    return this.cfg.usuario || '';
  }

  async api(metodo, corpo, token = this.cfg.token) {
    if (!token) throw new Error('Telegram não configurado');
    const r = await this.chamarHttp(token, metodo, corpo || {});
    if (!r || !r.ok) {
      const e = new Error(r?.description || 'falha no Telegram');
      e.codigo = r?.error_code;
      throw e;
    }
    return r.result;
  }

  // ------------------------------------------------------------------ configuração
  async configurar(token) {
    token = String(token || '').trim();
    if (!token) {
      delete this.store.db.config.telegram;
      this.store.marcar();
      this.parar();
      return { ativo: false };
    }
    if (!/^\d+:[\w-]{20,}$/.test(token)) throw Object.assign(new Error('Chave inválida: copie a chave inteira que o @BotFather mandou (números:letras).'), { status: 400 });
    let eu;
    try {
      eu = await this.api('getMe', {}, token);
    } catch (e) {
      throw Object.assign(new Error(`O Telegram recusou a chave (${e.message}). Confira se copiou certo.`), { status: 400 });
    }
    this.store.db.config.telegram = { token, usuario: eu.username };
    this.store.marcar();
    await this.api('setMyCommands', { commands: [{ command: 'start', description: 'Ligar este Telegram ao Bradou' }, { command: 'sair', description: 'Parar de receber acionamentos aqui' }] }).catch(() => {});
    this.iniciar();
    return { ativo: true, usuario: eu.username };
  }

  /** Link que liga o Telegram de UM militar (gerado pela central). */
  gerarLink(militar) {
    if (!this.ativo()) throw Object.assign(new Error('O robô do Telegram ainda não foi configurado (ACESSOS → Ajustes).'), { status: 400 });
    const codigo = crypto.randomBytes(9).toString('base64url');
    militar.telegramCodigo = { codigo, ate: Date.now() + CODIGO_VALIDADE_MS };
    this.store.marcar();
    return { link: `https://t.me/${this.usuario()}?start=${codigo}`, usuario: this.usuario() };
  }

  desligar(militar) {
    delete militar.telegramChatId;
    delete militar.telegramCodigo;
    this.store.marcar();
    this.servico.emit('mudou', { tipo: 'militar', id: militar.id });
  }

  // ------------------------------------------------------------------ recebimento
  iniciar() {
    if (!this.ativo()) return;
    const geracao = ++this.geracao;
    if (this.rodando) return;
    this.rodando = true;
    (async () => {
      let espera = 0;
      while (this.ativo() && this.rodando) {
        try {
          const atualizacoes = await this.api('getUpdates', { offset: this.offset, timeout: 50, allowed_updates: ['message', 'callback_query'] });
          espera = 0;
          for (const u of atualizacoes) {
            this.offset = u.update_id + 1;
            await this.tratar(u).catch((e) => this.log.warn?.('[telegram]', e.message));
          }
        } catch (e) {
          if (e.codigo === 401) {
            this.log.warn?.('[telegram] chave recusada; robô parado');
            break;
          }
          espera = Math.min(60000, espera ? espera * 2 : 3000);
          this.log.warn?.(`[telegram] ${e.message}; nova tentativa em ${espera / 1000}s`);
          await new Promise((ok) => setTimeout(ok, espera));
        }
      }
      if (geracao === this.geracao) this.rodando = false;
    })();
  }

  parar() {
    this.rodando = false;
    this.geracao++;
  }

  async tratar(u) {
    if (u.callback_query) return this.tratarBotao(u.callback_query);
    const msg = u.message;
    if (!msg || !msg.chat || msg.chat.type !== 'private' || !msg.text) return;
    const chat = msg.chat.id;
    const texto = msg.text.trim();
    const responder = (t) => this.api('sendMessage', { chat_id: chat, text: t });

    if (/^\/sair\b/i.test(texto)) {
      const m = this.militarDoChat(chat);
      if (m) this.desligar(m);
      return responder('Pronto: este Telegram não recebe mais acionamentos do Bradou.');
    }

    const codigo = texto.match(/^\/start\s+([\w-]{6,})/)?.[1];
    if (codigo) {
      const agora = Date.now();
      const m = this.store.db.militares.find((x) => x.telegramCodigo && x.telegramCodigo.codigo === codigo && x.telegramCodigo.ate > agora);
      if (!m) return responder('Link vencido ou inválido. Peça um novo na central ou mande seu número de bombeiro e os 4 primeiros números do CPF, separados por espaço. Ex.: 1234567 1234');
      return this.ligar(m, chat, responder);
    }

    // Login: número BM + 4 primeiros números do CPF, juntos ("1234567 1234")
    // ou em duas mensagens. A mensagem com a senha é apagada logo em seguida.
    const limpo = texto.replace(/[.\-]/g, '');
    let par = limpo.match(/^(\d{3,10})\s+(\d{4})$/);
    const pendente = this.aguardandoSenha.get(chat);
    if (!par && /^\d{4}$/.test(limpo) && pendente && pendente.ate > Date.now()) par = [null, pendente.matricula, limpo];
    if (par) {
      this.aguardandoSenha.delete(chat);
      this.api('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {});
      return this.entrar(par[1], par[2], chat, responder);
    }
    if (/^\d{5,10}$/.test(limpo)) {
      this.aguardandoSenha.set(chat, { matricula: limpo, ate: Date.now() + 5 * 60000 });
      return responder('Agora mande a senha: os 4 primeiros números do seu CPF.');
    }

    const m = this.militarDoChat(chat);
    if (m) return responder(`Você está ligado ao Bradou como ${nome(m)}. Quando sua viatura for acionada, a mensagem chega aqui com o botão ✅ A POSTOS. Mande /sair para desligar.`);
    return responder('Bradou — acionamento de guarnição.\n\nPara entrar, mande seu NÚMERO BM.\nDepois o robô pede a senha (4 primeiros números do CPF).\n\n(A mensagem com a senha é apagada na hora.)');
  }

  /** Mesma conferência e mesmo bloqueio do login do app/central (5 erros = 15 min). */
  entrar(matricula, senha, chat, responder) {
    const agora = Date.now();
    const f = this.falhas.get(chat);
    if (f && f.ate > agora) return responder(`Muitas tentativas erradas. Tente de novo em ${Math.ceil((f.ate - agora) / 60000)} min.`);
    const m = this.store.militarPorMatricula(matricula);
    const registrar = (motivo) => this.servico.registrarAcesso({ matricula, militarId: m?.id || null, ok: false, motivo, ip: `telegram:${chat}`, app: 'telegram' });
    if (m && m.bloqueio && m.bloqueio.ate > agora) {
      registrar('conta bloqueada');
      return responder(`Acesso bloqueado por excesso de tentativas. Tente de novo em ${Math.ceil((m.bloqueio.ate - agora) / 60000)} min ou peça ao CBU.`);
    }
    if (!m || m.ativo === false || !auth.conferirSenha(senha, m.senhaHash)) {
      const g = f || { n: 0, ate: 0 };
      g.n += 1;
      if (g.n >= TENTATIVAS_MAX * 2) Object.assign(g, { n: 0, ate: agora + BLOQUEIO_MS });
      this.falhas.set(chat, g);
      if (m) {
        const b = (m.bloqueio = m.bloqueio && m.bloqueio.ate > agora ? m.bloqueio : { falhas: m.bloqueio?.falhas || 0, ate: 0 });
        b.falhas += 1;
        if (b.falhas >= TENTATIVAS_MAX) Object.assign(b, { falhas: 0, ate: agora + BLOQUEIO_MS });
        this.store.marcar();
      }
      registrar(!m ? 'número não cadastrado' : m.ativo === false ? 'militar inativo' : 'senha errada');
      return responder('Número de bombeiro ou senha inválida. Mande o número BM e depois os 4 primeiros números do CPF (ou os dois juntos: 1234567 1234).');
    }
    delete m.bloqueio;
    this.falhas.delete(chat);
    return this.ligar(m, chat, responder);
  }

  async ligar(m, chat, responder) {
    for (const x of this.store.db.militares) if (x.telegramChatId === chat && x.id !== m.id) delete x.telegramChatId;
    m.telegramChatId = chat;
    m.telegramDesde = Date.now();
    delete m.telegramCodigo;
    this.store.marcar();
    this.servico.registrarAcesso({ matricula: m.matricula, militarId: m.id, ok: true, motivo: 'Telegram ligado', ip: `telegram:${chat}`, app: 'telegram' });
    this.servico.emit('mudou', { tipo: 'militar', id: m.id });
    return responder(
      `✅ Pronto, ${nome(m)}! Este Telegram vai receber os acionamentos do Bradou.\n\n` +
        'IMPORTANTE para tocar com o iPhone bloqueado:\n' +
        '1. Não silencie esta conversa.\n' +
        '2. Toque no nome do robô (no alto) → Notificações → Som → escolha um som de alarme alto.\n' +
        '3. Ajustes do iPhone → Foco → Não Perturbe (e Dormir) → Apps → adicione o Telegram.\n' +
        '4. Deixe a chave lateral do iPhone FORA do silencioso.',
    );
  }

  militarDoChat(chat) {
    return this.store.db.militares.find((x) => x.telegramChatId === chat) || null;
  }

  async tratarBotao(q) {
    const chat = q.message?.chat?.id;
    const acId = String(q.data || '').match(/^ap:(.+)$/)?.[1];
    const m = chat != null ? this.militarDoChat(chat) : null;
    if (q.data === 'teste') return this.api('answerCallbackQuery', { callback_query_id: q.id, text: '✅ Funcionando!' });
    if (!acId || !m) return this.api('answerCallbackQuery', { callback_query_id: q.id, text: 'Este Telegram não está ligado ao Bradou.', show_alert: true });
    try {
      this.servico.darCiencia(m, acId, 'telegram');
      await this.api('answerCallbackQuery', { callback_query_id: q.id, text: '✅ A POSTOS registrado na central' });
    } catch (e) {
      await this.api('answerCallbackQuery', { callback_query_id: q.id, text: e.message, show_alert: true });
    }
  }

  // ------------------------------------------------------------------ envio
  /** Manda (ou reenvia) o alarme. Chamado pelo serviço a cada realarme. */
  async alarme(m, ac, oc, tentativa) {
    if (!this.ativo() || !m.telegramChatId) return;
    const linhas = [
      `🚨 ACIONAMENTO — ${ac.guarnicaoNome}${tentativa > 1 ? `  (${tentativa}º aviso)` : ''}`,
      '',
      `🔥 ${oc.natureza}`,
      oc.mensagem ? `📍 ${oc.mensagem}` : null,
      oc.local && !/^https?:/i.test(oc.local.texto) && oc.local.texto !== oc.mensagem ? `🗺️ ${oc.local.texto}` : null,
      '',
      'Toque em ✅ A POSTOS quando estiver indo para a viatura.',
    ].filter((x) => x !== null);
    const reg = { em: Date.now(), tipo: 'ACIONAMENTO' };
    try {
      const r = await this.api('sendMessage', {
        chat_id: m.telegramChatId,
        text: linhas.join('\n'),
        reply_markup: { inline_keyboard: tecladoAlarme(ac, oc) },
      });
      const chave = `${oc.id}:${m.id}`;
      const lista = this.mensagens.get(chave) || [];
      lista.push({ chat_id: r.chat.id, message_id: r.message_id, local: oc.local || null });
      // mensagem de voz gravada na central: vai como arquivo, só no 1º aviso
      if (oc.voz && tentativa <= 1) {
        const wav = this.servico.gravacoes?.obter(oc.id);
        if (wav) {
          await this.enviarArquivoHttp(this.cfg.token, 'sendDocument', { chat_id: m.telegramChatId, caption: `🎙️ Mensagem de voz da central — ${ac.guarnicaoNome}` }, 'document', wav, 'mensagem-de-voz.wav', 'audio/wav').catch((e) => this.log.warn?.('[telegram] voz:', e.message));
        }
      }
      this.mensagens.set(chave, lista);
      Object.assign(reg, { ok: true });
    } catch (e) {
      Object.assign(reg, { ok: false, erro: e.codigo === 403 ? 'o militar bloqueou ou apagou o robô no Telegram: ele precisa ligar de novo' : e.message });
      if (e.codigo === 403) delete m.telegramChatId;
      this.log.warn?.('[telegram] envio:', reg.erro);
    }
    m.ultimoTelegram = reg;
    this.store.marcar();
    return reg;
  }

  /** Depois do A POSTOS (pelo botão ou pelo app): tira os botões das mensagens antigas. */
  async marcarAPostos(militarId, ocorrenciaId) {
    const chave = `${ocorrenciaId}:${militarId}`;
    const lista = this.mensagens.get(chave);
    if (!lista || !this.ativo()) return;
    this.mensagens.delete(chave);
    for (const { local, ...x } of lista) {
      x.local = local;
      await this.api('editMessageReplyMarkup', { chat_id: x.chat_id, message_id: x.message_id, reply_markup: { inline_keyboard: [[{ text: '✅ A POSTOS registrado', callback_data: 'feito' }], ...botoesMapa(x.local)] } }).catch(() => {});
    }
  }

  async testar(m) {
    if (!this.ativo()) throw Object.assign(new Error('O robô do Telegram não está configurado.'), { status: 400 });
    if (!m.telegramChatId) throw Object.assign(new Error(`${nome(m)} ainda não ligou o Telegram.`), { status: 400 });
    try {
      await this.api('sendMessage', {
        chat_id: m.telegramChatId,
        text: '🔔 Teste do Bradou: se chegou com o iPhone bloqueado e tocou o som, está tudo certo.',
        reply_markup: { inline_keyboard: [[{ text: '✅ Recebi', callback_data: 'teste' }]] },
      });
      return { ok: true };
    } catch (e) {
      if (e.codigo === 403) this.desligar(m);
      return { ok: false, erro: e.codigo === 403 ? 'o militar bloqueou ou apagou o robô: ele precisa ligar de novo' : e.message };
    }
  }
}

function nome(m) {
  return `${m.posto || ''} ${m.nomeGuerra || m.nome}`.trim();
}

async function chamarHttp(token, metodo, corpo) {
  const ctrl = new AbortController();
  const limite = setTimeout(() => ctrl.abort(), (corpo.timeout || 0) * 1000 + 15000);
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: ctrl.signal,
    });
    return await r.json();
  } finally {
    clearTimeout(limite);
  }
}

module.exports = { Telegram };

/** Envia um arquivo (multipart) — usado para a mensagem de voz gravada. */
async function enviarArquivoHttp(token, metodo, campos, nomeCampo, buf, nomeArquivo, tipo) {
  const form = new FormData();
  for (const [k, v] of Object.entries(campos)) form.append(k, String(v));
  form.append(nomeCampo, new Blob([buf], { type: tipo }), nomeArquivo);
  const r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'falha no Telegram');
  return j.result;
}
