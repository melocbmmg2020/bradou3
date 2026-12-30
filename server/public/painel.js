'use strict';
/* Bradou · Central de Chamado (CBU / Sub-CBU / Oficial) — funciona no PC e no celular.
 * Dentro dos apps (aba CENTRAL) a página é aberta com #t=<token>, sem pedir login. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hora = (t) => (t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
const dataHora = (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const duracao = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}min ${String(s % 60).padStart(2, '0')}s`;
};

const NATUREZAS = ['Incêndio em edificação', 'Incêndio em vegetação', 'Incêndio em veículo', 'Acidente de trânsito', 'Atendimento pré-hospitalar', 'Salvamento', 'Busca e resgate', 'Vazamento de gás', 'Captura de animal', 'Corte de árvore', 'Produto perigoso', 'Apoio a outra unidade'];

let token = null;
let embutido = false;
let estado = null; // último estado da central
let desvioRelogio = 0; // relógio do servidor - relógio deste aparelho
const agoraServidor = () => Date.now() + desvioRelogio;
let fonte = null; // EventSource
let alertasConhecidos = new Set();
const marcadas = new Set(); // viaturas marcadas para acionar
const unidadesAbertas = new Set(); // unidades abertas na aba ACIONAR
const soMembros = new Map(); // viaturaId -> Set(militarIds): acionar só alguns militares da viatura
const selecionadosMil = new Set(); // militares marcados para transferir (administrador geral)
const ROTULOS_PAPEL = { militar: 'Militar', sentinela: 'Sentinela', cbu: 'CBU / Sub-CBU', cobom: 'COBOM', admin: 'Administrador geral' };
const perm = () => estado?.eu?.permissoes || {};
const souAdmin = () => estado?.eu?.papel === 'admin';

// ------------------------------------------------------------------ API
async function api(metodo, rota, corpo) {
  const r = await fetch(rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) {
    sair(false);
    throw new Error(j.erro || 'Sessão expirada');
  }
  if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`);
  return j;
}

// ------------------------------------------------------------------ início
function iniciar() {
  const m = location.hash.match(/[#&]t=([\w-]+)/);
  if (m) {
    token = m[1];
    embutido = true;
    sessionStorage.setItem('bradou_token', token);
    sessionStorage.setItem('bradou_embutido', '1');
    history.replaceState(null, '', location.pathname);
  } else {
    token = sessionStorage.getItem('bradou_token') || localStorage.getItem('bradou_token');
    embutido = sessionStorage.getItem('bradou_embutido') === '1';
  }
  if (embutido) $('#btn-sair').hidden = true;
  $('#atalhos').innerHTML = NATUREZAS.map((n) => `<button type="button">${h(n)}</button>`).join('');
  ligarEventos();
  if (token) abrirCentral();
}

$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $('#erro-login').textContent = '';
  try {
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ matricula: f.get('matricula'), senha: f.get('senha') }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.erro);
    if (!j.militar.podeAcionar) throw new Error('Seu acesso é de militar: use o app Bradou no celular para receber os chamados. A central é do CBU, Sub-CBU e oficiais.');
    token = j.token;
    localStorage.setItem('bradou_token', token);
    abrirCentral();
  } catch (err) {
    $('#erro-login').textContent = err.message;
  }
});

function sair(chamarServidor = true) {
  if (chamarServidor && token) fetch('/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  token = null;
  localStorage.removeItem('bradou_token');
  sessionStorage.removeItem('bradou_token');
  if (fonte) fonte.close();
  $('#tela-central').hidden = true;
  $('#tela-login').hidden = false;
}

/** Recarrega o estado na hora (sem esperar o próximo envio do servidor). */
async function carregarEstado() {
  estado = await api('GET', '/api/central/estado');
  renderizar();
}

async function abrirCentral() {
  try {
    estado = await api('GET', '/api/central/estado');
  } catch (e) {
    $('#erro-login').textContent = e.message;
    return sair(false);
  }
  $('#tela-login').hidden = true;
  $('#tela-central').hidden = false;
  conectar();
  renderizar();
}

function conectar() {
  if (fonte) fonte.close();
  fonte = new EventSource(`/api/central/stream?token=${encodeURIComponent(token)}`);
  fonte.addEventListener('estado', (ev) => {
    estado = JSON.parse(ev.data);
    $('#conexao').classList.remove('off');
    renderizar();
  });
  fonte.onerror = () => {
    $('#conexao').classList.add('off');
    // o navegador reconecta sozinho; se a sessão caiu, a próxima chamada leva ao login
  };
}

// ------------------------------------------------------------------ eventos
function ligarEventos() {
  $('#avisos').addEventListener('click', () => mostrarAba('andamento'));
  $('#btn-sair').addEventListener('click', async () => (await perguntar('Sair da central?')) && sair());
  $('#abas').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-aba]');
    if (b) mostrarAba(b.dataset.aba);
  });
  $('#atalhos').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    $('#natureza').value = e.target.textContent;
    atualizarBotaoAcionar();
  });
  $('#natureza').addEventListener('input', atualizarBotaoAcionar);
  $('#escolha-vtr').addEventListener('click', (e) => {
    const abrir = e.target.closest('[data-abrir]');
    if (abrir) {
      const id = abrir.dataset.abrir;
      unidadesAbertas.has(id) ? unidadesAbertas.delete(id) : unidadesAbertas.add(id);
      return renderizarEscolhaVtr();
    }
    const toda = e.target.closest('[data-toda-unidade]');
    if (toda) return acionarUnidade(toda.dataset.todaUnidade);
    const esc = e.target.closest('[data-escolher]');
    if (esc) return escolherMilitaresVtr(esc.dataset.escolher);
    const c = e.target.closest('.vtr');
    if (!c || c.classList.contains('vazia')) return;
    const id = c.dataset.id;
    marcadas.has(id) ? marcadas.delete(id) : marcadas.add(id);
    renderizarEscolhaVtr();
  });
  $('#marcar-todas').addEventListener('click', () => {
    const comGente = estado.viaturas.filter((v) => v.membros.length && v.podeAcionar);
    const todas = comGente.every((v) => marcadas.has(v.id));
    comGente.forEach((v) => (todas ? marcadas.delete(v.id) : marcadas.add(v.id)));
    renderizarEscolhaVtr();
  });
  $('#form-acionar').addEventListener('submit', confirmarAcionamento);

  $('#lista-andamento').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-acao]');
    if (!b) return;
    const { acao, id } = b.dataset;
    try {
      if (acao === 'realarmar') {
        const r = await api('POST', `/api/acionamentos/${id}/realarmar`);
        b.textContent = `Reenviado (${r.enviados})`;
      } else if (acao === 'encerrar' && await perguntar('Encerrar este acionamento? O alarme para de ser reenviado.')) {
        await api('POST', `/api/acionamentos/${id}/encerrar`);
      } else if (acao === 'encerrar-chamado' && await perguntar('Encerrar o chamado em todas as viaturas?')) {
        for (const aid of id.split(',')) await api('POST', `/api/acionamentos/${aid}/encerrar`);
      }
    } catch (err) {
      avisar(err.message);
    }
  });

  // viaturas
  $('#nova-vtr').addEventListener('click', () => abrirViatura(null));
  $('#lista-viaturas').addEventListener('click', (e) => {
    const c = e.target.closest('[data-vtr]');
    if (c && estado.viaturas.find((v) => v.id === c.dataset.vtr)?.podeEditar) abrirViatura(c.dataset.vtr);
  });
  $('#busca-membros').addEventListener('input', renderizarEscolhaMembros);
  $('#escolha-membros').addEventListener('change', (e) => {
    if (e.target.type !== 'checkbox') return;
    e.target.checked ? membrosEdicao.add(e.target.value) : membrosEdicao.delete(e.target.value);
    e.target.closest('label').classList.toggle('marcado', e.target.checked);
    $('#n-membros').textContent = `(${membrosEdicao.size} militares)`;
  });
  $('#form-viatura').addEventListener('submit', salvarViatura);
  $('#excluir-viatura').addEventListener('click', excluirViatura);

  // militares
  $('#novo-mil').addEventListener('click', () => abrirMilitar(null));
  $('#busca-mil').addEventListener('input', renderizarMilitares);
  $('#lista-militares').addEventListener('click', (e) => {
    if (e.target.id === 'marcar-mil-todos') {
      const ids = $$('[data-sel-mil]').map((x) => x.dataset.selMil);
      ids.forEach((id) => (e.target.checked ? selecionadosMil.add(id) : selecionadosMil.delete(id)));
      return renderizarMilitares();
    }
    const marca = e.target.closest('[data-sel-mil]');
    if (marca || e.target.closest('.col-marca')) {
      if (marca) marca.checked ? selecionadosMil.add(marca.dataset.selMil) : selecionadosMil.delete(marca.dataset.selMil);
      $('#n-selecionados').textContent = selecionadosMil.size ? `${selecionadosMil.size} selecionado(s)` : 'Marque os militares na lista';
      return;
    }
    const c = e.target.closest('[data-mil]');
    if (c) abrirMilitar(c.dataset.mil);
  });
  $('#filtro-unidade').addEventListener('change', renderizarMilitares);
  $('#btn-transferir').addEventListener('click', transferirSelecionados);
  $('#btn-lotacao-guarnicoes').addEventListener('click', lotacaoPelasGuarnicoes);
  $('#form-militar').addEventListener('submit', salvarMilitar);
  $('#excluir-militar').addEventListener('click', excluirMilitar);
  $('#testar-push').addEventListener('click', testarPush);
  $('#abrir-unidades').addEventListener('click', () => {
    renderizarUnidades();
    $('#dlg-unidades').showModal();
  });
  $('#lista-unidades').addEventListener('click', acaoUnidade);
  $('#add-unidade').addEventListener('click', adicionarUnidade);
  $('#nova-unidade').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      adicionarUnidade();
    }
  });
  $('#testar-telegram').addEventListener('click', testarTelegram);
  $('#desligar-telegram').addEventListener('click', desligarTelegram);
  $('#form-telegram').addEventListener('submit', salvarTelegram);
  $('#abrir-lote').addEventListener('click', () => {
    $('#erro-lote').textContent = '';
    $('#dlg-lote').showModal();
  });
  $('#form-lote').addEventListener('submit', cadastrarLote);

  // planejamento
  $('#abrir-importar').addEventListener('click', abrirImportar);
  $('#arquivo-pdf').addEventListener('change', lerPdf);
  $('#ler-texto').addEventListener('click', () => lerPlanejamento({ texto: $('#texto-planejamento').value }));
  $('#importar-voltar').addEventListener('click', () => passoImportar(1));
  $('#importar-proposta').addEventListener('click', cliqueProposta);
  $('#importar-periodos').addEventListener('click', cliqueProposta);
  $('#ultimo-planejamento').addEventListener('click', (e) => e.target.closest('[data-cancelar-trocas]') && cancelarTrocas());
  $('#importar-proposta').addEventListener('change', trocaProposta);
  $('#aplicar-planejamento').addEventListener('click', aplicarPlanejamento);
  $('#form-faltam').addEventListener('submit', salvarFaltam);

  // histórico / acessos / ajustes
  $('#baixar-csv').addEventListener('click', baixarCsv);
  $('#atualizar-acessos').addEventListener('click', carregarAcessos);
  $('#form-config').addEventListener('submit', salvarConfig);
  $('#form-atualizacao-app').addEventListener('submit', enviarAtualizacaoApp);
  $('#gravar-voz').addEventListener('click', alternarGravacao);
  $('#apagar-voz').addEventListener('click', () => limparGravacao());
  // Bradou Central (PC): leitura da janela do CAD com F9
  if (window.bradouCentral?.lerCad) {
    $('#ler-cad').hidden = false;
    $('#ler-cad').addEventListener('click', async () => {
      $('#faixa-cad').hidden = false;
      $('#faixa-cad').className = 'faixa-cad';
      $('#faixa-cad').textContent = 'Lendo a janela do CAD…';
      window.bradouCad(await window.bradouCentral.lerCad());
    });
  }
  $('#local-do-complemento').addEventListener('click', () => {
    const f = $('#form-acionar').elements;
    if (!f.mensagem.value.trim()) return avisar('Escreva o endereço no complemento primeiro.');
    f.local.value = f.mensagem.value.trim();
  });
  $('#conferir-local').addEventListener('click', () => {
    const l = linkMapa($('#form-acionar').elements.local.value);
    if (!l) return avisar('Cole o link do Google Maps, as coordenadas ou digite o endereço.');
    window.open(l, '_blank');
  });
  $('#form-senha').addEventListener('submit', trocarSenha);
}

