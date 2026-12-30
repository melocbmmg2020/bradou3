'use strict';
/**
 * Regras do Bradou (app de chamado, sem rastreamento):
 *  - viaturas com os militares da guarnição do dia;
 *  - chamado: natureza (falada no alarme) para uma ou várias viaturas;
 *  - o alarme toca até cada militar tocar em A POSTOS;
 *  - todos veem quem já está a postos.
 */
const { EventEmitter } = require('node:events');
const push = require('./push');
const { hashSenha } = require('./auth');

const STATUS = Object.freeze({ ACIONADA: 'ACIONADA', A_POSTOS: 'A_POSTOS', ENCERRADA: 'ENCERRADA' });
const ROTULOS = Object.freeze({ ACIONADA: 'Acionada', A_POSTOS: 'Todos a postos', ENCERRADA: 'Encerrada' });

const { montarLocal } = require('./local');
const { Gravacoes } = require('./gravacao');

const CONFIG_PADRAO = Object.freeze({
  realarmeSeg: 40, // reenvia o alarme a quem não deu A POSTOS
  realarmeMax: 8,
  encerrarAposMin: 120, // chamado sai de "em andamento" sozinho depois disso
  semConexaoSeg: 90, // iPhone sem push (xtool/Sideloadly) calado há mais que isso
});

/*
 * Acessos (do menor para o maior):
 *  militar    só recebe o acionamento
 *  sentinela  aciona as viaturas da PRÓPRIA unidade (lotação)
 *  cbu        aciona e monta as guarnições das viaturas da própria unidade
 *  cobom      aciona QUALQUER unidade e viatura; expande o sistema: cria
 *             unidades e viaturas e monta as guarnições (não transfere
 *             militares nem promove)
 *  admin      administrador geral: tudo, inclusive promover/rebaixar e
 *             transferir militares e viaturas entre unidades
 */
const PAPEIS = ['militar', 'sentinela', 'cbu', 'cobom', 'admin'];
const NIVEL = { militar: 1, sentinela: 2, cbu: 2, cobom: 2, despachante: 2, admin: 3 };
const ROTULO_PAPEL = { militar: 'Militar', sentinela: 'Sentinela', cbu: 'CBU / Sub-CBU', despachante: 'CBU / Sub-CBU', cobom: 'COBOM', admin: 'Administrador geral' };

/** O que este usuário pode fazer (usado pelo servidor e enviado à central para esconder botões). */
function permissoes(eu) {
  const papel = normalizarPapel(eu?.papel);
  const unidadeId = eu?.unidadeId || null;
  return {
    papel,
    unidadeId,
    acionaTudo: papel === 'admin' || papel === 'cobom',
    acionaUnidade: (papel === 'sentinela' || papel === 'cbu') && !!unidadeId,
    editaGuarnicaoUnidade: papel === 'cbu' && !!unidadeId,
    editaTudo: papel === 'admin',
    // criar/renomear unidades, cadastrar viaturas e montar guarnições de qualquer unidade
    cadastraEstrutura: papel === 'admin' || papel === 'cobom',
    semLotacao: (papel === 'sentinela' || papel === 'cbu') && !unidadeId,
  };
}

function podeAcionarViatura(eu, v) {
  const p = permissoes(eu);
  return p.acionaTudo || (p.acionaUnidade && v.unidadeId === p.unidadeId);
}

function podeEditarGuarnicao(eu, v) {
  const p = permissoes(eu);
  return p.cadastraEstrutura || (p.editaGuarnicaoUnidade && v.unidadeId === p.unidadeId);
}

/** Próximo instante (hora cheia) em que o relógio local marca `hora`, depois de `desde`. */
function proximaHora(hora, desde) {
  const fmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', hourCycle: 'h23', timeZone: process.env.TZ || 'America/Sao_Paulo' });
  let t = Math.floor(desde / 3600000) * 3600000 + 3600000;
  for (let i = 0; i < 49; i++, t += 3600000) if (Number(fmt.format(new Date(t))) === hora) return t;
  return desde + 12 * 3600000;
}

class Servico extends EventEmitter {
  constructor(store, opcoes = {}) {
    super();
    this.store = store;
    this.agora = opcoes.agora || (() => Date.now());
    this.enviarPush = opcoes.enviarPush || ((msgs) => this.enviarERegistrar(msgs));
    this.buscarRecibos = opcoes.buscarRecibos || ((ids) => push.buscarRecibos(ids));
    this.esperaRecibo = opcoes.esperaRecibo ?? 8000;
    this.urlAudio = opcoes.urlAudio || (() => null); // áudio falado (iPhone com conta paga)
    this.gravacoes = opcoes.gravacoes || new Gravacoes(store);
    this.contatos = new Map(); // militarId -> { ts, app, versao, expiraEm, avisadoSemConexao }
    this.setMaxListeners(0);
  }

