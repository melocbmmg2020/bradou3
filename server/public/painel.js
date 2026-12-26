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
    const c = e.target.closest('.vtr');
    if (!c || c.classList.contains('vazia')) return;
    const id = c.dataset.id;
    marcadas.has(id) ? marcadas.delete(id) : marcadas.add(id);
    renderizarEscolhaVtr();
  });
  $('#marcar-todas').addEventListener('click', () => {
    const comGente = estado.viaturas.filter((v) => v.membros.length);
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
    if (c) abrirViatura(c.dataset.vtr);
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
    const c = e.target.closest('[data-mil]');
    if (c) abrirMilitar(c.dataset.mil);
  });
  $('#form-militar').addEventListener('submit', salvarMilitar);
  $('#excluir-militar').addEventListener('click', excluirMilitar);
  $('#testar-push').addEventListener('click', testarPush);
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
  $('#quem').textContent = `${eu.nome || ''} · ${eu.papel === 'admin' ? 'Administrador' : 'CBU / Sub-CBU / Oficial'}`;
  $('#opcao-admin').hidden = eu.papel !== 'admin';
  $('#ajustes').hidden = eu.papel !== 'admin';
  renderizarEscolhaVtr();
  renderizarAndamento();
  renderizarViaturas();
  renderizarMilitares();
  renderizarHistorico();
  renderizarAvisos();
  if (eu.papel === 'admin' && !$('#form-config').dataset.carregado) {
    for (const [k, v] of Object.entries(estado.config)) if ($('#form-config').elements[k]) $('#form-config').elements[k].value = v;
    $('#form-config').dataset.carregado = '1';
    if (estado.config.telegramUsuario) $('#ok-telegram').textContent = `✅ Robô @${estado.config.telegramUsuario} ativo.`;
  }
}

function resumoGu(v) {
  if (!v.membros.length) return '<i>sem militares</i>';
  return v.membros.map((id) => h(nomeMil(militarPorId(id)))).join(', ');
}

function renderizarEscolhaVtr() {
  const emChamado = new Set(estado.ativos.map((a) => a.viaturaId));
  for (const id of [...marcadas]) if (!estado.viaturas.some((v) => v.id === id && v.membros.length)) marcadas.delete(id);
  $('#escolha-vtr').innerHTML = estado.viaturas.length
    ? estado.viaturas
        .map(
          (v) => `<div class="vtr ${marcadas.has(v.id) ? 'marcada' : ''} ${v.membros.length ? '' : 'vazia'} ${emChamado.has(v.id) ? 'em-chamado' : ''}" data-id="${v.id}" role="checkbox" aria-checked="${marcadas.has(v.id)}" tabindex="0">
        <div class="prefixo">${h(v.prefixo)}</div><div class="desc">${h(v.descricao)}</div>
        <div class="gu">${v.membros.length} · ${resumoGu(v)}</div></div>`,
        )
        .join('')
    : '<p class="vazio">Nenhuma viatura cadastrada. Cadastre na aba VIATURAS.</p>';
  atualizarBotaoAcionar();
}

