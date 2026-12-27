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

/** Acessos por unidade: sentinela, CBU, COBOM e administrador geral. */
async function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-ac-'));
  const store = new Store(path.join(dir, 'db.json'));
  const sv = new Servico(store, { agora: () => 1_000_000, enviarPush: async () => [] });
  store.upsert('militares', { id: 'adm', matricula: 'admin', nome: 'Administrador', papel: 'admin', ativo: true, senhaHash: auth.hashSenha('senha-forte-123') });
  const srv = http.createServer(criarApp({ store, servico: sv }).tratar).listen(0);
  const base = `http://localhost:${srv.address().port}`;
  const chamar = async (metodo, rota, corpo, token) => {
    const r = await fetch(base + rota, { method: metodo, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
    return { status: r.status, j: await r.json().catch(() => null) };
  };
  const entrar = async (m, s) => (await chamar('POST', '/api/login', { matricula: m, senha: s })).j.token;
  const adm = await entrar('admin', 'senha-forte-123');
  const [sede, oeste] = store.db.unidades.map((u) => u.id);
  const cad = async (d) => (await chamar('POST', '/api/militares', d, adm)).j.militar;
  const sdSede = await cad({ matricula: '101', nome: 'Sd Sede', posto: 'Sd', cpf4: '1010', unidadeId: sede });
  const sdOeste = await cad({ matricula: '102', nome: 'Sd Oeste', posto: 'Sd', cpf4: '1020', unidadeId: oeste });
  await cad({ matricula: '103', nome: 'Sgt CBU', posto: '2º Sgt', cpf4: '1030', papel: 'cbu', unidadeId: sede });
  await cad({ matricula: '104', nome: 'Op COBOM', posto: '3º Sgt', cpf4: '1040', papel: 'cobom' });
  const vSede = (await chamar('POST', '/api/viaturas', { prefixo: 'ABT 1', unidadeId: sede, membros: [sdSede.id] }, adm)).j;
  const vOeste = (await chamar('POST', '/api/viaturas', { prefixo: 'UR 2', unidadeId: oeste, membros: [sdOeste.id] }, adm)).j;
  return { store, chamar, entrar, adm, sede, oeste, sdSede, sdOeste, vSede, vOeste, fim: () => (srv.close(), clearInterval(store.timer), fs.rmSync(dir, { recursive: true, force: true })) };
}

test('acessos: sentinela e CBU acionam só a própria unidade; COBOM e administrador acionam todas', async () => {
  const c = await montar();
  const acionar = (t, ids) => c.chamar('POST', '/api/chamados', { natureza: 'Teste', viaturaIds: ids }, t);
  const tSdSede = await c.entrar('101', '1010');
  const tSdOeste = await c.entrar('102', '1020');
  const tCbu = await c.entrar('103', '1030');
  const tCobom = await c.entrar('104', '1040');

  assert.equal((await acionar(tSdSede, [c.vSede.id])).status, 200, 'sentinela da Sede aciona a Sede');
  assert.equal((await acionar(tSdSede, [c.vOeste.id])).status, 403, 'mas não o Pelotão Oeste');
  assert.equal((await acionar(tSdOeste, [c.vOeste.id])).status, 200, 'sentinela do Oeste aciona o Oeste');
  assert.equal((await acionar(tCbu, [c.vOeste.id])).status, 403, 'CBU da Sede não aciona o Oeste');
  assert.equal((await acionar(tCobom, [c.vSede.id, c.vOeste.id])).status, 200, 'COBOM aciona qualquer unidade');
  assert.equal((await acionar(c.adm, [c.vSede.id, c.vOeste.id])).status, 200, 'administrador aciona qualquer unidade');

  // a central só mostra como acionáveis as viaturas permitidas
  const e = (await c.chamar('GET', '/api/central/estado', null, tSdOeste)).j;
  assert.deepEqual(e.viaturas.filter((v) => v.podeAcionar).map((v) => v.prefixo), ['UR 2']);
  // encerrar / reenviar também respeita a unidade
  const ac = c.store.db.acionamentos.find((a) => a.viaturaId === c.vSede.id && !a.encerradoEm);
  assert.equal((await c.chamar('POST', `/api/acionamentos/${ac.id}/encerrar`, {}, tSdOeste)).status, 403);
  assert.equal((await c.chamar('POST', `/api/acionamentos/${ac.id}/encerrar`, {}, tSdSede)).status, 200);
  c.fim();
});

test('acessos: CBU monta guarnição só da própria unidade; só o administrador transfere e cadastra', async () => {
  const c = await montar();
  const tCbu = await c.entrar('103', '1030');
  const tCobom = await c.entrar('104', '1040');
  assert.equal((await c.chamar('POST', `/api/viaturas/${c.vSede.id}/membros`, { membros: [c.sdSede.id, c.sdOeste.id] }, tCbu)).status, 200);
  assert.equal((await c.chamar('POST', `/api/viaturas/${c.vOeste.id}/membros`, { membros: [] }, tCbu)).status, 403);
  // COBOM expande o sistema: nova unidade, viatura nela com guarnição, e aciona
  const nova = (await c.chamar('POST', '/api/unidades', { nome: 'Pelotão Norte' }, tCobom)).j;
  assert.equal(nova.nome, 'Pelotão Norte');
  const vNova = (await c.chamar('POST', '/api/viaturas', { prefixo: 'ABT 9999', unidadeId: nova.id, membros: [c.sdOeste.id] }, tCobom)).j;
  assert.equal(vNova.unidadeId, nova.id);
  assert.equal((await c.chamar('POST', '/api/chamados', { natureza: 'T', viaturaIds: [vNova.id] }, tCobom)).status, 200);
  assert.equal((await c.chamar('POST', '/api/militares/transferir', { ids: [c.sdOeste.id], unidadeId: nova.id }, tCobom)).status, 403, 'COBOM não transfere militares');
  assert.equal((await c.chamar('POST', '/api/militares', { id: c.sdOeste.id, papel: 'cbu' }, tCobom)).status, 403, 'COBOM não promove');
  assert.equal((await c.chamar('POST', '/api/viaturas', { id: c.vSede.id, unidadeId: c.oeste }, tCbu)).j.unidadeId, c.sede, 'CBU não muda a viatura de unidade');
  assert.equal((await c.chamar('POST', '/api/viaturas', { prefixo: 'NOVA 9' }, tCbu)).status, 403);
  assert.equal((await c.chamar('POST', '/api/militares/transferir', { ids: [c.sdSede.id], unidadeId: c.oeste }, tCbu)).status, 403);
  assert.equal((await c.chamar('POST', '/api/unidades', { nome: 'Pelotão Norte' }, tCbu)).status, 403);

  // administrador transfere: o soldado passa a acionar o Oeste
  assert.equal((await c.chamar('POST', '/api/militares/transferir', { ids: [c.sdSede.id], unidadeId: c.oeste }, c.adm)).j.transferidos, 1);
  const t = await c.entrar('101', '1010');
  assert.equal((await c.chamar('POST', '/api/chamados', { natureza: 'T', viaturaIds: [c.vOeste.id] }, t)).status, 200);
  assert.equal((await c.chamar('POST', '/api/unidades', { nome: 'Pelotão Leste' }, c.adm)).status, 200);

  // planejamento do CBU: só as viaturas da Sede mudam; as outras são ignoradas
  const r = await c.chamar('POST', '/api/planejamento/aplicar', { atribuicoes: [{ viaturaId: c.vSede.id, membros: [] }, { viaturaId: c.vOeste.id, membros: [] }], limparOutras: true }, tCbu);
  assert.equal(r.status, 200);
  assert.deepEqual(r.j.ignoradas, ['UR 2']);
  assert.equal(c.store.viatura(c.vOeste.id).membros.length, 1, 'a guarnição do Oeste continua');
  c.fim();
});

test('acessos: lotação pelas guarnições atuais e migração dos cabos e soldados', async () => {
  const c = await montar();
  const sem = (await c.chamar('POST', '/api/militares', { matricula: '105', nome: 'Cb Novo', posto: 'Cb', cpf4: '1050' }, c.adm)).j.militar;
  assert.equal(sem.papel, 'sentinela');
  await c.chamar('POST', `/api/viaturas/${c.vOeste.id}/membros`, { membros: [c.sdOeste.id, sem.id] }, c.adm);
  assert.equal((await c.chamar('POST', '/api/militares/lotacao-pelas-guarnicoes', {}, c.adm)).j.definidos, 1);
  assert.equal(c.store.militar(sem.id).unidadeId, c.oeste);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-mig2-'));
  const arq = path.join(dir, 'db.json');
  fs.writeFileSync(arq, JSON.stringify({ militares: [{ id: 'a', posto: 'Sd', papel: 'militar' }, { id: 'b', posto: '1º Sgt', papel: 'militar' }, { id: 'c', posto: 'Cb', papel: 'cbu' }] }));
  const s = new Store(arq);
  assert.deepEqual(s.db.militares.map((m) => m.papel), ['sentinela', 'militar', 'cbu']);
  assert.deepEqual(s.db.unidades.map((u) => u.nome), ['5º BBM Sede', 'Pelotão Industrial', 'Pelotão Oeste', 'Pelotão São Jorge']);
  clearInterval(s.timer);
  fs.rmSync(dir, { recursive: true, force: true });
  c.fim();
});