  /**
   * Envia os pushes e guarda, em cada militar, o resultado da última entrega
   * (aceita pelo Expo → aceita pelo Google/Apple). Aparece na aba MILITARES.
   */
  async enviarERegistrar(msgs, enviar = (m) => push.enviar(m)) {
    const tickets = (await enviar(msgs)) || [];
    const porToken = new Map(this.store.db.militares.filter((m) => m.pushToken).map((m) => [m.pushToken, m]));
    const pendentes = new Map(); // id do recibo -> militar
    const resultado = [];
    msgs.forEach((msg, i) => {
      const m = porToken.get(msg.to);
      const t = tickets[i];
      const reg = { em: this.agora(), tipo: msg.data?.tipo || 'AVISO' };
      if (!t) Object.assign(reg, { ok: false, erro: 'o servidor não conseguiu falar com o serviço de push (internet do PC?)' });
      else if (t.status !== 'ok') Object.assign(reg, { ok: false, erro: push.explicarErro(t) });
      else Object.assign(reg, { ok: true, etapa: 'enviado ao Expo; aguardando confirmação do Google' });
      if (t?.status === 'ok' && t.id && m) pendentes.set(t.id, m);
      if (m) m.ultimoPush = reg;
      if (t?.details?.error === 'DeviceNotRegistered' && m) m.pushToken = null;
      resultado.push({ militarId: m?.id, ...reg });
    });
    if (resultado.some((r) => !r.ok)) console.warn('[push] falhas:', resultado.filter((r) => !r.ok).map((r) => r.erro).join(' | '));
    this.store.marcar();
    this.emit('mudou', { tipo: 'militar' });
    if (pendentes.size) {
      await new Promise((ok) => setTimeout(ok, this.esperaRecibo));
      const recibos = await this.buscarRecibos([...pendentes.keys()]);
      for (const [id, m] of pendentes) {
        const r = recibos[id];
        if (!r) continue; // ainda sem recibo: fica "enviado"
        const reg = m.ultimoPush || {};
        if (r.status === 'ok') Object.assign(reg, { ok: true, etapa: 'entregue ao Google/Apple' });
        else {
          Object.assign(reg, { ok: false, etapa: undefined, erro: push.explicarErro(r) });
          console.warn('[push] recibo com erro:', reg.erro);
          if (r.details?.error === 'DeviceNotRegistered') m.pushToken = null;
        }
        m.ultimoPush = reg;
        const linha = resultado.find((x) => x.militarId === m.id);
        if (linha) Object.assign(linha, reg);
      }
      this.store.marcar();
      this.emit('mudou', { tipo: 'militar' });
    }
    return resultado;
  }

  /** Botão "Testar push" da central: manda um aviso só para este militar e diz se chegou ao Google. */
  async testarPush(militarId) {
    const m = this.store.militar(militarId);
    if (!m) throw erro(404, 'Militar não encontrado');
    if (!m.pushToken) throw erro(400, `${nomeDe(m)} ainda não entrou no app neste celular (sem registro de push).`);
    const msg = push.montarAviso(m, '🔔 Teste do Bradou', 'Se você está vendo isto, o push chegou ao celular.', { tipo: 'TESTE' });
    const [r] = await this.enviarPush([msg]);
    return r || { ok: false, erro: 'sem resposta' };
  }

  config() {
    const { segredoAudio, telegram, ...cfg } = this.store.db.config || {};
    return { ...CONFIG_PADRAO, ...cfg, telegramUsuario: telegram?.usuario || '' };
  }

  // ------------------------------------------------------------------ chamado