function atualizarBotaoAcionar() {
  const n = marcadas.size;
  const pessoas = estado ? estado.viaturas.filter((v) => marcadas.has(v.id)).reduce((s, v) => s + v.membros.length, 0) : 0;
  $('#btn-acionar').disabled = !n || !$('#natureza').value.trim();
  $('#btn-acionar').textContent = n ? `🚨 ACIONAR ${n} VIATURA${n > 1 ? 'S' : ''} (${pessoas} militares)` : '🚨 ACIONAR';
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
    ${ativo ? `<div class="acoes">${todos ? '' : `<button class="btn azul pequeno" data-acao="realarmar" data-id="${a.id}" type="button">🔔 Reenviar alarme</button>`}<button class="btn cinza pequeno" data-acao="encerrar" data-id="${a.id}" type="button">Encerrar ${h(a.guarnicaoNome)}</button></div>` : ''}
  </div>`;
}

function htmlChamado(g, ativo) {
  const oc = g.oc || {};
  const todos = g.acs.every((a) => a.aPostos.n === a.aPostos.total);
  const alerta = g.acs.some((a) => a.alertas.length);
  return `<article class="cartao ${todos ? 'ok' : alerta ? 'alerta' : ''}">
    <div class="cartao-topo"><div><div class="natureza">${h(oc.natureza)}</div>
      <div class="meta">${h(oc.mensagem || '')}</div>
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
  $('#lista-viaturas').innerHTML = estado.viaturas.length
    ? estado.viaturas
        .map(
          (v) => `<article class="cartao vtr-lista" data-vtr="${v.id}" role="button" tabindex="0">
        <div class="cartao-topo"><div><span class="natureza">${h(v.prefixo)}</span> <span class="meta">${h(v.descricao)}</span></div>
        <button class="btn laranja pequeno" type="button">Editar guarnição</button></div>
        <ul class="membros">${v.membros.length ? v.membros.map((id) => `<li>${h(nomeMil(militarPorId(id)))} ${iconeApp(militarPorId(id))}</li>`).join('') : '<li><i>Sem militares — não pode ser acionada</i></li>'}</ul>
        ${v.atualizadoEm ? `<div class="meta">Alterada ${dataHora(v.atualizadoEm)}${v.atualizadoPor ? ' por ' + h(v.atualizadoPor) : ''}</div>` : ''}
      </article>`,
        )
        .join('')
    : '<p class="vazio">Nenhuma viatura. Toque em “+ Nova viatura”.</p>';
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
  const lista = estado.militares.filter((m) => !q || `${m.nome} ${m.nomeGuerra} ${m.matricula} ${m.posto}`.toLowerCase().includes(q));
  $('#lista-militares').innerHTML = lista.length
    ? `<div class="rolagem"><table class="tabela"><thead><tr><th>Militar</th><th>Número</th><th>Viatura</th><th>App</th><th>Acesso</th></tr></thead><tbody>${lista
        .map((m) => {
          const vs = viaturasDe(m.id);
          return `<tr data-mil="${m.id}" role="button"><td><b>${h(nomeMil(m))}</b><br><small>${h(m.nome)}</small></td><td>${h(m.matricula)}</td><td>${vs.length ? vs.map((v) => h(v.prefixo)).join(' + ') : '—'}</td><td>${iconeApp(m)}</td>
          <td><span class="etiqueta ${m.papel}">${m.papel === 'cbu' ? 'CBU/Oficial' : m.papel === 'admin' ? 'Admin' : 'Militar'}</span>${m.ativo === false ? ' <span class="etiqueta inativo">inativo</span>' : ''}</td></tr>`;
        })
        .join('')}</tbody></table></div><p class="dica">📱 app instalado · 📱⚠️ o último push não chegou (toque para ver) · ✈️ conectado pelo Telegram · ⚪ ainda não entrou no app · 📵 iPhone sem conexão. Toque no militar para editar.</p>`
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
function confirmarAcionamento(e) {
  e.preventDefault();
  const natureza = $('#natureza').value.trim();
  const mensagem = $('#form-acionar').elements.mensagem.value.trim();
  const vts = estado.viaturas.filter((v) => marcadas.has(v.id));
  if (!natureza || !vts.length) return;
  const ocupadas = vts.filter((v) => estado.ativos.some((a) => a.viaturaId === v.id));
  $('#resumo-acionar').innerHTML = `<div class="resumo-natureza">${h(natureza)}</div>${mensagem ? `<p>${h(mensagem)}</p>` : ''}
    ${vts.map((v) => `<div class="resumo-vtr"><b>${h(v.prefixo)}</b>: ${resumoGu(v)}</div>`).join('')}
    ${ocupadas.length ? `<p class="erro">Atenção: ${ocupadas.map((v) => h(v.prefixo)).join(', ')} já ${ocupadas.length > 1 ? 'estão' : 'está'} em outro chamado.</p>` : ''}
    <p class="dica">O alarme toca no volume máximo, com a natureza falada, flash e tela piscando, até cada militar tocar em A POSTOS.</p>`;
  const dlg = $('#dlg-confirmar');
  dlg.returnValue = '';
  dlg.showModal();
  dlg.addEventListener(
    'close',
    async () => {
      if (dlg.returnValue !== 'sim') return;
      $('#erro-acionar').textContent = '';
      try {
        await api('POST', '/api/chamados', { natureza, mensagem, viaturaIds: vts.map((v) => v.id) });
        marcadas.clear();
        $('#form-acionar').reset();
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

function abrirViatura(id) {
  viaturaEdicao = id ? estado.viaturas.find((v) => v.id === id) : null;
  const f = $('#form-viatura');
  f.reset();
  f.elements.id.value = viaturaEdicao?.id || '';
  f.elements.prefixo.value = viaturaEdicao?.prefixo || '';
  f.elements.descricao.value = viaturaEdicao?.descricao || '';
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
    await api('POST', '/api/viaturas', { id: f.elements.id.value || undefined, prefixo: f.elements.prefixo.value, descricao: f.elements.descricao.value, membros: [...membrosEdicao] });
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
  f.elements.ativo.checked = militarEdicao ? militarEdicao.ativo !== false : true;
  f.elements.cpf4.required = !militarEdicao;
  f.elements.cpf4.placeholder = militarEdicao ? '•••• (em branco mantém)' : '0000';
  $('#titulo-militar').textContent = militarEdicao ? nomeMil(militarEdicao) : 'Novo militar';
  $('#excluir-militar').hidden = !militarEdicao;
  const bloqueado = militarEdicao && militarEdicao.editavel === false;
  $$('input, select, button[type=submit]', f).forEach((el) => (el.disabled = bloqueado && el.name !== 'id'));
  $('#erro-militar').textContent = bloqueado ? 'Só o administrador altera administradores.' : '';
  // promover / rebaixar é só com o administrador
  if (!bloqueado && estado.eu.papel !== 'admin') f.elements.papel.disabled = true;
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
