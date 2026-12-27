'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Store } = require('../src/store');
const { Servico } = require('../src/servico');
const { criarApp } = require('../src/index');
const auth = require('../src/auth');

/** Servidor de teste com 1 administrador; o resto é criado pela própria API. */
function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-ch-'));
  const store = new Store(path.join(dir, 'db.json'));
  let agora = 1_000_000;
  const enviados = [];
  const sv = new Servico(store, { agora: () => agora, enviarPush: (m) => enviados.push(...m) });
  store.upsert('militares', { id: 'adm', matricula: 'admin', nome: 'Administrador', papel: 'admin', ativo: true, senhaHash: auth.hashSenha('senha-forte-123') });
  const srv = http.createServer(criarApp({ store, servico: sv }).tratar).listen(0);
  const base = `http://localhost:${srv.address().port}`;
  const chamar = async (metodo, rota, corpo, token) => {
    const r = await fetch(base + rota, { method: metodo, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
    const j = await r.json().catch(() => null);
    return { status: r.status, j };
  };
  const entrar = async (matricula, senha) => (await chamar('POST', '/api/login', { matricula, senha })).j.token;
  return { store, sv, enviados, chamar, entrar, avancar: (ms) => (agora += ms), fim: () => (srv.close(), clearInterval(store.timer), fs.rmSync(dir, { recursive: true, force: true })) };
}

async function preparar(c) {
  const adm = await c.entrar('admin', 'senha-forte-123');
  const cad = async (dados) => (await c.chamar('POST', '/api/militares', dados, adm)).j.militar;
  const sede = c.store.db.unidades[0].id;
  const cbu = await cad({ matricula: '111.111-1', nome: 'Carlos CBU', nomeGuerra: 'CARLOS', posto: '2º Sgt', cpf4: '1111', papel: 'cbu', unidadeId: sede });
  const a = await cad({ matricula: '1234567', nome: 'José Silva', nomeGuerra: 'SILVA', posto: 'Cb', cpf4: '0123' });
  const b = await cad({ matricula: '2345678', nome: 'Ana Souza', nomeGuerra: 'SOUZA', posto: 'Sd', cpf4: '0456' });
  const d = await cad({ matricula: '3456789', nome: 'Rui Pereira', nomeGuerra: 'PEREIRA', posto: 'Sd', cpf4: '0789' });
  const tCbu = await c.entrar('111.111-1', '1111');
  const v1 = (await c.chamar('POST', '/api/viaturas', { prefixo: 'abt-01', descricao: 'Auto Bomba Tanque', unidadeId: sede, membros: [a.id, b.id] }, adm)).j;
  const v2 = (await c.chamar('POST', '/api/viaturas', { prefixo: 'UR-02', unidadeId: sede, membros: [d.id] }, adm)).j;
  return { adm, cbu, a, b, d, tCbu, v1, v2, sede, cad };
}

test('login com número de bombeiro + 4 primeiros do CPF; CPF nunca é guardado', async () => {
  const c = montar();
  const p = await preparar(c);
  assert.equal(p.v1.prefixo, 'ABT-01');
  const ok = await c.chamar('POST', '/api/login', { matricula: '1234567', senha: '0123' });
  assert.equal(ok.status, 200);
  assert.equal(ok.j.militar.papel, 'sentinela', 'cabos e soldados entram como sentinela');
  assert.equal(ok.j.militar.senhaHash, undefined);
  const guardado = JSON.stringify(c.store.db.militares.find((m) => m.matricula === '1234567'));
  assert.ok(!guardado.includes('"0123"'), 'os dígitos do CPF não ficam no banco');
  assert.equal((await c.chamar('POST', '/api/login', { matricula: '1234567', senha: '9999' })).status, 401);
  assert.equal((await c.chamar('GET', '/api/acessos', null, p.tCbu)).status, 403, 'ACESSOS é do administrador geral');
  const acessos = (await c.chamar('GET', '/api/acessos', null, p.adm)).j;
  assert.ok(acessos.some((x) => x.matricula === '1234567' && x.ok));
  assert.ok(acessos.some((x) => x.matricula === '1234567' && !x.ok && x.motivo === 'senha errada'));
  c.fim();
});

test('5 senhas erradas bloqueiam a conta; o CBU redefine e libera', async () => {
  const c = montar();
  const p = await preparar(c);
  for (let i = 0; i < 5; i++) assert.equal((await c.chamar('POST', '/api/login', { matricula: '2345678', senha: '0000' })).status, 401);
  const bloq = await c.chamar('POST', '/api/login', { matricula: '2345678', senha: '0456' });
  assert.equal(bloq.status, 429, 'mesmo a senha certa é recusada durante o bloqueio');
  assert.match(bloq.j.erro, /bloqueado/);
  await c.chamar('POST', '/api/militares', { id: p.b.id, cpf4: '0456' }, p.adm); // redefinir
  assert.equal((await c.chamar('POST', '/api/login', { matricula: '2345678', senha: '0456' })).status, 200);
  c.fim();
});

test('permissões: militar não aciona nem cadastra; CBU não cria administrador', async () => {
  const c = montar();
  const p = await preparar(c);
  await p.cad({ matricula: '7777777', nome: 'Ivo Melo', nomeGuerra: 'IVO', posto: '2º Sgt', cpf4: '0777' });
  const tM = await c.entrar('7777777', '0777');
  assert.equal((await c.chamar('POST', '/api/chamados', { natureza: 'Teste', viaturaIds: [p.v1.id] }, tM)).status, 403);
  assert.equal((await c.chamar('POST', '/api/militares', { matricula: '9', nome: 'X', cpf4: '1234' }, tM)).status, 403);
  assert.equal((await c.chamar('GET', '/api/central/estado', null, tM)).status, 403);
  // sentinela sem lotação ainda não aciona
  const tA = await c.entrar('1234567', '0123');
  const semLot = await c.chamar('POST', '/api/chamados', { natureza: 'Teste', viaturaIds: [p.v1.id] }, tA);
  assert.equal(semLot.status, 403);
  assert.match(semLot.j.erro, /lotação/);
  // cadastro de militares é do administrador geral
  assert.equal((await c.chamar('POST', '/api/militares', { matricula: '9', nome: 'X Y', cpf4: '1234' }, p.tCbu)).status, 403);
  assert.equal((await c.chamar('POST', '/api/militares', { matricula: '1234567', nome: 'Dup', cpf4: '1234' }, p.adm)).status, 400, 'número repetido');
  assert.equal((await c.chamar('POST', '/api/militares', { matricula: '8', nome: 'Sem CPF' }, p.adm)).status, 400, 'CPF obrigatório');
  c.fim();
});

test('guarnição compartilhada (UR + ASL): um alarme só e um A POSTOS vale para as duas', async () => {
  const c = montar();
  const p = await preparar(c);
  // A passa a estar nas duas viaturas; com exclusivo=true sairia da outra
  await c.chamar('POST', `/api/viaturas/${p.v2.id}/membros`, { membros: [p.d.id, p.a.id] }, p.tCbu);
  let e = (await c.chamar('GET', '/api/central/estado', null, p.tCbu)).j;
  assert.deepEqual(e.viaturas.find((v) => v.prefixo === 'ABT-01').membros.sort(), [p.a.id, p.b.id].sort());
  assert.deepEqual(e.viaturas.find((v) => v.prefixo === 'UR-02').membros.sort(), [p.d.id, p.a.id].sort());

  const tA = await c.entrar('1234567', '0123');
  await c.chamar('POST', '/api/push-token', { token: 'ExponentPushToken[a]' }, tA);
  const r = await c.chamar('POST', '/api/chamados', { natureza: 'Salvamento', viaturaIds: [p.v1.id, p.v2.id] }, p.tCbu);
  const alarmesA = c.enviados.filter((m) => m.data.tipo === 'ACIONAMENTO' && m.to === 'ExponentPushToken[a]');
  assert.equal(alarmesA.length, 1, 'um alarme só para quem está nas duas viaturas');
  assert.equal(alarmesA[0].data.guarnicao, 'ABT-01 + UR-02');
  await c.chamar('POST', `/api/acionamentos/${r.j.acionamentos[0].id}/ciencia`, {}, tA);
  e = (await c.chamar('GET', '/api/central/estado', null, p.tCbu)).j;
  for (const ac of e.ativos) assert.ok(ac.membrosDetalhe.find((m) => m.id === p.a.id).ciente, `A POSTOS de A vale para ${ac.guarnicaoNome}`);

  // exclusivo: tira das outras
  await c.chamar('POST', `/api/viaturas/${p.v2.id}/membros`, { membros: [p.d.id, p.a.id], exclusivo: true }, p.tCbu);
  e = (await c.chamar('GET', '/api/central/estado', null, p.tCbu)).j;
  assert.deepEqual(e.viaturas.find((v) => v.prefixo === 'ABT-01').membros, [p.b.id]);
  c.fim();
});

test('chamado para várias viaturas, A POSTOS de cada um e TODOS A POSTOS', async () => {
  const c = montar();
  const p = await preparar(c);
  // aparelhos com push
  const tA = await c.entrar('1234567', '0123');
  const tB = await c.entrar('2345678', '0456');
  const tD = await c.entrar('3456789', '0789');
  for (const [t, n] of [[tA, 'a'], [tB, 'b'], [tD, 'd'], [p.tCbu, 'cbu']]) await c.chamar('POST', '/api/push-token', { token: `ExponentPushToken[${n}]` }, t);

  assert.equal((await c.chamar('POST', '/api/chamados', { natureza: '', viaturaIds: [p.v1.id] }, p.tCbu)).status, 400, 'natureza obrigatória');
  const r = await c.chamar('POST', '/api/chamados', { natureza: 'Incêndio em edificação', mensagem: 'Rua A, 100', viaturaIds: [p.v1.id, p.v2.id] }, p.tCbu);
  assert.equal(r.status, 200);
  assert.equal(r.j.acionamentos.length, 2);
  const alarmes = c.enviados.filter((m) => m.data.tipo === 'ACIONAMENTO');
  assert.deepEqual(alarmes.map((m) => m.to).sort(), ['ExponentPushToken[a]', 'ExponentPushToken[b]', 'ExponentPushToken[d]']);
  assert.equal(alarmes[0].data.natureza, 'Incêndio em edificação');
  assert.equal(alarmes[0].data.mensagem, 'Rua A, 100');

  // o app do militar vê o chamado e a lista de quem está a postos
  const eA = (await c.chamar('GET', '/api/me/estado', null, tA)).j;
  assert.equal(eA.ativos.length, 1);
  assert.equal(eA.ativos[0].guarnicaoNome, 'ABT-01');
  assert.deepEqual(eA.ativos[0].aPostos, { n: 0, total: 2 });
  const acAbt = eA.ativos[0].id;

  // quem não é da viatura não pode dar A POSTOS nela
  assert.equal((await c.chamar('POST', `/api/acionamentos/${acAbt}/ciencia`, null, tD)).status, 403);

  // realarme a cada 40 s só para quem não respondeu
  await c.chamar('POST', `/api/acionamentos/${acAbt}/ciencia`, null, tA);
  c.enviados.length = 0;
  c.avancar(41_000);
  c.sv.tick();
  assert.deepEqual(c.enviados.filter((m) => m.data.tipo === 'ACIONAMENTO').map((m) => m.to).sort(), ['ExponentPushToken[b]', 'ExponentPushToken[d]']);

  c.enviados.length = 0;
  const fim = (await c.chamar('POST', `/api/acionamentos/${acAbt}/ciencia`, null, tB)).j;
  assert.equal(fim.status, 'A_POSTOS');
  assert.deepEqual(fim.aPostos, { n: 2, total: 2 });
  assert.ok(fim.membrosDetalhe.every((m) => m.ciente));
  const avisos = c.enviados.filter((m) => m.data.tipo === 'A_POSTOS');
  assert.deepEqual(avisos.map((m) => m.to).sort(), ['ExponentPushToken[a]', 'ExponentPushToken[b]', 'ExponentPushToken[cbu]'], 'guarnição e quem acionou recebem TODOS A POSTOS');
  assert.match(avisos[0].title, /TODOS A POSTOS \(2\/2\)/);

  // repetir A POSTOS não duplica
  await c.chamar('POST', `/api/acionamentos/${acAbt}/ciencia`, null, tB);
  assert.equal(c.store.acionamento(acAbt).eventos.filter((e) => e.tipo === 'TODOS_A_POSTOS').length, 1);

  // encerrar
  const acUr = r.j.acionamentos.find((a) => a.guarnicaoNome === 'UR-02').id;
  await c.chamar('POST', `/api/acionamentos/${acUr}/encerrar`, null, p.tCbu);
  const eD = (await c.chamar('GET', '/api/me/estado', null, tD)).j;
  assert.equal(eD.ativos.length, 0);
  c.fim();
});

test('chamado se encerra sozinho depois do tempo configurado', async () => {
  const c = montar();
  const p = await preparar(c);
  await c.chamar('POST', '/api/chamados', { natureza: 'Resgate', viaturaIds: [p.v2.id] }, p.tCbu);
  c.avancar(121 * 60000);
  c.sv.tick();
  assert.equal(c.store.acionamentosAtivos().length, 0);
  c.fim();
});

test('importar planejamento: ler texto e aplicar com ajuste manual', async () => {
  const c = montar();
  const p = await preparar(c);
  const prop = (await c.chamar('POST', '/api/planejamento/ler', { texto: 'ABT-01\nSd PEREIRA\nUR-02: Cb 123.456-7' }, p.tCbu)).j;
  const abt = prop.viaturas.find((v) => v.prefixo === 'ABT-01');
  assert.deepEqual(abt.membros.map((m) => m.militarId), [p.d.id]);
  // o CBU acrescenta SOUZA manualmente antes de aplicar
  const atribuicoes = prop.viaturas.map((v) => ({ viaturaId: v.viaturaId, membros: v.membros.map((m) => m.militarId).concat(v.prefixo === 'ABT-01' ? [p.b.id] : []) }));
  await c.chamar('POST', '/api/planejamento/aplicar', { atribuicoes, limparOutras: true }, p.tCbu);
  const e = (await c.chamar('GET', '/api/central/estado', null, p.tCbu)).j;
  assert.deepEqual(e.viaturas.find((v) => v.prefixo === 'ABT-01').membros.sort(), [p.d.id, p.b.id].sort());
  assert.deepEqual(e.viaturas.find((v) => v.prefixo === 'UR-02').membros, [p.a.id]);
  assert.ok(e.ultimoPlanejamento);
  // arquivo que não é PDF
  assert.equal((await c.chamar('POST', '/api/planejamento/ler', { pdfBase64: Buffer.from('oi').toString('base64') }, p.tCbu)).status, 400);
  c.fim();
});

test('importar militares em lote (planilha copiada)', async () => {
  const c = montar();
  const p = await preparar(c);
  const texto = 'numero;nome;guerra;posto;cpf4;papel\n4444444;Lia Lima;LIMA;Sd;0444\n5555555;João Andrade;ANDRADE;1º Ten;0555;oficial\n6666666;Sem Senha;SEM;Sd;';
  assert.equal((await c.chamar('POST', '/api/militares/importar', { texto }, p.tCbu)).status, 403, 'só o administrador geral importa');
  const r = (await c.chamar('POST', '/api/militares/importar', { texto }, p.adm)).j;
  assert.equal(r.criados, 2);
  assert.equal(r.erros.length, 1);
  assert.equal(c.store.militarPorMatricula('4444444').papel, 'sentinela', 'soldado entra como sentinela');
  assert.equal((await c.chamar('POST', '/api/login', { matricula: '4444444', senha: '0444' })).status, 200);
  // o administrador importa promovendo (oficial = administrador; sub-CBU = cbu)
  const r2 = (await c.chamar('POST', '/api/militares/importar', { texto: '5555555;João Andrade;ANDRADE;1º Ten;;admin\n4444444;Lia Lima;LIMA;Sd;;cbu' }, p.adm)).j;
  assert.equal(r2.atualizados, 2);
  assert.equal(c.store.militarPorMatricula('5555555').papel, 'admin');
  assert.equal(c.store.militarPorMatricula('4444444').papel, 'cbu');
  // CBU não rebaixa nem promove pela tela
  const lia = c.store.militarPorMatricula('4444444');
  assert.equal((await c.chamar('POST', '/api/militares', { id: p.a.id, papel: 'cbu' }, p.tCbu)).status, 403);
  assert.equal((await c.chamar('POST', '/api/militares', { id: lia.id, papel: 'militar' }, p.tCbu)).status, 403);
  c.fim();
});

test('migra banco antigo: guarnições viram viaturas e despachante vira CBU', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-mig-'));
  const arq = path.join(dir, 'db.json');
  fs.writeFileSync(arq, JSON.stringify({ militares: [{ id: 'x', matricula: '1', papel: 'despachante', emServico: true }], guarnicoes: [{ id: 'g', nome: 'ABT-01', viatura: '', membros: ['x'] }], quarteis: [{ id: 'q' }], posicoes: { x: {} }, trilhas: {} }));
  const s = new Store(arq);
  assert.equal(s.db.viaturas[0].prefixo, 'ABT-01');
  assert.deepEqual(s.db.viaturas[0].membros, ['x']);
  assert.equal(s.db.militares[0].papel, 'cbu');
  assert.equal(s.db.posicoes, undefined);
  clearInterval(s.timer);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('planejamento com dois períodos: troca sozinha na hora marcada', async () => {
  const c = montar();
  const p = await preparar(c);
  // agora = 1.000.000 ms (01/01/1970 21h em Brasília); próximo período começa às 8h
  const r = await c.chamar('POST', '/api/planejamento/aplicar', {
    rotulo: 'Até às 20h',
    atribuicoes: [{ viaturaId: p.v1.id, membros: [p.a.id] }],
    limparOutras: true,
    proximos: [{ inicio: 8, rotulo: 'Das 08h às 20h', atribuicoes: [{ viaturaId: p.v1.id, membros: [p.b.id] }, { viaturaId: p.v2.id, membros: [p.d.id] }] }],
  }, p.tCbu);
  assert.equal(r.status, 200);
  let e = (await c.chamar('GET', '/api/central/estado', null, p.tCbu)).j;
  assert.equal(e.trocasPlanejamento.length, 1);
  assert.deepEqual(e.viaturas.find((v) => v.id === p.v1.id).membros, [p.a.id]);
  assert.deepEqual(e.viaturas.find((v) => v.id === p.v2.id).membros, [], 'limparOutras esvazia as demais');

  c.avancar(10 * 3600_000); // 07h: ainda não
  c.sv.tick();
  e = (await c.chamar('GET', '/api/central/estado', null, p.tCbu)).j;
  assert.deepEqual(e.viaturas.find((v) => v.id === p.v1.id).membros, [p.a.id]);

  c.avancar(1 * 3600_000); // 08h: troca
  c.sv.tick();
  e = (await c.chamar('GET', '/api/central/estado', null, p.tCbu)).j;
  assert.deepEqual(e.viaturas.find((v) => v.id === p.v1.id).membros, [p.b.id]);
  assert.deepEqual(e.viaturas.find((v) => v.id === p.v2.id).membros, [p.d.id]);
  assert.equal(e.trocasPlanejamento.length, 0);
  assert.match(e.ultimoPlanejamento.por, /troca automática/);
  c.fim();
});