  /**
   * Aciona uma ou mais viaturas. A guarnição de cada viatura é copiada no
   * momento do acionamento (mudanças depois não afetam o chamado).
   */
  acionar({ natureza, mensagem, local, localResolvido, audioVoz, viaturaIds, membrosPorViatura }, autor) {
    const s = this.store;
    natureza = String(natureza || '').trim();
    if (!natureza) throw erro(400, 'Informe a natureza da ocorrência');
    const ids = [...new Set(viaturaIds || [])];
    if (!ids.length) throw erro(400, 'Selecione ao menos uma viatura');
    const viaturas = ids.map((id) => s.viatura(id)).filter(Boolean);
    if (viaturas.length !== ids.length) throw erro(400, 'Viatura não encontrada');
    const proibidas = autor ? viaturas.filter((v) => !podeAcionarViatura(autor, v)) : [];
    if (proibidas.length) {
      const p = permissoes(autor);
      throw erro(403, p.semLotacao ? 'Sua lotação (unidade) ainda não foi definida. Peça ao administrador.' : `Você só aciona viaturas da sua unidade. Sem permissão: ${proibidas.map((v) => v.prefixo).join(', ')}`);
    }
    const vazias = viaturas.filter((v) => !(v.membros || []).length);
    if (vazias.length) throw erro(400, `Viatura sem militares: ${vazias.map((v) => v.prefixo).join(', ')}`);
    // acionar só alguns militares da viatura (ex.: tirar a hora na sentinela)
    const escolhidos = new Map();
    for (const v of viaturas) {
      const lista = membrosPorViatura?.[v.id];
      if (!Array.isArray(lista) || !lista.length) continue;
      const sub = [...new Set(lista)].filter((id) => v.membros.includes(id));
      if (!sub.length) throw erro(400, `Nenhum dos militares escolhidos está na ${v.prefixo}`);
      if (sub.length < new Set(v.membros).size) escolhidos.set(v.id, sub);
    }

    const agora = this.agora();
    const oc = {
      id: s.id(),
      numero: s.proximoNumeroOcorrencia(),
      natureza: natureza.slice(0, 200),
      mensagem: String(mensagem || '').trim().slice(0, 500),
      local: montarLocal(local, { cidade: this.store.db.config?.cidadePadrao, urlResolvida: localResolvido }),
      criadoEm: agora,
      criadoPor: autor ? autor.id : null,
      criadoPorNome: autor ? nomeDe(autor) : null,
    };
    // app antigo (sem os botões de mapa) ainda fala e mostra o endereço: se só a
    // localização foi preenchida, ela vira o complemento falado
    // mensagem de voz gravada na central (app antigo ignora e fica só com a voz sintética)
    if (audioVoz) oc.voz = this.gravacoes.salvar(oc.id, audioVoz);
    if (!oc.mensagem && oc.local && !oc.local.lat && !/^https?:/i.test(oc.local.texto)) oc.mensagem = oc.local.texto.slice(0, 500);
    s.db.ocorrencias.push(oc);

    const acionamentos = viaturas.map((v) => {
      const ac = {
        id: s.id(),
        ocorrenciaId: oc.id,
        viaturaId: v.id,
        guarnicaoNome: v.prefixo, // nome do campo mantido p/ compatibilidade com os apps
        viatura: v.descricao || '',
        membros: escolhidos.get(v.id) || [...new Set(v.membros)],
        parcial: escolhidos.has(v.id) || undefined,
        ciencias: {},
        status: STATUS.ACIONADA,
        tempos: { acionadaEm: agora },
        tentativas: {},
        ultimoAlarme: {},
        eventos: [{ ts: agora, tipo: 'ACIONADA', texto: `Acionada por ${oc.criadoPorNome || 'central'}` }],
      };
      s.db.acionamentos.push(ac);
      return ac;
    });
    s.marcar();
    for (const ac of acionamentos) this.dispararAlarmes(ac, oc);
    this.emit('mudou', { tipo: 'chamado', id: oc.id });
    return { ocorrencia: oc, acionamentos };
  }

  /** Acionamentos abertos da mesma ocorrência que incluem o militar (viaturas com a mesma guarnição). */
  acionamentosDoMilitarNaOcorrencia(ocorrenciaId, militarId) {
    return this.store.db.acionamentos.filter((a) => a.ocorrenciaId === ocorrenciaId && !a.encerradoEm && a.membros.includes(militarId));
  }

  /**
   * Push de alarme para quem ainda não deu A POSTOS. Se o militar está em
   * várias viaturas acionadas juntas (ex.: UR + ASL da mesma guarnição), ele
   * recebe UM alarme só, com os prefixos juntos ("UR 1045 + ASL 2276").
   */
  dispararAlarmes(ac, oc, forcar = false) {
    const cfg = this.config();
    const agora = this.agora();
    const audios = new Map();
    const msgs = [];
    for (const id of ac.membros) {
      if (ac.ciencias[id]) continue;
      const juntos = this.acionamentosDoMilitarNaOcorrencia(ac.ocorrenciaId, id);
      if (!forcar && juntos.length && juntos[0].id !== ac.id) continue; // o alarme dele sai pela 1ª viatura
      const m = this.store.militar(id);
      const n = (ac.tentativas[id] || 0) + 1;
      if (!forcar && n > cfg.realarmeMax) continue;
      for (const a of juntos.length ? juntos : [ac]) {
        a.tentativas[id] = n;
        a.ultimoAlarme[id] = agora;
      }
      if (!m || (!m.pushToken && !m.telegramChatId)) continue;
      const rotulo = (juntos.length ? juntos : [ac]).map((a) => a.guarnicaoNome).join(' + ');
      const acMsg = rotulo === ac.guarnicaoNome ? ac : { ...ac, guarnicaoNome: rotulo };
      if (!audios.has(rotulo)) {
        let audio = null;
        try {
          audio = this.urlAudio(acMsg, oc);
        } catch {}
        audios.set(rotulo, audio);
      }
      if (m.telegramChatId && this.telegram) this.telegram.alarme(m, acMsg, oc, n).catch(() => {});
      if (m.pushToken) msgs.push(push.montarAlarme(m, acMsg, oc, n, audios.get(rotulo)));
    }
    this.store.marcar();
    if (msgs.length) Promise.resolve(this.enviarPush(msgs)).catch(() => {});
    return msgs.length;
  }

  realarmar(acionamentoId) {
    const ac = this.store.acionamento(acionamentoId);
    if (!ac || ac.encerradoEm) throw erro(404, 'Acionamento não encontrado ou encerrado');
    ac.eventos.push({ ts: this.agora(), tipo: 'REALARME', texto: 'Alarme reenviado pela central' });
    const n = this.dispararAlarmes(ac, this.store.ocorrencia(ac.ocorrenciaId), true);
    this.emit('mudou', { tipo: 'acionamento', id: ac.id });
    return n;
  }

