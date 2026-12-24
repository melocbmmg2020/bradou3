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

function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-con-'));
  const store = new Store(path.join(dir, 'db.json'));
  let agora = 1_000_000;
  const sv = new Servico(store, { agora: () => agora, enviarPush: () => {} });
  store.upsert('militares', { id: 'a', matricula: 'a', nome: 'Alfa', papel: 'militar' });
  store.upsert('militares', { id: 'b', matricula: 'b', nome: 'Bravo', papel: 'militar', pushToken: 'ExponentPushToken[b]' });
  store.upsert('viaturas', { id: 'g', prefixo: 'ABT-01', membros: ['a', 'b'] });
  const srv = http.createServer(criarApp({ store, servico: sv }).tratar).listen(0);
  const base = `http://localhost:${srv.address().port}`;
  const tokenA = auth.criarSessao(store, 'a');
  return { dir, store, sv, srv, base, tokenA, avancar: (ms) => (agora += ms), fim: () => (srv.close(), clearInterval(store.timer), fs.rmSync(dir, { recursive: true, force: true })) };
}

const cab = (t) => ({ Authorization: `Bearer ${t}`, 'X-Bradou-App': 'app=ios-sideload&v=3.0.0&expira=2027-01-01T00:00:00Z' });

test('espera longa: segura a conexão e responde assim que a guarnição é acionada', async () => {
  const c = montar();
  const r1 = await (await fetch(`${c.base}/api/me/estado`, { headers: cab(c.tokenA) })).json();
  assert.ok(r1.versao);
  assert.equal(r1.ativos.length, 0);

  const t0 = Date.now();
  const espera = fetch(`${c.base}/api/me/estado?espera=10&v=${r1.versao}`, { headers: cab(c.tokenA) }).then((r) => r.json());
  setTimeout(() => c.sv.acionar({ natureza: 'Incêndio', viaturaIds: ['g'] }, null), 400);
  const r2 = await espera;
  const dt = Date.now() - t0;
  assert.equal(r2.ativos.length, 1, 'recebeu o acionamento');
  assert.notEqual(r2.versao, r1.versao);
  assert.ok(dt >= 400 && dt < 3000, `respondeu em ${dt} ms`);

  // versão desatualizada: responde na hora
  const t1 = Date.now();
  await fetch(`${c.base}/api/me/estado?espera=10&v=velha`, { headers: cab(c.tokenA) });
  assert.ok(Date.now() - t1 < 1000);
  c.fim();
});

test('iPhone sem push calado vira "sem conexão" no painel e no acionamento', async () => {
  const c = montar();
  await fetch(`${c.base}/api/me/estado`, { headers: cab(c.tokenA) });
  let p = c.sv.estadoDaCentral(null);
  const a = p.militares.find((m) => m.id === 'a');
  assert.equal(a.conexao.app, 'ios-sideload');
  assert.equal(a.conexao.semConexao, false);
  assert.equal(a.conexao.expiraEm, Date.parse('2027-01-01T00:00:00Z'));

  let eventos = 0;
  c.sv.on('mudou', () => eventos++);
  c.avancar(91_000);
  c.sv.verificarConexoes();
  assert.equal(eventos, 1, 'avisou a mudança uma vez');
  c.sv.verificarConexoes();
  assert.equal(eventos, 1, 'não repete');

  const { acionamentos } = c.sv.acionar({ natureza: 'APH', viaturaIds: ['g'] }, null);
  const d = c.sv.detalharAcionamento(acionamentos[0]);
  assert.ok(d.alertas.some((x) => x.tipo === 'SEM_CONEXAO' && x.militarId === 'a'));
  assert.equal(d.membrosDetalhe.find((m) => m.id === 'a').semConexao, true);
  assert.equal(d.membrosDetalhe.find((m) => m.id === 'b').semConexao, false, 'Android com push não entra');

  // voltou a falar: sai do alerta
  eventos = 0;
  await fetch(`${c.base}/api/me/estado`, { headers: cab(c.tokenA) });
  assert.ok(eventos >= 1);
  assert.equal(c.sv.detalharAcionamento(acionamentos[0]).alertas.filter((x) => x.tipo === 'SEM_CONEXAO').length, 0);
  c.fim();
});