function mostrarAba(aba) {
  $$('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
  $$('.pagina').forEach((p) => (p.hidden = p.dataset.pagina !== aba));
  if (aba === 'acessos') carregarAcessos();
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ desenho
const militarPorId = (id) => estado.militares.find((m) => m.id === id);
const nomeMil = (m) => (m ? `${m.posto || ''} ${m.nomeGuerra || m.nome}`.trim() : '(excluído)');
const viaturasDe = (militarId) => estado.viaturas.filter((v) => v.membros.includes(militarId));

function renderizar() {
  if (!estado) return;
  desvioRelogio = estado.agora - Date.now();
  const eu = estado.eu || {};
  const unidadeEu = (estado.unidades || []).find((u) => u.id === eu.unidadeId);
  $('#quem').textContent = `${eu.nome || ''} · ${ROTULOS_PAPEL[eu.papel] || eu.papel}${unidadeEu && !perm().acionaTudo ? ` · ${unidadeEu.nome}` : ''}`;
  $('#opcao-admin').hidden = eu.papel !== 'admin';
  $('#ajustes').hidden = eu.papel !== 'admin';
  // o que cada acesso vê
  const p = perm();
  $('#abas button[data-aba=acessos]').hidden = !p.editaTudo;
  $('#nova-vtr').hidden = $('#abrir-unidades').hidden = !p.cadastraEstrutura;
  $('#abrir-importar').hidden = !(p.cadastraEstrutura || p.editaGuarnicaoUnidade);
  $('#novo-mil').hidden = $('#abrir-lote').hidden = !p.editaTudo;
  $('#barra-transferir').hidden = !p.editaTudo;
  renderizarEscolhaVtr();
  renderizarAndamento();
  renderizarViaturas();
  renderizarMilitares();
  renderizarHistorico();
  renderizarAvisos();
  if (eu.papel === 'admin' && !$('#form-config').dataset.carregado) {
    for (const [k, v] of Object.entries(estado.config)) if ($('#form-config').elements[k]) $('#form-config').elements[k].value = v;
    $('#form-config').dataset.carregado = '1';
    mostrarAtualizacoesApp();
    if (estado.config.telegramUsuario) $('#ok-telegram').textContent = `✅ Robô @${estado.config.telegramUsuario} ativo.`;
  }
}

function resumoGu(v) {
  if (!v.membros.length) return '<i>sem militares</i>';
  const ids = soMembros.has(v.id) ? v.membros.filter((id) => soMembros.get(v.id).has(id)) : v.membros;
  return ids.map((id) => h(nomeMil(militarPorId(id)))).join(', ');
}

/** Viaturas agrupadas por unidade/fração, na ordem cadastrada; as sem unidade no fim. */
function gruposPorUnidade(incluirVazias = false, soAcionaveis = false) {
  const unidades = estado.unidades || [];
  const ids = new Set(unidades.map((u) => u.id));
  const base = soAcionaveis ? estado.viaturas.filter((v) => v.podeAcionar) : estado.viaturas;
  const grupos = unidades.map((u) => ({ id: u.id, nome: u.nome, vts: base.filter((v) => v.unidadeId === u.id) }));
  const sem = base.filter((v) => !v.unidadeId || !ids.has(v.unidadeId));
  if (sem.length) grupos.push({ id: '', nome: 'Sem unidade', vts: sem });
  return incluirVazias ? grupos : grupos.filter((g) => g.vts.length);
}

const nomeUnidade = (v) => (estado.unidades || []).find((u) => u.id === v.unidadeId)?.nome || 'Sem unidade';

function cartaoVtr(v, emChamado) {
  return `<div class="vtr ${marcadas.has(v.id) ? 'marcada' : ''} ${v.membros.length ? '' : 'vazia'} ${emChamado.has(v.id) ? 'em-chamado' : ''}" data-id="${v.id}" role="checkbox" aria-checked="${marcadas.has(v.id)}" tabindex="0">
        <div class="prefixo">${h(v.prefixo)}</div><div class="desc">${h(v.descricao)}</div>
        <div class="gu">${soMembros.has(v.id) ? `👤 só ${soMembros.get(v.id).size} de ${v.membros.length}: ` : `${v.membros.length} · `}${resumoGu(v)}</div>
        ${v.membros.length ? `<button type="button" class="escolher-mil" data-escolher="${v.id}" title="Acionar só alguns militares desta viatura">👤</button>` : ''}</div>`;
}

function renderizarEscolhaVtr() {
  const emChamado = new Set(estado.ativos.map((a) => a.viaturaId));
  for (const id of [...marcadas]) if (!estado.viaturas.some((v) => v.id === id && v.membros.length && v.podeAcionar)) marcadas.delete(id);
  for (const id of [...soMembros.keys()]) if (!marcadas.has(id)) soMembros.delete(id);
  const grupos = gruposPorUnidade(false, true);
  if (perm().semLotacao) {
    $('#escolha-vtr').innerHTML = '<p class="vazio">Sua lotação (unidade) ainda não foi definida. Peça ao administrador geral para definir em MILITARES.</p>';
  } else if (!grupos.length) {
    $('#escolha-vtr').innerHTML = `<p class="vazio">${estado.viaturas.length ? 'Nenhuma viatura da sua unidade cadastrada.' : 'Nenhuma viatura cadastrada. Cadastre na aba VIATURAS.'}</p>`;
  } else if (grupos.length === 1 && grupos[0].id === '') {
    // nenhuma viatura ligada a unidade: grade simples, como antes
    $('#escolha-vtr').innerHTML = `<div class="grade-vtr">${grupos[0].vts.map((v) => cartaoVtr(v, emChamado)).join('')}</div>`;
  } else {
    $('#escolha-vtr').innerHTML = grupos
      .map((g) => {
        const comGente = g.vts.filter((v) => v.membros.length);
        const pessoas = new Set(comGente.flatMap((v) => v.membros)).size;
        const nMarc = g.vts.filter((v) => marcadas.has(v.id)).length;
        const toda = comGente.length > 0 && comGente.every((v) => marcadas.has(v.id));
        const aberta = unidadesAbertas.has(g.id);
        return `<section class="grupo-unidade ${aberta ? 'aberta' : ''} ${nMarc ? 'com-marcadas' : ''}">
          <div class="cab-unidade">
            <button type="button" class="abrir-unidade" data-abrir="${g.id}" aria-expanded="${aberta}">
              <span class="seta">${aberta ? '▾' : '▸'}</span> <b>${h(g.nome)}</b>
              <small>${g.vts.length} viatura${g.vts.length > 1 ? 's' : ''} · ${pessoas} militares${nMarc ? ` · <span class="n-marc">${nMarc} marcada${nMarc > 1 ? 's' : ''}</span>` : ''}</small>
            </button>
            ${comGente.length ? `<button type="button" class="btn ${toda ? 'cinza' : 'vermelho'} pequeno" data-toda-unidade="${g.id}">${toda ? '✔ Toda marcada — desmarcar' : '🚨 Acionar toda a unidade'}</button>` : ''}
          </div>
          <div class="grade-vtr" ${aberta ? '' : 'hidden'}>${g.vts.map((v) => cartaoVtr(v, emChamado)).join('')}</div>
        </section>`;
      })
      .join('');
  }
  atualizarBotaoAcionar();
}

function atualizarBotaoAcionar() {
  const n = marcadas.size;
  const pessoas = estado ? estado.viaturas.filter((v) => marcadas.has(v.id)).reduce((s, v) => s + (soMembros.get(v.id)?.size || v.membros.length), 0) : 0;
  $('#btn-acionar').disabled = !n || !$('#natureza').value.trim();
  $('#btn-acionar').textContent = n ? `🚨 ACIONAR ${n} VIATURA${n > 1 ? 'S' : ''} (${pessoas} militar${pessoas === 1 ? '' : 'es'})` : '🚨 ACIONAR';
}

function agruparChamados(lista) {
  const grupos = new Map();
  for (const a of lista) {
    const k = a.ocorrenciaId;
    if (!grupos.has(k)) grupos.set(k, { oc: a.ocorrencia, acs: [] });
    grupos.get(k).acs.push(a);
  }
  return [...grupos.values()];
}

function htmlAcionamento(a, ativo) {
  const todos = a.aPostos.n === a.aPostos.total;
  const correndo = ativo && !a.tempos.todosAPostosEm;
  const tempo = a.tempos.todosAPostosEm ? `todos em ${duracao(a.tempos.todosAPostosEm - a.tempos.acionadaEm)}` : correndo ? `há ${duracao(agoraServidor() - a.tempos.acionadaEm)}` : '';
  return `<div class="chamado-vtr">
    <div class="linha-vtr"><span class="prefixo">${h(a.guarnicaoNome)}</span>
      <span class="placar ${todos ? 'todos' : ''}">${todos ? '✅ TODOS A POSTOS' : '⏳ A POSTOS'} ${a.aPostos.n}/${a.aPostos.total}</span>
      <span class="meta ${correndo ? 'tempo' : ''}" data-desde="${a.tempos.acionadaEm}">${h(tempo)}${a.encerradoEm ? ' · encerrado ' + hora(a.encerradoEm) : ''}</span></div>
    ${a.alertas.map((x) => `<div class="alerta-linha">${h(x.msg)}</div>`).join('')}
    <ul class="membros">${a.membrosDetalhe
      .map((m) => `<li class="${m.ciente ? 'ciente' : ''}">${m.ciente ? '✅' : '⏳'} ${h(`${m.posto} ${m.nome}`.trim())} ${m.ciente ? `<small>${duracao(m.cienteEm - a.tempos.acionadaEm)}${m.origem === 'telegram' ? ' · ✈️ Telegram' : ''}</small>` : m.semConexao || m.semApp ? '<small>📵</small>' : m.temTelegram && !m.temPush ? '<small title="Recebe pelo Telegram">✈️</small>' : ''}</li>`)
      .join('')}</ul>
    ${ativo && estado.viaturas.find((v) => v.id === a.viaturaId)?.podeAcionar !== false ? `<div class="acoes">${todos ? '' : `<button class="btn azul pequeno" data-acao="realarmar" data-id="${a.id}" type="button">🔔 Reenviar alarme</button>`}<button class="btn cinza pequeno" data-acao="encerrar" data-id="${a.id}" type="button">Encerrar ${h(a.guarnicaoNome)}</button></div>` : ''}
  </div>`;
}

function htmlChamado(g, ativo) {
  const oc = g.oc || {};
  const todos = g.acs.every((a) => a.aPostos.n === a.aPostos.total);
  const alerta = g.acs.some((a) => a.alertas.length);
  return `<article class="cartao ${todos ? 'ok' : alerta ? 'alerta' : ''}">
    <div class="cartao-topo"><div><div class="natureza">${h(oc.natureza)}</div>
      <div class="meta">${h(oc.mensagem || '')}</div>
      ${oc.local ? `<div class="meta local-chamado">🗺️ ${oc.local.maps ? `<a href="${h(oc.local.maps)}" target="_blank" rel="noopener">Google Maps</a>` : ''}${oc.local.maps && oc.local.waze ? ' · ' : ''}${oc.local.waze ? `<a href="${h(oc.local.waze)}" target="_blank" rel="noopener">Waze</a>` : ''}${/^https?:/i.test(oc.local.texto) ? '' : ` — ${h(oc.local.texto)}`}</div>` : ''}
      ${oc.voz ? `<div class="meta">🎙️ Mensagem de voz (${Math.round(oc.voz.duracao)} s) <audio controls preload="none" src="${h(oc.voz.url)}" style="height:28px;vertical-align:middle"></audio></div>` : ''}
      <div class="meta">Nº ${h(oc.numero)} · ${dataHora(oc.criadoEm)} · por ${h(oc.criadoPorNome || 'central')}</div></div>
      ${ativo && g.acs.length > 1 ? `<button class="btn cinza pequeno" data-acao="encerrar-chamado" data-id="${g.acs.map((a) => a.id).join(',')}" type="button">Encerrar chamado</button>` : ''}
    </div>
    ${g.acs.map((a) => htmlAcionamento(a, ativo)).join('')}
  </article>`;
}

function renderizarAndamento() {
  const n = estado.ativos.length;
  $('#n-andamento').hidden = !n;
  $('#n-andamento').textContent = n;
  $('#lista-andamento').innerHTML = n ? agruparChamados(estado.ativos).map((g) => htmlChamado(g, true)).join('') : '<p class="vazio">Nenhum chamado em andamento.</p>';
}

function renderizarHistorico() {
  $('#lista-historico').innerHTML = estado.encerrados.length ? agruparChamados(estado.encerrados).map((g) => htmlChamado(g, false)).join('') : '<p class="vazio">Nenhum chamado encerrado ainda.</p>';
}

function renderizarViaturas() {
  const u = estado.ultimoPlanejamento;
  const trocas = estado.trocasPlanejamento || [];
  $('#ultimo-planejamento').innerHTML =
    (u ? `Último planejamento aplicado: ${h(dataHora(u.em))} por ${h(u.por)}${u.rotulo ? ` — <i>${h(u.rotulo)}</i>` : ''} (${u.viaturas} viaturas).` : '') +
    trocas.map((t) => `<br>⏰ Troca automática ${h(dataHora(t.em))}: <i>${h(t.rotulo)}</i> <button type="button" class="btn link" data-cancelar-trocas>cancelar</button>`).join('');
  const cartao = (v) => `<article class="cartao vtr-lista" data-vtr="${v.id}" role="button" tabindex="0">
        <div class="cartao-topo"><div><span class="natureza">${h(v.prefixo)}</span> <span class="meta">${h(v.descricao)}</span></div>
        ${v.podeEditar ? '<button class="btn laranja pequeno" type="button">Editar guarnição</button>' : ''}</div>
        <ul class="membros">${v.membros.length ? v.membros.map((id) => `<li>${h(nomeMil(militarPorId(id)))} ${iconeApp(militarPorId(id))}</li>`).join('') : '<li><i>Sem militares — não pode ser acionada</i></li>'}</ul>
        ${v.atualizadoEm ? `<div class="meta">Alterada ${dataHora(v.atualizadoEm)}${v.atualizadoPor ? ' por ' + h(v.atualizadoPor) : ''}</div>` : ''}
      </article>`;
  const grupos = gruposPorUnidade(true);
  $('#lista-viaturas').innerHTML = estado.viaturas.length
    ? grupos
        .map((g) => `<h3 class="titulo-unidade">${h(g.nome)} <small>${g.vts.length} viatura${g.vts.length === 1 ? '' : 's'}</small></h3>
          ${g.vts.length ? g.vts.map(cartao).join('') : '<p class="dica">Nenhuma viatura nesta unidade. Abra uma viatura e escolha a unidade.</p>'}`)
        .join('')
    : '<p class="vazio">Nenhuma viatura. Toque em “+ Nova viatura”.</p>';
  if ($('#dlg-unidades').open) renderizarUnidades();
}

function iconeApp(m) {
  if (!m) return '';
  if (m.conexao && m.conexao.semConexao) return '<span class="icone-app" title="iPhone sem conexão">📵</span>';
  if (m.temPush && m.ultimoPush && m.ultimoPush.ok === false)
    return `<span class="icone-app" title="O último push NÃO chegou: ${h(m.ultimoPush.erro || '')}">📱⚠️</span>`;
  if (m.temPush || m.conexao) return `<span class="icone-app" title="App instalado">📱${m.temTelegram ? '✈️' : ''}</span>`;
  if (m.temTelegram) return '<span class="icone-app" title="Conectado pelo Telegram">✈️</span>';
  return '<span class="icone-app" title="Ainda não entrou no app">⚪</span>';
}

function renderizarMilitares() {
  const q = $('#busca-mil').value.trim().toLowerCase();
  // filtro por unidade
  const sel = $('#filtro-unidade');
  const valor = sel.options.length ? sel.value : '*';
  sel.innerHTML = `<option value="*">Todas as unidades</option>${(estado.unidades || []).map((u) => `<option value="${u.id}">${h(u.nome)}</option>`).join('')}<option value="">Sem lotação</option>`;
  sel.value = [...sel.options].some((o) => o.value === valor) ? valor : '*';
  $('#destino-transferir').innerHTML = `<option value="">— escolha a unidade —</option>${(estado.unidades || []).map((u) => `<option value="${u.id}">${h(u.nome)}</option>`).join('')}<option value="__sem">Sem lotação</option>`;
  const fu = sel.value;
  const lista = estado.militares.filter((m) => (!q || `${m.nome} ${m.nomeGuerra} ${m.matricula} ${m.posto}`.toLowerCase().includes(q)) && (fu === '*' || (m.unidadeId || '') === fu));
  for (const id of [...selecionadosMil]) if (!estado.militares.some((m) => m.id === id)) selecionadosMil.delete(id);
  const admin = souAdmin();
  const nomeU = (id) => (estado.unidades || []).find((u) => u.id === id)?.nome;
  $('#n-selecionados').textContent = selecionadosMil.size ? `${selecionadosMil.size} selecionado(s)` : 'Marque os militares na lista';
  $('#lista-militares').innerHTML = lista.length
    ? `<div class="rolagem"><table class="tabela"><thead><tr>${admin ? `<th><input type="checkbox" id="marcar-mil-todos" title="Marcar todos da lista" ${lista.every((m) => selecionadosMil.has(m.id)) ? 'checked' : ''}></th>` : ''}<th>Militar</th><th>Número</th><th>Unidade</th><th>Viatura</th><th>App</th><th>Acesso</th></tr></thead><tbody>${lista
        .map((m) => {
          const vs = viaturasDe(m.id);
          return `<tr data-mil="${m.id}" role="button">${admin ? `<td class="col-marca"><input type="checkbox" data-sel-mil="${m.id}" ${selecionadosMil.has(m.id) ? 'checked' : ''}></td>` : ''}<td><b>${h(nomeMil(m))}</b><br><small>${h(m.nome)}</small></td><td>${h(m.matricula)}</td><td>${h(nomeU(m.unidadeId) || '—')}</td><td>${vs.length ? vs.map((v) => h(v.prefixo)).join(' + ') : '—'}</td><td>${iconeApp(m)}</td>
          <td><span class="etiqueta ${m.papel}">${h(ROTULOS_PAPEL[m.papel] || 'Militar')}</span>${m.ativo === false ? ' <span class="etiqueta inativo">inativo</span>' : ''}</td></tr>`;
        })
        .join('')}</tbody></table></div><p class="dica">📱 app instalado · 📱⚠️ o último push não chegou (toque para ver) · ✈️ conectado pelo Telegram · ⚪ ainda não entrou no app · 📵 iPhone sem conexão. Toque no militar para ${admin ? 'editar' : 'ver'}.</p>`
    : '<p class="vazio">Nenhum militar encontrado.</p>';
}

function renderizarAvisos() {
  const alertas = estado.ativos.flatMap((a) => a.alertas.map((x) => ({ ...x, vtr: a.guarnicaoNome, chave: `${a.id}:${x.militarId}:${x.tipo}` })));
  const caixa = $('#avisos');
  caixa.hidden = !alertas.length;
  // resumo curto: o detalhe de cada militar aparece no cartão do chamado (EM ANDAMENTO)
  const semConexao = alertas.filter((x) => x.tipo === 'SEM_CONEXAO').length;
  const semApp = alertas.length - semConexao;
  caixa.innerHTML = `<div>📵 ${[semConexao && `${semConexao} iPhone(s) sem conexão`, semApp && `${semApp} militar(es) sem o app`].filter(Boolean).join(' · ')} — não recebem o alarme. Avise por telefone ou rádio (veja EM ANDAMENTO).</div>`;
  const novos = alertas.filter((x) => !alertasConhecidos.has(x.chave));
  alertasConhecidos = new Set(alertas.map((x) => x.chave));
  if (novos.length) new Audio('/assets/bipe.wav').play().catch(() => {});
  document.title = `${alertas.length ? `⚠ (${alertas.length}) ` : ''}Bradou · Central de Chamado`;
}

// ------------------------------------------------------------------ acionar
/** "Acionar toda a unidade": marca todas as viaturas com guarnição da unidade e vai para a confirmação. */
function acionarUnidade(unidadeId) {
  const g = gruposPorUnidade(false, true).find((x) => x.id === unidadeId);
  if (!g) return;
  const comGente = g.vts.filter((v) => v.membros.length);
  if (comGente.every((v) => marcadas.has(v.id))) {
    comGente.forEach((v) => marcadas.delete(v.id)); // já estava toda marcada: desmarca
    return renderizarEscolhaVtr();
  }
  comGente.forEach((v) => marcadas.add(v.id));
  unidadesAbertas.add(unidadeId);
  renderizarEscolhaVtr();
  if (!$('#natureza').value.trim()) {
    $('#erro-acionar').textContent = `${g.nome}: ${comGente.length} viatura(s) marcada(s). Digite a natureza da ocorrência e toque em ACIONAR.`;
    $('#natureza').focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  $('#erro-acionar').textContent = '';
  confirmarAcionamento();
}

function confirmarAcionamento(e) {
  e?.preventDefault();
  const natureza = $('#natureza').value.trim();
  const mensagem = $('#form-acionar').elements.mensagem.value.trim();
  const local = $('#form-acionar').elements.local.value.trim();
  if (gravando) return avisar('Pare a gravação da mensagem de voz antes de acionar.');
  const vts = estado.viaturas.filter((v) => marcadas.has(v.id));
  if (!natureza || !vts.length) return;
  const ocupadas = vts.filter((v) => estado.ativos.some((a) => a.viaturaId === v.id));
  $('#resumo-acionar').innerHTML = `<div class="resumo-natureza">${h(natureza)}</div>${mensagem ? `<p>${h(mensagem)}</p>` : ''}${local ? `<p>🗺️ ${h(local.length > 80 ? local.slice(0, 77) + '…' : local)} <a href="${h(linkMapa(local))}" target="_blank" rel="noopener">conferir no mapa</a></p>` : ''}${gravacaoVoz ? `<p>🎙️ Mensagem de voz gravada (${gravacaoVoz.duracao.toFixed(0)} s)</p>` : ''}
    ${gruposPorUnidade()
      .map((g) => ({ ...g, vts: g.vts.filter((v) => marcadas.has(v.id)) }))
      .filter((g) => g.vts.length)
      .map((g, _, todos) => `${todos.length > 1 || g.id ? `<div class="resumo-unidade">${h(g.nome)}</div>` : ''}${g.vts.map((v) => `<div class="resumo-vtr"><b>${h(v.prefixo)}</b>: ${resumoGu(v)}</div>`).join('')}`)
      .join('')}
    ${ocupadas.length ? `<p class="erro">Atenção: ${ocupadas.map((v) => h(v.prefixo)).join(', ')} já ${ocupadas.length > 1 ? 'estão' : 'está'} em outro chamado.</p>` : ''}
    <p class="dica">O alarme toca no volume máximo, com a natureza falada, flash e tela piscando, até cada militar tocar em A POSTOS.</p>`;
  const dlg = $('#dlg-confirmar');
  if (dlg.open) return; // duplo clique: não acionar duas vezes
  dlg.returnValue = '';
  dlg.showModal();
  dlg.addEventListener(
    'close',
    async () => {
      if (dlg.returnValue !== 'sim') return;
      $('#erro-acionar').textContent = '';
      try {
        await api('POST', '/api/chamados', { natureza, mensagem, local, audioVoz: gravacaoVoz?.base64, viaturaIds: vts.map((v) => v.id), membrosPorViatura: Object.fromEntries([...soMembros].filter(([id]) => marcadas.has(id)).map(([id, set]) => [id, [...set]])) });
        marcadas.clear();
        soMembros.clear();
        $('#form-acionar').reset();
        limparGravacao();
        renderizarEscolhaVtr();
        mostrarAba('andamento');
      } catch (err) {
        $('#erro-acionar').textContent = err.message;
      }
    },
    { once: true },
  );
}

// ------------------------------------------------------------------ viaturas
let membrosEdicao = new Set();
let viaturaEdicao = null;

function abrirViatura(id, unidadeNova = null) {
  viaturaEdicao = id ? estado.viaturas.find((v) => v.id === id) : null;
  const f = $('#form-viatura');
  f.reset();
  f.elements.id.value = viaturaEdicao?.id || '';
  f.elements.prefixo.value = viaturaEdicao?.prefixo || '';
  f.elements.descricao.value = viaturaEdicao?.descricao || '';
  $('#sel-unidade').innerHTML = `<option value="">— Sem unidade —</option>${(estado.unidades || []).map((u) => `<option value="${u.id}">${h(u.nome)}</option>`).join('')}`;
  $('#sel-unidade').value = viaturaEdicao?.unidadeId || '';
  for (const k of ['prefixo', 'descricao', 'unidadeId']) f.elements[k].disabled = !perm().cadastraEstrutura;
  $('#excluir-viatura').hidden = !viaturaEdicao || !perm().cadastraEstrutura;
  if (!viaturaEdicao && unidadeNova) $('#sel-unidade').value = unidadeNova;
  $('#titulo-viatura').textContent = viaturaEdicao ? `Viatura ${viaturaEdicao.prefixo}` : 'Nova viatura';
  $('#excluir-viatura').hidden = !viaturaEdicao;
  membrosEdicao = new Set(viaturaEdicao?.membros || []);
  $('#busca-membros').value = '';
  $('#erro-viatura').textContent = '';
  renderizarEscolhaMembros();
  $('#dlg-viatura').showModal();
}

function renderizarEscolhaMembros() {
  const q = $('#busca-membros').value.trim().toLowerCase();
  const lista = estado.militares
    .filter((m) => m.ativo !== false)
    .filter((m) => !q || `${m.nome} ${m.nomeGuerra} ${m.matricula} ${m.posto}`.toLowerCase().includes(q))
    .sort((a, b) => Number(membrosEdicao.has(b.id)) - Number(membrosEdicao.has(a.id)));
  $('#escolha-membros').innerHTML = lista
    .map((m) => {
      const outras = viaturasDe(m.id).filter((v) => v.id !== viaturaEdicao?.id);
      const outra = outras.length ? `também na ${outras.map((v) => h(v.prefixo)).join(', ')}` : '';
      return `<label class="${membrosEdicao.has(m.id) ? 'marcado' : ''}"><input type="checkbox" value="${m.id}" ${membrosEdicao.has(m.id) ? 'checked' : ''} /> ${h(nomeMil(m))} <small>${h(m.matricula)}${outra ? '<br>' + outra : ''}</small></label>`;
    })
    .join('');
  $('#n-membros').textContent = `(${membrosEdicao.size} militares)`;
}

async function salvarViatura(e) {
  e.preventDefault();
  const f = e.target;
  try {
    await api('POST', '/api/viaturas', { id: f.elements.id.value || undefined, prefixo: f.elements.prefixo.value, descricao: f.elements.descricao.value, unidadeId: f.elements.unidadeId.value || null, membros: [...membrosEdicao] });
    $('#dlg-viatura').close();
  } catch (err) {
    $('#erro-viatura').textContent = err.message;
  }
}

async function excluirViatura() {
  if (!viaturaEdicao || !await perguntar(`Excluir a viatura ${viaturaEdicao.prefixo}?`)) return;
  await api('DELETE', `/api/viaturas/${viaturaEdicao.id}`);
  $('#dlg-viatura').close();
}

// ------------------------------------------------------------------ militares
let militarEdicao = null;
let aoSalvarMilitar = null; // usado pela importação do planejamento

function abrirMilitar(id, preencher, depois) {
  militarEdicao = id ? militarPorId(id) : null;
  aoSalvarMilitar = depois || null;
  const f = $('#form-militar');
  f.reset();
  for (const k of ['id', 'matricula', 'posto', 'nome', 'nomeGuerra']) f.elements[k].value = militarEdicao?.[k] || preencher?.[k] || '';
  f.elements.papel.value = militarEdicao?.papel || 'militar';
  $('#sel-lotacao').innerHTML = `<option value="">— Sem lotação —</option>${(estado.unidades || []).map((u) => `<option value="${u.id}">${h(u.nome)}</option>`).join('')}`;
  f.elements.unidadeId.value = militarEdicao?.unidadeId || '';
  f.elements.ativo.checked = militarEdicao ? militarEdicao.ativo !== false : true;
  f.elements.cpf4.required = !militarEdicao;
  f.elements.cpf4.placeholder = militarEdicao ? '•••• (em branco mantém)' : '0000';
  $('#titulo-militar').textContent = militarEdicao ? nomeMil(militarEdicao) : 'Novo militar';
  $('#excluir-militar').hidden = !militarEdicao;
  const bloqueado = militarEdicao && militarEdicao.editavel === false;
  $$('input, select, button[type=submit]', f).forEach((el) => (el.disabled = bloqueado && el.name !== 'id'));
  $('#erro-militar').textContent = bloqueado ? 'Só o administrador altera administradores.' : '';
  // promover / rebaixar é só com o administrador
  if (!souAdmin()) $$('input, select, button[type=submit]', f).forEach((el) => (el.disabled = el.name !== 'id'));
  $('#excluir-militar').hidden = !militarEdicao || !souAdmin();
  $('#dica-papel').hidden = estado.eu.papel === 'admin';
  mostrarEstadoPush(militarEdicao);
  $('#dlg-militar').showModal();
}

function textoPush(m) {
  if (!m || !m.temPush) return '⚪ não registrado (o militar ainda não entrou no app neste celular)';
  const u = m.ultimoPush;
  if (!u) return '📱 registrado · nenhum envio ainda';
  const quando = new Date(u.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return u.ok ? `✅ último envio (${quando}): ${u.etapa || 'ok'}` : `❌ último envio (${quando}) NÃO chegou: ${u.erro}`;
}

function mostrarEstadoPush(m) {
  $('#bloco-push').hidden = !m;
  $('#bloco-telegram').hidden = !m;
  if (!m) return;
  $('#estado-push').textContent = textoPush(m);
  $('#versao-app').textContent = m?.versaoApp ? `${m.versaoApp.versao}${m.versaoApp.atualizacao ? ` · atualização: ${/^\d{4}-/.test(m.versaoApp.atualizacao) ? dataHora(Date.parse(m.versaoApp.atualizacao)) : m.versaoApp.atualizacao}` : ''}` : 'ainda não informada (app antigo ou não abriu o app novo)';
  $('#testar-push').disabled = !m.temPush;
  $('#estado-telegram').textContent = textoTelegram(m);
  $('#testar-telegram').hidden = $('#desligar-telegram').hidden = !m.temTelegram;
}

function textoTelegram(m) {
  const bot = estado.config.telegramUsuario;
  if (!bot) return 'robô não configurado (administrador: ACESSOS → Ajustes → Telegram)';
  if (!m.temTelegram) return `não conectado. No Telegram, o militar abre @${bot} e manda o número BM e a senha (4 primeiros do CPF).`;
  const desde = m.telegramDesde ? ` desde ${new Date(m.telegramDesde).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : '';
  const ult = m.ultimoTelegram && m.ultimoTelegram.ok === false ? ` · ❌ último envio falhou: ${m.ultimoTelegram.erro}` : '';
  return `✈️ conectado${desde}${ult}`;
}

async function testarTelegram() {
  if (!militarEdicao) return;
  $('#estado-telegram').textContent = '⏳ enviando…';
  try {
    const r = await api('POST', `/api/militares/${militarEdicao.id}/testar-telegram`);
    $('#estado-telegram').textContent = r.ok ? '✅ enviado. Confira se chegou no Telegram do militar com o iPhone bloqueado.' : `❌ ${r.erro}`;
  } catch (err) {
    $('#estado-telegram').textContent = `❌ ${err.message}`;
  }
}

async function desligarTelegram() {
  if (!militarEdicao || !(await perguntar(`Desconectar o Telegram de ${nomeMil(militarEdicao)}? Ele para de receber acionamentos por lá.`))) return;
  await api('DELETE', `/api/militares/${militarEdicao.id}/telegram`);
  $('#estado-telegram').textContent = 'desconectado.';
  $('#testar-telegram').hidden = $('#desligar-telegram').hidden = true;
}

async function salvarTelegram(e) {
  e.preventDefault();
  const token = e.target.elements.token.value.trim();
  if (!token && !(await perguntar('Campo vazio: desligar o robô do Telegram? Os militares com iPhone param de receber.'))) return;
  $('#ok-telegram').textContent = '⏳ conferindo a chave no Telegram…';
  try {
    const r = await api('POST', '/api/admin/telegram', { token });
    e.target.elements.token.value = '';
    $('#ok-telegram').textContent = r.ativo ? `✅ Robô @${r.usuario} ativo. Os militares com iPhone abrem @${r.usuario} no Telegram e mandam o número BM e a senha.` : 'Telegram desligado.';
  } catch (err) {
    $('#ok-telegram').textContent = `❌ ${err.message}`;
  }
}

async function testarPush() {
  if (!militarEdicao) return;
  const b = $('#testar-push');
  b.disabled = true;
  $('#estado-push').textContent = '⏳ enviando e aguardando a confirmação do Google (uns 10 segundos)…';
  try {
    const r = await api('POST', `/api/militares/${militarEdicao.id}/testar-push`);
    $('#estado-push').textContent = r.ok
      ? `✅ ${r.etapa}. Se o celular não mostrou "Teste do Bradou", o bloqueio é no próprio celular (economia de bateria / notificações do app).`
      : `❌ NÃO chegou: ${r.erro}`;
  } catch (err) {
    $('#estado-push').textContent = `❌ ${err.message}`;
  } finally {
    b.disabled = false;
  }
}

async function salvarMilitar(e) {
  e.preventDefault();
  const f = e.target;
  const d = Object.fromEntries(new FormData(f));
  d.ativo = f.elements.ativo.checked;
  if (!d.id) delete d.id;
  if (!d.cpf4) delete d.cpf4;
  try {
    const salvo = await api('POST', '/api/militares', d);
    $('#dlg-militar').close();
    if (aoSalvarMilitar) aoSalvarMilitar(salvo);
  } catch (err) {
    $('#erro-militar').textContent = err.message;
  }
}

async function excluirMilitar() {
  if (!militarEdicao || !await perguntar(`Excluir ${nomeMil(militarEdicao)}? Ele sai de todas as viaturas e perde o acesso.`)) return;
  try {
    await api('DELETE', `/api/militares/${militarEdicao.id}`);
    $('#dlg-militar').close();
  } catch (err) {
    $('#erro-militar').textContent = err.message;
  }
}

async function cadastrarLote(e) {
  e.preventDefault();
  try {
    const r = await api('POST', '/api/militares/importar', { texto: e.target.elements.texto.value });
    $('#erro-lote').textContent = `${r.criados} cadastrado(s), ${r.atualizados} atualizado(s).${r.erros.length ? '\n' + r.erros.join('\n') : ''}`;
    if (!r.erros.length) e.target.elements.texto.value = '';
  } catch (err) {
    $('#erro-lote').textContent = err.message;
  }
}

// ------------------------------------------------------------------ planejamento
// leitura = resposta do servidor ({ periodos: [...], periodoSugerido }); cada período tem
// viaturas [{viaturaId, prefixo, novo, membros:[{militarId,nome,por}], pendentes:[texto]}]
let leitura = null;
let periodoAtual = 0;
let ultimoCorpo = null;
const proposta = () => leitura.periodos[periodoAtual];

function abrirImportar() {
  passoImportar(1);
  $('#arquivo-pdf').value = '';
  $('#texto-planejamento').value = '';
  $('#dlg-importar').showModal();
}

function passoImportar(n) {
  $('#importar-passo1').hidden = n !== 1;
  $('#importar-passo2').hidden = n !== 2;
  $('#importar-carregando').hidden = true;
}

function lerPdf(e) {
  const arq = e.target.files[0];
  if (!arq) return;
  if (arq.size > 15e6) return avisar('PDF muito grande (máx. 15 MB).');
  const leitor = new FileReader();
  leitor.onload = () => lerPlanejamento({ pdfBase64: String(leitor.result).split(',')[1] });
  leitor.readAsDataURL(arq);
}

/** Lê (ou relê, depois de cadastrar alguém) e mostra a proposta. */
async function lerPlanejamento(corpo, manterPeriodo) {
  if (!corpo.pdfBase64 && !String(corpo.texto || '').trim()) return;
  $('#importar-carregando').hidden = false;
  try {
    const r = await api('POST', '/api/planejamento/ler', corpo);
    if (!r.periodos) r.periodos = [{ ...r, rotulo: 'Planejamento' }];
    ultimoCorpo = corpo;
    const anterior = periodoAtual;
    leitura = r;
    periodoAtual = manterPeriodo && anterior < r.periodos.length ? anterior : r.periodoSugerido || 0;
    passoImportar(2);
    desenharProposta();
  } catch (err) {
    $('#importar-carregando').hidden = true;
    avisar(err.message);
  }
}

const horaTxt = (hh) => (hh == null ? '?' : `${String(hh).padStart(2, '0')}h`);

function desenharProposta() {
  const p = proposta();
  const varios = leitura.periodos.length > 1;
  const cadastradas = p.viaturas.filter((v) => v.viaturaId);
  const comGente = cadastradas.filter((v) => v.membros.length);
  const total = new Set(cadastradas.flatMap((v) => v.membros.map((m) => m.militarId))).size;
  const faltamVtr = [...new Set(leitura.periodos.flatMap((x) => x.viaturas.filter((v) => !v.viaturaId).map((v) => v.prefixo)))]; // de todos os períodos
  const faltamMil = p.naoCadastrados || [];
  const nFaltamMil = new Set(leitura.periodos.flatMap((x) => (x.naoCadastrados || []).map((n) => n.texto))).size; // de todos os períodos

  $('#importar-periodos').innerHTML = varios
    ? leitura.periodos
        .map(
          (x, i) => `<button type="button" class="aba-periodo ${i === periodoAtual ? 'ativa' : ''}" data-periodo="${i}">
        ${x.inicio != null && x.fim != null ? `${horaTxt(x.inicio)} às ${horaTxt(x.fim)}` : h(x.rotulo)}${i === leitura.periodoSugerido ? ' <small>AGORA</small>' : ''}</button>`,
        )
        .join('')
    : '';
  const seguintes = leitura.periodos.slice(periodoAtual + 1);
  $('#linha-troca').hidden = !seguintes.length;
  if (seguintes.length) $('#texto-troca').textContent = `Trocar sozinho às ${seguintes.map((x) => horaTxt(x.inicio)).join(', ')} para ${seguintes.length > 1 ? 'os próximos períodos' : 'o próximo período'} deste planejamento`;

  $('#importar-resumo').innerHTML = `<b>${total} militares em ${comGente.length} viaturas.</b> Confira, tire (×) ou acrescente militares antes de aplicar.${
    nFaltamMil || faltamVtr.length ? ` <span class="aviso-txt">Faltam cadastrar: ${[nFaltamMil ? `${nFaltamMil} militar(es)` : '', faltamVtr.length ? `${faltamVtr.length} viatura(s)` : ''].filter(Boolean).join(' e ')} (botões abaixo). Cadastre antes de mexer à mão, porque o PDF é lido de novo.</span>` : ''
  }`;

  const opcoes = (v) =>
    `<select data-add="${v.viaturaId}"><option value="">+ acrescentar…</option>${estado.militares
      .filter((m) => m.ativo !== false && !v.membros.some((x) => x.militarId === m.id))
      .map((m) => `<option value="${m.id}">${h(nomeMil(m))} (${h(m.matricula)})</option>`)
      .join('')}</select>`;
  // viaturas com a mesma guarnição (empilhadas no PDF) aparecem juntas
  const grupos = [];
  for (const v of p.viaturas) {
    const chave = v.membros.map((m) => m.militarId).sort().join(',') + '|' + (v.pendentes || []).join(',');
    const g = v.membros.length || (v.pendentes || []).length ? grupos.find((x) => x.chave === chave) : null;
    if (g) g.vts.push(v);
    else grupos.push({ chave, vts: [v] });
  }
  const fichaPendente = (t) => {
    const nc = faltamMil.find((x) => x.texto === t);
    return `<span class="ficha pendente">${h(t)} <small>sem cadastro</small><button type="button" data-cadastrar-mil="${h(t)}" title="Cadastrar">＋ cadastrar</button></span>`;
  };
  $('#importar-proposta').innerHTML = `
    ${grupos
      .map(({ vts }) => {
        const v = vts[0];
        const cab = vts
          .map((x) => `<span class="prefixo">${h(x.prefixo)}</span>${x.viaturaId ? '' : ` <button type="button" class="btn mini laranja" data-cadastrar-vtr="${h(x.prefixo)}">＋ cadastrar viatura</button>`}`)
          .join('<span class="mais">+</span>');
        const membros = v.membros.length
          ? v.membros.map((m) => `<span class="ficha ${m.manual ? 'manual' : /confira/.test(m.por) ? 'confira' : ''}">${h(m.nome)} <small>${m.manual ? 'manual' : h(m.por)}</small><button type="button" data-tirar="${m.militarId}" aria-label="Tirar">×</button></span>`).join('')
          : '';
        const pend = (v.pendentes || []).map(fichaPendente).join('');
        const algumaCad = vts.some((x) => x.viaturaId);
        return `<div class="prop-vtr ${algumaCad ? '' : 'nao-cad'}" data-grupo="${vts.map((x) => x.viaturaId || '').join(',')}"><div class="cab"><div>${cab}</div>${algumaCad ? opcoes(vts.find((x) => x.viaturaId)) : ''}</div>
          ${vts.length > 1 ? '<p class="dica">mesma guarnição nas viaturas acima (o militar recebe um alarme só)</p>' : ''}
          <div class="fichas">${membros}${pend}${!membros && !pend ? '<i class="dica">ninguém nesta viatura neste período</i>' : ''}</div></div>`;
      })
      .join('')}
    ${nFaltamMil ? `<p><button type="button" class="btn laranja" id="cadastrar-faltam">＋ Cadastrar ${nFaltamMil > 1 ? `os ${nFaltamMil} militares que faltam` : 'o militar que falta'}</button></p>` : ''}
    ${faltamVtr.length ? `<p><button type="button" class="btn laranja" id="cadastrar-todas-vtr">＋ Cadastrar as ${faltamVtr.length} viaturas que faltam</button></p>` : ''}
    ${p.semViatura.length ? `<div class="prop-bloco"><h3>Citados fora das viaturas</h3><ul>${p.semViatura.map((s) => `<li>${h(s.nome)} — ${s.motivo ? h(s.motivo) : 'sem viatura'}</li>`).join('')}</ul></div>` : ''}
    ${p.naoEncontrados.length ? `<div class="prop-bloco"><h3>Números não cadastrados</h3><ul>${p.naoEncontrados.map((n) => `<li><b>${h(n.texto)}</b> — “${h(n.contexto)}”</li>`).join('')}</ul></div>` : ''}
  `;
}

function cliqueProposta(e) {
  const per = e.target.closest('[data-periodo]');
  if (per) {
    periodoAtual = Number(per.dataset.periodo);
    return desenharProposta();
  }
  const b = e.target.closest('button[data-tirar]');
  if (b) {
    const ids = b.closest('.prop-vtr').dataset.grupo.split(',');
    for (const v of proposta().viaturas) if (ids.includes(v.viaturaId || '')) v.membros = v.membros.filter((m) => m.militarId !== b.dataset.tirar);
    return desenharProposta();
  }
  const cm = e.target.closest('[data-cadastrar-mil]');
  if (cm) {
    const nc = (proposta().naoCadastrados || []).find((x) => x.texto === cm.dataset.cadastrarMil) || {};
    return abrirMilitar(null, { posto: postoBonito(nc.posto), nomeGuerra: nc.nomeGuerra || cm.dataset.cadastrarMil }, () => lerPlanejamento(ultimoCorpo, true));
  }
  const cv = e.target.closest('[data-cadastrar-vtr]');
  if (cv) return cadastrarViaturas([cv.dataset.cadastrarVtr]);
  if (e.target.closest('#cadastrar-faltam')) return abrirFaltam();
  if (e.target.closest('#cadastrar-todas-vtr')) return cadastrarViaturas([...new Set(leitura.periodos.flatMap((x) => x.viaturas.filter((v) => !v.viaturaId).map((v) => v.prefixo)))]);
}

const postoBonito = (p) =>
  String(p || '')
    .replace(/\bSUB\s*TEN\b/, 'Subten').replace(/\bSGT\b/, 'Sgt').replace(/\bTEN CEL\b/, 'Ten Cel').replace(/\bTEN\b/, 'Ten').replace(/\bCB\b/, 'Cb').replace(/\bSD\b/, 'Sd')
    .replace(/\bCAP\b/, 'Cap').replace(/\bMAJ\b/, 'Maj').replace(/\bCEL\b/, 'Cel').replace(/\bASP\b/, 'Asp').replace(/\bST\b/, 'Subten');

/** Todos os nomes sem cadastro, de todos os períodos, numa tabela só. */
function abrirFaltam() {
  const vistos = new Map();
  for (const per of leitura.periodos) for (const n of per.naoCadastrados || []) if (!vistos.has(n.texto)) vistos.set(n.texto, n);
  $('#linhas-faltam').innerHTML = [...vistos.values()]
    .map(
      (n) => `<tr><td class="nome-faltam"><b>${h(postoBonito(n.posto))} ${h(n.nomeGuerra)}</b><input type="hidden" name="posto" value="${h(postoBonito(n.posto))}" /><input type="hidden" name="nomeGuerra" value="${h(n.nomeGuerra)}" /></td>
      <td><input name="matricula" inputmode="numeric" autocomplete="off" placeholder="nº bombeiro" /></td><td><input name="cpf4" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000" /></td></tr>`,
    )
    .join('');
  $('#erro-faltam').textContent = '';
  $('#dlg-faltam').showModal();
}

async function salvarFaltam(e) {
  e.preventDefault();
  const linhas = $$('#linhas-faltam tr')
    .map((tr) => Object.fromEntries($$('input', tr).map((i) => [i.name, i.value.trim()])))
    .filter((d) => d.matricula || d.cpf4);
  const incompletas = linhas.filter((d) => !d.matricula || !/^\d{4}$/.test(d.cpf4));
  if (!linhas.length) return ($('#erro-faltam').textContent = 'Preencha ao menos um militar.');
  if (incompletas.length) return ($('#erro-faltam').textContent = `Falta o número ou os 4 números do CPF de: ${incompletas.map((d) => d.nomeGuerra).join(', ')}`);
  try {
    const r = await api('POST', '/api/militares/importar', { militares: linhas });
    if (r.erros.length) {
      $('#erro-faltam').textContent = `${r.criados} cadastrados. Problemas: ${r.erros.join('; ')}`;
      if (!r.criados) return;
    } else $('#dlg-faltam').close();
    await lerPlanejamento(ultimoCorpo, true);
  } catch (err) {
    $('#erro-faltam').textContent = err.message;
  }
}

async function cadastrarViaturas(prefixos) {
  if (!await perguntar(`Cadastrar ${prefixos.length > 1 ? `as viaturas ${prefixos.join(', ')}` : `a viatura ${prefixos[0]}`}?`)) return;
  try {
    for (const prefixo of prefixos) await api('POST', '/api/viaturas', { prefixo });
    await lerPlanejamento(ultimoCorpo, true);
  } catch (err) {
    avisar(err.message);
  }
}

function trocaProposta(e) {
  const s = e.target.closest('select[data-add]');
  if (!s || !s.value) return;
  const m = militarPorId(s.value);
  const ids = s.closest('.prop-vtr').dataset.grupo.split(',');
  for (const v of proposta().viaturas) if (v.viaturaId && ids.includes(v.viaturaId)) v.membros.push({ militarId: m.id, nome: nomeMil(m), por: 'manual', manual: true });
  desenharProposta();
}

const atribuicoesDe = (p) => p.viaturas.filter((v) => v.viaturaId).map((v) => ({ viaturaId: v.viaturaId, membros: v.membros.map((m) => m.militarId) }));

async function aplicarPlanejamento() {
  $('#erro-importar').textContent = '';
  try {
    const p = proposta();
    const atribuicoes = atribuicoesDe(p);
    const limpar = $('#limpar-outras').checked;
    const trocar = !$('#linha-troca').hidden && $('#trocar-sozinho').checked;
    const proximos = trocar ? leitura.periodos.slice(periodoAtual + 1).map((x) => ({ inicio: x.inicio, rotulo: x.rotulo, atribuicoes: atribuicoesDe(x) })) : [];
    const n = new Set(atribuicoes.flatMap((a) => a.membros)).size;
    const pend = (p.naoCadastrados || []).length;
    const msg = [`Aplicar ${leitura.periodos.length > 1 ? `o período ${horaTxt(p.inicio)} às ${horaTxt(p.fim)}` : 'o planejamento'} agora? ${n} militares serão colocados nas viaturas.`];
    if (limpar) msg.push('Quem não está no planejamento sai das viaturas.');
    if (proximos.length) msg.push(`Às ${proximos.map((x) => horaTxt(x.inicio)).join(', ')} troca sozinho para o próximo período.`);
    if (pend) msg.push(`Atenção: ${pend} nome(s) ainda sem cadastro não vão receber o alarme.`);
    if (!await perguntar(msg.join('\n\n'))) return;
    await api('POST', '/api/planejamento/aplicar', { atribuicoes, limparOutras: limpar, rotulo: p.rotulo, proximos });
    $('#dlg-importar').close();
    mostrarAba('viaturas');
  } catch (err) {
    $('#erro-importar').textContent = err.message;
  }
}

async function cancelarTrocas() {
  if (!await perguntar('Cancelar a troca automática de período?')) return;
  await api('POST', '/api/planejamento/cancelar-trocas', {});
}

// ------------------------------------------------------------------ histórico / acessos / ajustes
async function baixarCsv() {
  const r = await fetch('/api/relatorio', { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return avisar('Não foi possível gerar a planilha');
  const url = URL.createObjectURL(await r.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: `bradou-chamados-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const NOMES_APP = { telegram: '✈️ Telegram', painel: 'Central (navegador)', expo: 'App Android', 'ios-sideload': 'App iPhone', 'central-pc': 'Programa do PC' };

async function carregarAcessos() {
  try {
    const lista = await api('GET', '/api/acessos?limite=500');
    $('#lista-acessos').innerHTML = lista.length
      ? `<div class="rolagem"><table class="tabela"><thead><tr><th>Quando</th><th>Número</th><th>Militar</th><th>Onde</th><th>Resultado</th></tr></thead><tbody>${lista
          .map((a) => {
            const m = a.militarId ? militarPorId(a.militarId) : null;
            return `<tr class="${a.ok ? '' : 'falha'}"><td>${dataHora(a.ts)}</td><td>${h(a.matricula)}</td><td>${h(m ? nomeMil(m) : a.nome || '—')}</td><td>${h(NOMES_APP[a.app] || a.app || '')}<br><small>${h(a.ip || '')}</small></td><td>${a.ok ? '✅ entrou' : '❌ ' + h(a.motivo || 'recusado')}${a.ok && a.motivo ? '<br><small>' + h(a.motivo) + '</small>' : ''}</td></tr>`;
          })
          .join('')}</tbody></table></div>`
      : '<p class="vazio">Nenhum acesso registrado.</p>';
  } catch (err) {
    $('#lista-acessos').textContent = err.message;
  }
}

async function salvarConfig(e) {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  try {
    await api('POST', '/api/admin/config', d);
    $('#ok-ajustes').textContent = 'Ajustes salvos.';
  } catch (err) {
    $('#ok-ajustes').textContent = err.message;
  }
}

async function trocarSenha(e) {
  e.preventDefault();
  try {
    await api('POST', '/api/senha', Object.fromEntries(new FormData(e.target)));
    e.target.reset();
    $('#ok-ajustes').textContent = 'Senha do administrador alterada.';
  } catch (err) {
    $('#ok-ajustes').textContent = err.message;
  }
}

setInterval(() => {
  // atualiza só os contadores ("há 1min 20s"), sem redesenhar a lista (não atrapalha cliques)
  for (const el of $$('.tempo[data-desde]')) el.textContent = `há ${duracao(agoraServidor() - Number(el.dataset.desde))}`;
}, 1000);

iniciar();

// ------------------------------------------------------------------ caixas de mensagem
// Janelas da própria página no lugar de confirm()/alert(): no Bradou Central
// (Electron/Windows), depois de uma caixa do sistema o teclado parava de
// escrever nos campos (natureza, complemento) até reiniciar o programa.
function perguntar(texto, { ok = 'OK', cancelar = 'Cancelar' } = {}) {
  return new Promise((resolver) => {
    const dlg = $('#dlg-pergunta');
    $('#texto-pergunta').textContent = texto;
    $('#pergunta-ok').textContent = ok;
    $('#pergunta-cancelar').hidden = !cancelar;
    if (cancelar) $('#pergunta-cancelar').textContent = cancelar;
    dlg.returnValue = '';
    dlg.addEventListener('close', () => resolver(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
    $('#pergunta-ok').focus();
  });
}

function avisar(texto) {
  return perguntar(texto, { cancelar: null });
}

// ------------------------------------------------------------------ unidades e frações
function renderizarUnidades() {
  const lista = estado.unidades || [];
  $('#lista-unidades').innerHTML = lista.length
    ? lista
        .map((u, i) => {
          const n = estado.viaturas.filter((v) => v.unidadeId === u.id).length;
          return `<div class="linha-unidade" data-unidade="${u.id}">
            <span class="nome-unidade"><b>${h(u.nome)}</b> <small>${n} viatura${n === 1 ? '' : 's'}</small></span>
            <span class="acoes-unidade">
              <button class="btn link" type="button" data-mover="-1" ${i === 0 ? 'disabled' : ''} title="Subir">▲</button>
              <button class="btn link" type="button" data-mover="1" ${i === lista.length - 1 ? 'disabled' : ''} title="Descer">▼</button>
              <button class="btn link" type="button" data-nova-vtr>+ viatura</button>
              <button class="btn link" type="button" data-renomear>renomear</button>
              <button class="btn link perigo" type="button" data-excluir-unidade>excluir</button>
            </span></div>`;
        })
        .join('')
    : '<p class="vazio">Nenhuma unidade. Adicione abaixo.</p>';
}

async function acaoUnidade(e) {
  const linha = e.target.closest('[data-unidade]');
  if (!linha) return;
  const id = linha.dataset.unidade;
  const u = (estado.unidades || []).find((x) => x.id === id);
  $('#erro-unidades').textContent = '';
  try {
    if (e.target.closest('[data-nova-vtr]')) {
      $('#dlg-unidades').close();
      return abrirViatura(null, id);
    } else if (e.target.closest('[data-mover]')) {
      await api('POST', `/api/unidades/${id}/mover`, { direcao: Number(e.target.closest('[data-mover]').dataset.mover) });
    } else if (e.target.closest('[data-renomear]')) {
      linha.querySelector('.nome-unidade').innerHTML = `<input class="renomear" value="${h(u.nome)}" maxlength="60" /> <button class="btn laranja pequeno" type="button" data-salvar-nome>Salvar</button>`;
      linha.querySelector('input.renomear').focus();
      return;
    } else if (e.target.closest('[data-salvar-nome]')) {
      await api('POST', '/api/unidades', { id, nome: linha.querySelector('input.renomear').value });
    } else if (e.target.closest('[data-excluir-unidade]')) {
      const n = estado.viaturas.filter((v) => v.unidadeId === id).length;
      if (!(await perguntar(`Excluir ${u.nome}?${n ? ` As ${n} viatura(s) dela ficam “sem unidade” (não são apagadas).` : ''}`))) return;
      await api('DELETE', `/api/unidades/${id}`);
    } else return;
    await carregarEstado();
    renderizarUnidades();
  } catch (err) {
    $('#erro-unidades').textContent = err.message;
  }
}

async function adicionarUnidade() {
  const nome = $('#nova-unidade').value.trim();
  if (!nome) return;
  try {
    await api('POST', '/api/unidades', { nome });
    $('#nova-unidade').value = '';
    $('#erro-unidades').textContent = '';
    await carregarEstado();
    renderizarUnidades();
  } catch (err) {
    $('#erro-unidades').textContent = err.message;
  }
}

// ------------------------------------------------------------------ transferir militares (administrador geral)
async function transferirSelecionados() {
  const destino = $('#destino-transferir').value;
  if (!selecionadosMil.size) return avisar('Marque os militares na lista (caixinha à esquerda).');
  if (!destino) return avisar('Escolha a unidade de destino.');
  const unidadeId = destino === '__sem' ? null : destino;
  const nome = unidadeId ? (estado.unidades || []).find((u) => u.id === unidadeId)?.nome : 'sem lotação';
  if (!(await perguntar(`Transferir ${selecionadosMil.size} militar(es) para ${nome}?`))) return;
  try {
    const r = await api('POST', '/api/militares/transferir', { ids: [...selecionadosMil], unidadeId });
    selecionadosMil.clear();
    await carregarEstado();
    avisar(`${r.transferidos} militar(es) transferido(s) para ${nome}.`);
  } catch (err) {
    avisar(err.message);
  }
}

async function lotacaoPelasGuarnicoes() {
  if (!(await perguntar('Definir a lotação de quem ainda está SEM lotação pela unidade da viatura em que ele está hoje? (Quem já tem lotação não muda.)'))) return;
  try {
    const r = await api('POST', '/api/militares/lotacao-pelas-guarnicoes');
    await carregarEstado();
    avisar(`${r.definidos} militar(es) receberam lotação.`);
  } catch (err) {
    avisar(err.message);
  }
}

// ------------------------------------------------------------------ localização da ocorrência
/** Link para conferir no mapa antes de acionar (o servidor monta os links finais, com o Waze). */
function linkMapa(texto) {
  texto = String(texto || '').trim();
  if (!texto) return '';
  if (/^https?:\/\//i.test(texto)) return texto;
  const m = texto.match(/^\s*(-?\d{1,3}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})\s*$/);
  if (m) return `https://www.google.com/maps/search/?api=1&query=${m[1]},${m[2]}`;
  const c = (estado?.config?.cidadePadrao || '').trim();
  const nome = c.split(/[-,/]/)[0].trim().toLowerCase();
  const busca = c && nome && !texto.toLowerCase().includes(nome) ? `${texto}, ${c}` : texto;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(busca)}`;
}

// ------------------------------------------------------------------ leitura do CAD (F9 no Bradou Central)
/** Chamado pelo Bradou Central com o texto que o Windows leu da janela do CAD. */
window.bradouCad = function (r) {
  const faixa = $('#faixa-cad');
  faixa.hidden = false;
  if (!r?.ok) {
    faixa.className = 'faixa-cad erro';
    faixa.textContent = `Não consegui ler o CAD: ${r?.erro || 'erro desconhecido'}`;
    return;
  }
  const d = window.BradouCad?.lerTextoCad(r.texto);
  if (!d) {
    faixa.className = 'faixa-cad erro';
    faixa.innerHTML = `Não achei a ocorrência na janela do CAD. Clique na viatura empenhada (bolinha amarela) para abrir a localização e a natureza, e aperte F9 de novo.<details><summary>texto lido</summary><pre>${h(r.texto || '')}</pre></details>`;
    return;
  }
  mostrarAba('acionar');
  const f = $('#form-acionar').elements;
  if (d.natureza) $('#natureza').value = d.natureza;
  f.mensagem.value = d.falado;
  f.local.value = d.mapa;
  // abre a unidade da responsabilidade (ex.: ".../6PEL/OESTE" → Pelotão Oeste)
  const resp = (d.responsabilidade || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  for (const u of estado.unidades || []) {
    const chave = u.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/^PELOTAO\s+/, '');
    if (resp && chave.length > 3 && resp.includes(chave)) unidadesAbertas.add(u.id);
  }
  renderizarEscolhaVtr();
  faixa.className = 'faixa-cad ok';
  faixa.innerHTML = `✅ Lido do CAD${d.responsabilidade ? ` (responsabilidade ${h(d.responsabilidade)})` : ''}. Confira a natureza e o endereço, marque as viaturas e aperte ACIONAR.<details><summary>texto lido</summary><pre>${h(r.texto || '')}</pre></details>`;
  $('#natureza').focus();
};

// ------------------------------------------------------------------ mensagem de voz (microfone do PC)
let gravando = null; // { rec, stream, partes, inicio, relogio }
let gravacaoVoz = null; // { base64, duracao, url }
const MAX_VOZ_SEG = 60;

async function alternarGravacao() {
  if (gravando) return pararGravacao();
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return avisar('Este navegador não grava áudio. Use o Bradou Central no PC ou o Chrome/Edge.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    return avisar('Não consegui usar o microfone. Confira se há um microfone ligado e se o Windows permite o acesso (Configurações → Privacidade → Microfone).');
  }
  limparGravacao();
  const rec = new MediaRecorder(stream);
  gravando = { rec, stream, partes: [], inicio: Date.now() };
  rec.ondataavailable = (e) => e.data.size && gravando?.partes.push(e.data);
  rec.onstop = () => finalizarGravacao();
  rec.start(250);
  $('#gravar-voz').textContent = '⏹ Parar';
  gravando.relogio = setInterval(() => {
    const s = (Date.now() - gravando.inicio) / 1000;
    $('#estado-voz').textContent = `🔴 gravando… ${s.toFixed(0)} s (máx. ${MAX_VOZ_SEG} s)`;
    if (s >= MAX_VOZ_SEG) pararGravacao();
  }, 250);
}

function pararGravacao() {
  if (!gravando) return;
  clearInterval(gravando.relogio);
  try { gravando.rec.stop(); } catch { finalizarGravacao(); }
}

async function finalizarGravacao() {
  const g = gravando;
  gravando = null;
  if (!g) return;
  g.stream.getTracks().forEach((t) => t.stop());
  $('#gravar-voz').textContent = '🎙️ Gravar de novo';
  $('#estado-voz').textContent = 'preparando o áudio…';
  try {
    const { wav, duracao } = await paraWav16k(new Blob(g.partes, { type: g.rec.mimeType || 'audio/webm' }));
    if (duracao < 0.5) throw new Error('Gravação curta demais.');
    const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    gravacaoVoz = { base64: base64DeBytes(new Uint8Array(wav)), duracao, url };
    $('#ouvir-voz').src = url;
    $('#ouvir-voz').hidden = false;
    $('#apagar-voz').hidden = false;
    $('#estado-voz').textContent = `✅ gravada (${duracao.toFixed(0)} s). Ouça antes de acionar, se quiser.`;
  } catch (e) {
    limparGravacao();
    $('#estado-voz').textContent = `Não deu certo: ${e.message}`;
  }
}

function limparGravacao() {
  if (gravacaoVoz?.url) URL.revokeObjectURL(gravacaoVoz.url);
  gravacaoVoz = null;
  const a = $('#ouvir-voz');
  if (!a) return;
  a.pause?.();
  a.removeAttribute('src');
  a.hidden = true;
  $('#apagar-voz').hidden = true;
  if (!gravando) {
    $('#estado-voz').textContent = '';
    $('#gravar-voz').textContent = '🎙️ Gravar';
  }
}

/** Converte a gravação do navegador em WAV mono 16 kHz, com volume normalizado (toca em qualquer Android). */
async function paraWav16k(blob) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
  ctx.close();
  const taxa = 16000;
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * taxa)), taxa);
  const src = off.createBufferSource();
  src.buffer = audio;
  src.connect(off.destination);
  src.start();
  const d = (await off.startRendering()).getChannelData(0);
  let pico = 0;
  for (let i = 0; i < d.length; i++) pico = Math.max(pico, Math.abs(d[i]));
  const ganho = pico > 0.001 ? Math.min(0.9 / pico, 8) : 1;
  const wav = new ArrayBuffer(44 + d.length * 2);
  const v = new DataView(wav);
  const txt = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  txt(0, 'RIFF'); v.setUint32(4, 36 + d.length * 2, true); txt(8, 'WAVE'); txt(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, taxa, true);
  v.setUint32(28, taxa * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); txt(36, 'data'); v.setUint32(40, d.length * 2, true);
  for (let i = 0; i < d.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i] * ganho)) * 0x7fff, true);
  return { wav, duracao: d.length / taxa };
}

function base64DeBytes(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ------------------------------------------------------------------ atualização remota do app
async function mostrarAtualizacoesApp() {
  try {
    const l = await api('GET', '/api/admin/atualizacao-app');
    $('#estado-atualizacao-app').innerHTML = l.length
      ? l.map((u) => `Instalada: versão ${h(u.versao)} (gerada em ${h(dataHora(Date.parse(u.criadoEm)))}, enviada por ${h(u.enviadoPor)} em ${h(dataHora(u.enviadoEm))}). Os celulares baixam ao abrir o app.`).join('<br>')
      : 'Nenhuma atualização enviada ainda.';
  } catch (e) {
    $('#estado-atualizacao-app').textContent = e.message;
  }
}

async function enviarAtualizacaoApp(e) {
  e.preventDefault();
  const arq = e.target.elements.arquivo.files[0];
  if (!arq) return avisar('Escolha o arquivo .bradou baixado do GitHub.');
  if (!(await perguntar(`Enviar a atualização "${arq.name}" para todos os celulares Android? Eles vão baixar na próxima vez que abrirem o app.`))) return;
  $('#estado-atualizacao-app').textContent = 'Enviando…';
  try {
    const r = await api('POST', '/api/admin/atualizacao-app', { arquivo: base64DeBytes(new Uint8Array(await arq.arrayBuffer())) });
    e.target.reset();
    await mostrarAtualizacoesApp();
    avisar(`Atualização ${r.versao} instalada no servidor. Os celulares com o app novo vão atualizar sozinhos ao abrir o app.`);
  } catch (err) {
    $('#estado-atualizacao-app').textContent = err.message;
  }
}

// ------------------------------------------------------------------ acionar só alguns militares da viatura
function escolherMilitaresVtr(vid) {
  const v = estado.viaturas.find((x) => x.id === vid);
  if (!v) return;
  const atuais = soMembros.get(vid);
  $('#titulo-militares-vtr').textContent = `${v.prefixo}: acionar só alguns militares`;
  $('#lista-militares-vtr').innerHTML = v.membros
    .map((id) => `<label class="linha"><input type="checkbox" value="${id}"${atuais?.has(id) ? 'checked' : ''} /> ${h(nomeMil(militarPorId(id)))}</label>`)
    .join('');
  const dlg = $('#dlg-militares-vtr');
  if (dlg.open) return;
  dlg.returnValue = '';
  dlg.showModal();
  dlg.addEventListener(
    'close',
    () => {
      if (dlg.returnValue === 'todos') {
        soMembros.delete(vid);
        marcadas.add(vid);
      } else if (dlg.returnValue === 'sim') {
        const ids = $$('#lista-militares-vtr input:checked').map((x) => x.value);
        if (!ids.length) return avisar('Marque pelo menos um militar.');
        if (ids.length === v.membros.length) soMembros.delete(vid);
        else soMembros.set(vid, new Set(ids));
        marcadas.add(vid);
        if (!$('#natureza').value.trim()) $('#natureza').focus();
      }
      renderizarEscolhaVtr();
    },
    { once: true },
  );
}