  /** A POSTOS: o militar acordou e está indo para a viatura (vale para todas as viaturas dele nesta ocorrência). */
  darCiencia(militar, acionamentoId, origem = 'app') {
    const s = this.store;
    const ac = s.acionamento(acionamentoId);
    if (!ac) throw erro(404, 'Acionamento não encontrado');
    if (!ac.membros.includes(militar.id)) throw erro(403, 'Você não está nesta viatura');
    if (ac.ciencias[militar.id]) return ac; // repetido (botão da notificação + app)
    const agora = this.agora();
    const juntos = this.acionamentosDoMilitarNaOcorrencia(ac.ocorrenciaId, militar.id);
    if (!juntos.includes(ac)) juntos.unshift(ac);
    for (const a of juntos) {
      if (a.ciencias[militar.id]) continue;
      a.ciencias[militar.id] = agora;
      a.origemCiencia = { ...(a.origemCiencia || {}), [militar.id]: origem };
      a.eventos.push({ ts: agora, tipo: 'A_POSTOS', militarId: militar.id, texto: `${nomeDe(militar)} a postos${origem === 'telegram' ? ' (Telegram)' : ''}` });
      const n = a.membros.filter((id) => a.ciencias[id]).length;
      if (n === a.membros.length && a.status === STATUS.ACIONADA) {
        a.status = STATUS.A_POSTOS;
        a.tempos.todosAPostosEm = agora;
        a.eventos.push({ ts: agora, tipo: 'TODOS_A_POSTOS', texto: `Todos a postos (${n}/${n})` });
        this.avisarTodosAPostos(a);
      }
    }
    s.marcar();
    this.emit('aPostos', { militarId: militar.id, ocorrenciaId: ac.ocorrenciaId });
    this.emit('mudou', { tipo: 'acionamento', id: ac.id });
    return ac;
  }

  avisarTodosAPostos(ac) {
    const oc = this.store.ocorrencia(ac.ocorrenciaId);
    const seg = Math.round((ac.tempos.todosAPostosEm - ac.tempos.acionadaEm) / 1000);
    const texto = `${oc.natureza} · em ${formatarDuracao(seg)}`;
    const alvos = new Set(ac.membros);
    if (oc.criadoPor) alvos.add(oc.criadoPor); // quem acionou também fica sabendo
    const total = ac.membros.length;
    const msgs = [...alvos]
      .map((id) => this.store.militar(id))
      .filter((m) => m && m.pushToken)
      .map((m) => push.montarAviso(m, `✅ ${ac.guarnicaoNome}: TODOS A POSTOS (${total}/${total})`, texto, { tipo: 'A_POSTOS', acionamentoId: ac.id }));
    if (msgs.length) Promise.resolve(this.enviarPush(msgs)).catch(() => {});
  }

  encerrar(acionamentoId, autor) {
    const ac = this.store.acionamento(acionamentoId);
    if (!ac) throw erro(404, 'Acionamento não encontrado');
    if (ac.encerradoEm) return ac;
    const agora = this.agora();
    ac.encerradoEm = agora;
    ac.encerradoPor = autor ? autor.id : null;
    ac.statusAntes = ac.status;
    ac.status = STATUS.ENCERRADA;
    ac.eventos.push({ ts: agora, tipo: 'ENCERRADA', texto: autor ? `Encerrada por ${nomeDe(autor)}` : 'Encerrada automaticamente' });
    this.store.marcar();
    this.emit('mudou', { tipo: 'acionamento', id: ac.id });
    return ac;
  }

  /** A cada 5 s: realarma quem não respondeu, encerra chamados antigos, confere conexões. */
  tick() {
    const cfg = this.config();
    const agora = this.agora();
    if (!this.ultimaLimpeza || agora - this.ultimaLimpeza > 864e5) {
      this.ultimaLimpeza = agora;
      this.gravacoes.limpar(30); // gravações de voz de chamados com mais de 30 dias
    }
    for (const ac of this.store.acionamentosAtivos()) {
      if (agora - ac.tempos.acionadaEm > cfg.encerrarAposMin * 60000) {
        this.encerrar(ac.id, null);
        continue;
      }
      const pendentes = ac.membros.filter((id) => !ac.ciencias[id] && agora - (ac.ultimoAlarme[id] || 0) >= cfg.realarmeSeg * 1000);
      if (pendentes.length) this.dispararAlarmes(ac, this.store.ocorrencia(ac.ocorrenciaId));
    }
    this.aplicarTrocasVencidas();
    this.verificarConexoes();
  }

  // ---------------------------------------------------------------- cadastro

  /** Lotação (unidade) de vários militares de uma vez — só o administrador geral. */
  transferirMilitares(ids, unidadeId, autor) {
    if (normalizarPapel(autor.papel) !== 'admin') throw erro(403, 'Só o administrador geral transfere militares');
    if (unidadeId && !this.unidade(unidadeId)) throw erro(400, 'Unidade não encontrada');
    let n = 0;
    for (const id of ids || []) {
      const m = this.store.militar(id);
      if (!m) continue;
      m.unidadeId = unidadeId || null;
      n++;
    }
    this.store.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
    return n;
  }

