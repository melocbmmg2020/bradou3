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

function wav(seg, taxa = 16000) {
  const n = Math.round(seg * taxa);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(taxa, 24);
  b.writeUInt32LE(taxa * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
}

test('mensagem de voz: a central grava, o push leva o link e o celular baixa o áudio', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-voz-'));
  const store = new Store(path.join(dir, 'db.json'));
  const enviados = [];
  const sv = new Servico(store, { agora: () => Date.now(), enviarPush: async (msgs) => (enviados.push(...msgs), []) });
  store.upsert('militares', { id: 'adm', matricula: 'admin', nome: 'Administrador', papel: 'admin', ativo: true, senhaHash: auth.hashSenha('senha-forte-123') });
  store.upsert('militares', { id: 'sd', matricula: '101', nome: 'Sd Teste', posto: 'Sd', papel: 'sentinela', ativo: true, pushToken: 'ExponentPushToken[x]', plataforma: 'android', senhaHash: auth.hashSenha('1010') });
  const srv = http.createServer(criarApp({ store, servico: sv }).tratar).listen(0);
  const base = `http://localhost:${srv.address().port}`;
  const chamar = async (m, r, c, t) => {
    const x = await fetch(base + r, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: c ? JSON.stringify(c) : undefined });
    return { status: x.status, j: await x.json().catch(() => null) };
  };
  const adm = (await chamar('POST', '/api/login', { matricula: 'admin', senha: 'senha-forte-123' })).j.token;
  const v = (await chamar('POST', '/api/viaturas', { prefixo: 'ABT 1', unidadeId: store.db.unidades[0].id, membros: ['sd'] }, adm)).j;

  const ruim = await chamar('POST', '/api/chamados', { natureza: 'X', viaturaIds: [v.id], audioVoz: Buffer.from('não é wav').toString('base64') }, adm);
  assert.equal(ruim.status, 400);

  const r = await chamar('POST', '/api/chamados', { natureza: 'Tirar a hora', viaturaIds: [v.id], audioVoz: 'data:audio/wav;base64,' + wav(3).toString('base64') }, adm);
  assert.equal(r.status, 200);
  assert.equal(r.j.ocorrencia.voz.duracao, 3);
  await new Promise((ok) => setTimeout(ok, 50));
  const msg = enviados.find((m) => m.data?.tipo === 'ACIONAMENTO');
  assert.match(msg.data.audioVoz, /^\/api\/voz-gravada\/[\w-]+\.wav\?k=/);
  const audio = await fetch(base + msg.data.audioVoz);
  assert.equal(audio.status, 200);
  assert.equal((await audio.arrayBuffer()).byteLength, wav(3).length);
  assert.equal((await fetch(base + msg.data.audioVoz.replace(/k=.*/, 'k=errada'))).status, 403);

  srv.close(); clearInterval(store.timer); fs.rmSync(dir, { recursive: true, force: true });
});