  /** Define a lotação de quem ainda não tem, pela unidade da viatura em que está hoje. */
  lotacaoPelasGuarnicoes(autor) {
    if (normalizarPapel(autor.papel) !== 'admin') throw erro(403, 'Só o administrador geral transfere militares');
    let n = 0;
    for (const v of this.store.db.viaturas) {
      if (!v.unidadeId || !this.unidade(v.unidadeId)) continue;
      for (const id of v.membros || []) {
        const m = this.store.militar(id);
        if (m && !m.unidadeId) {
          m.unidadeId = v.unidadeId;
          n++;
        }
      }
    }
    this.store.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
    return n;
  }

  salvarMilitar(dados, autor) {
    const s = this.store;
    const nivelAutor = NIVEL[autor.papel] || 1;
    const existente = dados.id ? s.militar(dados.id) : null;
    if (dados.id && !existente) throw erro(404, 'Militar não encontrado');
    const atual = existente ? normalizarPapel(existente.papel) : papelPadrao(dados.posto);
    let papel = PAPEIS.includes(dados.papel) ? dados.papel : atual;
    // promover / rebaixar (mudar o acesso) é só com o administrador
    if (papel !== atual && nivelAutor < 3) {
      if (dados.papelObrigatorio) throw erro(403, 'Só o administrador promove ou rebaixa (muda o acesso)');
      papel = atual;
    }
    if (papel === 'admin' && nivelAutor < 3 && existente?.papel !== 'admin') throw erro(403, 'Só o administrador cadastra administradores');
    if (existente && existente.papel === 'admin' && nivelAutor < 3) throw erro(403, 'Só o administrador altera administradores');

    const matricula = String(dados.matricula ?? existente?.matricula ?? '').trim();
    if (!matricula) throw erro(400, 'Informe o número de bombeiro');
    const outro = s.militarPorMatricula(matricula);
    if (outro && outro.id !== existente?.id) throw erro(400, `Número ${matricula} já cadastrado (${nomeDe(outro)})`);
    const nome = String(dados.nome ?? existente?.nome ?? '').trim();
    const nomeGuerra = String(dados.nomeGuerra ?? existente?.nomeGuerra ?? '').trim();
    if (!nome && !nomeGuerra) throw erro(400, 'Informe o nome ou o nome de guerra');

    const cpf4 = String(dados.cpf4 ?? '').replace(/\D/g, '');
    if (!existente && cpf4.length !== 4) throw erro(400, 'Informe os 4 primeiros dígitos do CPF (senha de acesso)');
    if (existente && dados.cpf4 && cpf4.length !== 4) throw erro(400, 'Os 4 primeiros dígitos do CPF devem ter 4 números');

    const m = existente || { id: s.id(), criadoEm: this.agora(), ativo: true };
    Object.assign(m, { matricula, nome, nomeGuerra, posto: String(dados.posto ?? existente?.posto ?? '').trim(), papel });
    if (dados.ativo != null) m.ativo = !!dados.ativo;
    if (dados.unidadeId !== undefined) {
      if (dados.unidadeId && !this.unidade(dados.unidadeId)) throw erro(400, 'Unidade não encontrada');
      if ((dados.unidadeId || null) !== (existente?.unidadeId || null) && nivelAutor < 3) throw erro(403, 'Só o administrador geral transfere militares de unidade');
      m.unidadeId = dados.unidadeId || null;
    }
    // A senha é o início do CPF: guarda-se só o hash, nunca os dígitos.
    if (cpf4.length === 4) {
      m.senhaHash = hashSenha(cpf4);
      delete m.bloqueio;
    }
    if (!existente) s.db.militares.push(m);
    s.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
    return m;
  }

  removerMilitar(id, autor) {
    const m = this.store.militar(id);
    if (!m) return;
    if (m.id === autor.id) throw erro(400, 'Você não pode excluir a si mesmo');
    if (m.papel === 'admin' && (NIVEL[autor.papel] || 1) < 3) throw erro(403, 'Só o administrador exclui administradores');
    for (const v of this.store.db.viaturas) v.membros = (v.membros || []).filter((x) => x !== id);
    for (const [t, sess] of Object.entries(this.store.db.sessoes)) if (sess.militarId === id) delete this.store.db.sessoes[t];
    this.store.remover('militares', id);
    this.emit('mudou', { tipo: 'cadastro' });
  }

  salvarViatura(dados, autor) {
    const s = this.store;
    const existente = dados.id ? s.viatura(dados.id) : null;
    if (dados.id && !existente) throw erro(404, 'Viatura não encontrada');
    const prefixo = String(dados.prefixo ?? existente?.prefixo ?? '').trim().toUpperCase();
    if (!prefixo) throw erro(400, 'Informe o prefixo da viatura (ex.: ABT-01)');
    const outra = s.db.viaturas.find((v) => v.prefixo.toUpperCase() === prefixo && v.id !== existente?.id);
    if (outra) throw erro(400, `Viatura ${prefixo} já cadastrada`);
    const v = existente || { id: s.id(), membros: [], descricao: '', criadoEm: this.agora() };
    v.prefixo = prefixo;
    if (dados.descricao != null) v.descricao = String(dados.descricao).trim().slice(0, 80);
    if (dados.unidadeId !== undefined) {
      if (dados.unidadeId && !this.unidade(dados.unidadeId)) throw erro(400, 'Unidade não encontrada');
      v.unidadeId = dados.unidadeId || null;
    }
    if (!existente) s.db.viaturas.push(v);
    if (Array.isArray(dados.membros)) this.definirMembros(v, dados.membros, autor, false);
    s.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
    return v;
  }

  /**
   * Define a guarnição da viatura. Um militar pode estar em mais de uma
   * viatura (guarnição que tripula UR + ASL, por exemplo); com exclusivo=true
   * ele sai das outras.
   */
  definirMembros(viatura, ids, autor, emitir = true, exclusivo = false) {
    const validos = [...new Set(ids)].filter((id) => this.store.militar(id));
    if (exclusivo) {
      for (const outra of this.store.db.viaturas) {
        if (outra.id !== viatura.id) outra.membros = (outra.membros || []).filter((id) => !validos.includes(id));
      }
    }
    viatura.membros = validos;
    viatura.atualizadoEm = this.agora();
    viatura.atualizadoPor = autor ? nomeDe(autor) : null;
    this.store.marcar();
    if (emitir) this.emit('mudou', { tipo: 'cadastro' });
    return viatura;
  }

  // ------------------------------------------------------- unidades e frações
  unidades() {
    return (this.store.db.unidades || []).slice().sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
  }

  unidade(id) {
    return (this.store.db.unidades || []).find((u) => u.id === id) || null;
  }

  salvarUnidade(dados) {
    const s = this.store;
    if (!Array.isArray(s.db.unidades)) s.db.unidades = [];
    const nome = String(dados.nome || '').trim().slice(0, 60);
    if (!nome) throw erro(400, 'Informe o nome da unidade ou fração (ex.: Pelotão Oeste)');
    const existente = dados.id ? this.unidade(dados.id) : null;
    if (dados.id && !existente) throw erro(404, 'Unidade não encontrada');
    if (s.db.unidades.some((u) => u.nome.toLowerCase() === nome.toLowerCase() && u.id !== existente?.id)) throw erro(400, `${nome} já existe`);
    const u = existente || { id: s.id(), ordem: Math.max(-1, ...s.db.unidades.map((x) => x.ordem ?? 0)) + 1 };
    u.nome = nome;
    if (!existente) s.db.unidades.push(u);
    s.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
    return u;
  }

  /** Move a unidade uma posição para cima (-1) ou para baixo (+1) na lista. */
  moverUnidade(id, direcao) {
    const lista = this.unidades();
    const i = lista.findIndex((u) => u.id === id);
    const j = i + (direcao < 0 ? -1 : 1);
    if (i < 0) throw erro(404, 'Unidade não encontrada');
    if (j < 0 || j >= lista.length) return lista;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    lista.forEach((u, k) => (u.ordem = k));
    this.store.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
    return lista;
  }

  removerUnidade(id) {
    const s = this.store;
    if (!this.unidade(id)) throw erro(404, 'Unidade não encontrada');
    s.db.unidades = s.db.unidades.filter((u) => u.id !== id);
    for (const v of s.db.viaturas) if (v.unidadeId === id) v.unidadeId = null; // as viaturas ficam "sem unidade"
    s.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
  }

  removerViatura(id) {
    this.store.remover('viaturas', id);
    this.emit('mudou', { tipo: 'cadastro' });
  }

  /**
   * Aplica o planejamento conferido: [{ viaturaId, membros: [ids] }].
   * `proximos` (opcional): períodos seguintes do mesmo planejamento
   * ([{ inicio: hora, rotulo, atribuicoes }]), trocados sozinhos na hora certa
   * (ex.: às 20h entra a escala "das 20h às 08h").
   */
  aplicarPlanejamento({ atribuicoes, limparOutras, rotulo, proximos }, autor) {
    if (!Array.isArray(atribuicoes) || !atribuicoes.length) throw erro(400, 'Nada para aplicar');
    // CBU: só as viaturas da própria unidade (as outras são ignoradas)
    const p = permissoes(autor);
    if (!p.cadastraEstrutura && !p.editaGuarnicaoUnidade) throw erro(403, 'Sem permissão para montar guarnições');
    const escopo = p.cadastraEstrutura ? null : p.unidadeId;
    const dentro = (lista) => (lista || []).filter((a) => {
      const v = this.store.viatura(a.viaturaId);
      return v && (!escopo || v.unidadeId === escopo);
    });
    const ignoradas = atribuicoes.filter((a) => !dentro([a]).length).map((a) => this.store.viatura(a.viaturaId)?.prefixo).filter(Boolean);
    atribuicoes = dentro(atribuicoes);
    if (!atribuicoes.length) throw erro(403, 'Nenhuma viatura deste planejamento é da sua unidade.');
    this.ultimasIgnoradas = ignoradas;
    const n = this.atribuir(atribuicoes, limparOutras, autor, escopo);
    const db = this.store.db;
    db.ultimoPlanejamento = { em: this.agora(), por: nomeDe(autor), viaturas: n, rotulo: rotulo ? String(rotulo).slice(0, 90) : null };
    db.trocasPlanejamento = [];
    let depois = this.agora();
    for (const p of Array.isArray(proximos) ? proximos : []) {
      const hora = Number(p.inicio);
      if (!Number.isInteger(hora) || hora < 0 || hora > 23 || !Array.isArray(p.atribuicoes)) continue;
      const em = proximaHora(hora, depois);
      depois = em;
      db.trocasPlanejamento.push({ em, rotulo: String(p.rotulo || `a partir das ${hora}h`).slice(0, 90), atribuicoes: dentro(p.atribuicoes), limparOutras: !!limparOutras, escopo, por: nomeDe(autor) });
    }
    this.store.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
    return n;
  }

  atribuir(atribuicoes, limparOutras, autor, escopo = null) {
    if (limparOutras) for (const v of this.store.db.viaturas) if (!escopo || v.unidadeId === escopo) v.membros = [];
    let n = 0;
    for (const a of atribuicoes) {
      const v = this.store.viatura(a.viaturaId);
      if (!v) continue;
      this.definirMembros(v, a.membros || [], autor, false);
      n++;
    }
    return n;
  }

  /** Troca agendada de período (chamado pelo tick). */
  aplicarTrocasVencidas() {
    const db = this.store.db;
    const lista = db.trocasPlanejamento || [];
    let mudou = false;
    while (lista.length && lista[0].em <= this.agora()) {
      const t = lista.shift();
      const n = this.atribuir(t.atribuicoes, t.limparOutras, null, t.escopo || null);
      db.ultimoPlanejamento = { em: this.agora(), por: `${t.por} (troca automática)`, viaturas: n, rotulo: t.rotulo };
      mudou = true;
    }
    if (mudou) {
      this.store.marcar();
      this.emit('mudou', { tipo: 'cadastro' });
    }
  }

  cancelarTrocas() {
    this.store.db.trocasPlanejamento = [];
    this.store.marcar();
    this.emit('mudou', { tipo: 'cadastro' });
  }

  // ----------------------------------------------------------- conexão iPhone

  registrarContato(militar, cabecalho) {
    const q = new URLSearchParams(String(cabecalho || ''));
    const anterior = this.contatos.get(militar.id);
    const exp = Date.parse(q.get('expira') || '');
    this.contatos.set(militar.id, {
      ts: this.agora(),
      app: q.get('app') || 'desconhecido',
      versao: q.get('v') || null,
      expiraEm: Number.isFinite(exp) ? exp : null,
      avisadoSemConexao: false,
    });
    if (anterior && anterior.avisadoSemConexao) this.emit('mudou', { tipo: 'conexao', militarId: militar.id });
  }

  escalado(militar) {
    return this.store.db.viaturas.some((v) => (v.membros || []).includes(militar.id));
  }

  /** iPhone instalado sem App Store não tem push: só recebe o alarme se estiver conectado. */
  conexaoDe(militar) {
    const c = this.contatos.get(militar.id);
    if (!c) return null;
    const semPush = c.app === 'ios-sideload';
    const semConexao = semPush && this.escalado(militar) && this.agora() - c.ts > this.config().semConexaoSeg * 1000;
    return { ts: c.ts, app: c.app, versao: c.versao, expiraEm: c.expiraEm, semPush, semConexao };
  }

  verificarConexoes() {
    let mudou = false;
    for (const m of this.store.db.militares) {
      const ant = this.contatos.get(m.id);
      if (!ant) continue;
      const flag = !!this.conexaoDe(m)?.semConexao;
      if (!!ant.avisadoSemConexao !== flag) {
        ant.avisadoSemConexao = flag;
        mudou = true;
      }
    }
    if (mudou) this.emit('mudou', { tipo: 'conexao' });
  }

  // ------------------------------------------------------------------ leitura

  detalharAcionamento(ac) {
    const s = this.store;
    const oc = s.ocorrencia(ac.ocorrenciaId);
    const n = ac.membros.filter((id) => ac.ciencias[id]).length;
    const membrosDetalhe = ac.membros.map((id) => {
      const m = s.militar(id);
      return {
        id,
        nome: m ? m.nomeGuerra || m.nome : '(excluído)',
        posto: m ? m.posto || '' : '',
        matricula: m ? m.matricula : '',
        ciente: !!ac.ciencias[id],
        cienteEm: ac.ciencias[id] || null,
        origem: (ac.origemCiencia || {})[id] || null,
        temPush: !!(m && m.pushToken),
        semConexao: !!(m && this.conexaoDe(m)?.semConexao),
        temTelegram: !!(m && m.telegramChatId),
        semApp: !!(m && !m.pushToken && !m.telegramChatId && !this.contatos.has(m.id)),
      };
    });
    const alertas = ac.encerradoEm
      ? []
      : membrosDetalhe
          .filter((m) => !m.ciente && (m.semConexao || m.semApp))
          .map((m) => ({
            tipo: m.semConexao ? 'SEM_CONEXAO' : 'SEM_APP',
            militarId: m.id,
            msg: m.semConexao ? `📵 ${m.posto} ${m.nome}: iPhone sem conexão — não recebe o alarme` : `📵 ${m.posto} ${m.nome}: app não instalado/logado — avise por telefone ou rádio`,
          }));
    return {
      id: ac.id,
      ocorrenciaId: ac.ocorrenciaId,
      viaturaId: ac.viaturaId,
      guarnicaoNome: ac.guarnicaoNome,
      viatura: ac.viatura,
      status: ac.status,
      rotulo: ROTULOS[ac.status],
      tempos: ac.tempos,
      encerradoEm: ac.encerradoEm || null,
      ocorrencia: oc ? { id: oc.id, numero: oc.numero, natureza: oc.natureza, mensagem: oc.mensagem, endereco: '', local: oc.local || null, voz: oc.voz || null, criadoPorNome: oc.criadoPorNome, criadoEm: oc.criadoEm } : null,
      aPostos: { n, total: ac.membros.length },
      membrosDetalhe,
      alertas,
      eventos: ac.eventos.slice(-30),
    };
  }

  estadoDoMilitar(militar) {
    const s = this.store;
    const ativos = s
      .acionamentosAtivos()
      .filter((a) => a.membros.includes(militar.id))
      .map((a) => this.detalharAcionamento(a));
    const minhasViaturas = s.db.viaturas
      .filter((v) => (v.membros || []).includes(militar.id))
      .map((v) => ({ id: v.id, prefixo: v.prefixo, descricao: v.descricao || '', membros: v.membros.map((id) => resumo(s.militar(id))).filter(Boolean) }));
    return {
      militar: { ...publico(militar), rotuloPapel: ROTULO_PAPEL[militar.papel] || militar.papel, podeAcionar: (NIVEL[militar.papel] || 1) >= 2 },
      guarnicoes: minhasViaturas.map((v) => ({ id: v.id, nome: v.prefixo, viatura: v.descricao })), // apps antigos
      minhasViaturas,
      escalado: minhasViaturas.length > 0,
      ativos,
    };
  }

  estadoDaCentral(eu) {
    const s = this.store;
    const nivel = NIVEL[eu?.papel] || 1;
    return {
      agora: this.agora(),
      eu: eu ? { id: eu.id, papel: normalizarPapel(eu.papel), nome: nomeDe(eu), unidadeId: eu.unidadeId || null, permissoes: permissoes(eu) } : null,
      config: this.config(),
      unidades: this.unidades(),
      ultimoPlanejamento: s.db.ultimoPlanejamento || null,
      trocasPlanejamento: (s.db.trocasPlanejamento || []).map((t) => ({ em: t.em, rotulo: t.rotulo, viaturas: t.atribuicoes.length })),
      viaturas: s.db.viaturas
        .slice()
        .sort((a, b) => a.prefixo.localeCompare(b.prefixo, 'pt-BR', { numeric: true }))
        .map((v) => ({ id: v.id, prefixo: v.prefixo, descricao: v.descricao || '', unidadeId: v.unidadeId || null, podeAcionar: podeAcionarViatura(eu, v), podeEditar: podeEditarGuarnicao(eu, v), membros: v.membros || [], atualizadoEm: v.atualizadoEm || null, atualizadoPor: v.atualizadoPor || null })),
      militares: s.db.militares
        .slice()
        .sort((a, b) => (a.nomeGuerra || a.nome || '').localeCompare(b.nomeGuerra || b.nome || '', 'pt-BR'))
        .map((m) => ({ ...publico(m), papel: normalizarPapel(m.papel), conexao: this.conexaoDe(m), editavel: nivel >= 3 || m.papel !== 'admin' })),
      ativos: s.acionamentosAtivos().map((a) => this.detalharAcionamento(a)),
      encerrados: s.db.acionamentos
        .filter((a) => a.encerradoEm)
        .slice(-40)
        .reverse()
        .map((a) => this.detalharAcionamento(a)),
    };
  }

  registrarAcesso(dados) {
    const lista = (this.store.db.acessos ||= []);
    lista.push({ ts: this.agora(), ...dados });
    if (lista.length > 5000) lista.splice(0, lista.length - 5000);
    this.store.marcar();
  }
}

/** Cabos e soldados entram como sentinela; os demais, como militar. */
function papelPadrao(posto) {
  return /^\s*(cb|cabo|sd|soldado)\b/i.test(String(posto || '')) ? 'sentinela' : 'militar';
}

function normalizarPapel(p) {
  return p === 'despachante' ? 'cbu' : PAPEIS.includes(p) ? p : 'militar';
}

function publico(m) {
  const { senhaHash, pushToken, bloqueio, telegramChatId, telegramCodigo, ...resto } = m;
  return { ...resto, temPush: !!pushToken, temTelegram: !!telegramChatId };
}

function resumo(m) {
  if (!m) return null;
  return { id: m.id, nome: m.nomeGuerra || m.nome, posto: m.posto || '', matricula: m.matricula };
}

function nomeDe(m) {
  return `${m.posto || ''} ${m.nomeGuerra || m.nome || ''}`.trim();
}

function formatarDuracao(seg) {
  if (seg < 60) return `${seg} s`;
  return `${Math.floor(seg / 60)} min ${String(seg % 60).padStart(2, '0')} s`;
}

function erro(status, msg) {
  const e = new Error(msg);
  e.status = status;
  return e;
}

module.exports = { Servico, publico, erro, nomeDe, normalizarPapel, permissoes, podeAcionarViatura, podeEditarGuarnicao, papelPadrao, STATUS, ROTULOS, NIVEL, PAPEIS, ROTULO_PAPEL, CONFIG_PADRAO };
