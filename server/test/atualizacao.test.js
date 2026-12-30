'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const { Store } = require('../src/store');
const { Servico } = require('../src/servico');
const { criarApp } = require('../src/index');
const auth = require('../src/auth');

function pacote(runtime, codigo) {
  return zlib.gzipSync(JSON.stringify({
    formato: 'bradou-atualizacao-1', plataforma: 'android', runtimeVersion: runtime, versao: '3.1.0', criadoEm: '2026-12-30T12:00:00.000Z',
    expoConfig: { name: 'Bradou', version: '3.1.0', extra: { servidorPadrao: 'https://exemplo.ts.net' } },
    bundle: { path: '_expo/static/js/android/index.hbc', base64: Buffer.from(codigo).toString('base64') },
    assets: [{ path: 'assets/abc', ext: 'png', base64: Buffer.from('PNG-falso').toString('base64') }],
  })).toString('base64');
}

function partes(corpo, tipo) {
  const f = tipo.match(/boundary=(.+)$/)[1];
  return Object.fromEntries(corpo.split(`--${f}`).filter((p) => p.includes('name="')).map((p) => [p.match(/name="(\w+)"/)[1], JSON.parse(p.split('\r\n\r\n')[1])]));
}

test('atualização remota: administrador envia o pacote e o celular recebe o manifesto do expo-updates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-upd-'));
  const store = new Store(path.join(dir, 'db.json'));
  const sv = new Servico(store, { enviarPush: async () => [] });
  store.upsert('militares', { id: 'adm', matricula: 'admin', nome: 'Administrador', papel: 'admin', ativo: true, senhaHash: auth.hashSenha('senha-forte-123') });
  store.upsert('militares', { id: 'sd', matricula: '101', nome: 'Sd', papel: 'sentinela', ativo: true, senhaHash: auth.hashSenha('1010') });
  const srv = http.createServer(criarApp({ store, servico: sv }).tratar).listen(0);
  const base = `http://localhost:${srv.address().port}`;
  const login = async (m, s) => (await (await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ matricula: m, senha: s }) })).json()).token;
  const enviar = (t, arquivo) => fetch(base + '/api/admin/atualizacao-app', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ arquivo }) });
  const pedir = (cab) => fetch(base + '/api/atualizacao/manifest', { headers: { 'expo-protocol-version': '1', 'expo-platform': 'android', accept: 'multipart/mixed', ...cab } });
  const adm = await login('admin', 'senha-forte-123');

  // sem pacote: "nenhuma atualização"
  let r = await pedir({ 'expo-runtime-version': 'bradou-nativo-2' });
  assert.equal(r.headers.get('expo-protocol-version'), '1');
  assert.deepEqual(partes(await r.text(), r.headers.get('content-type')).directive, { type: 'noUpdateAvailable' });

  assert.equal((await enviar(await login('101', '1010'), pacote('bradou-nativo-2', 'x'))).status, 403, 'só o administrador envia');
  assert.equal((await enviar(adm, Buffer.from('lixo').toString('base64'))).status, 400);
  const ok = await (await enviar(adm, pacote('bradou-nativo-2', 'console.log(1)'))).json();
  assert.equal(ok.runtime, 'bradou-nativo-2');

  r = await pedir({ 'expo-runtime-version': 'bradou-nativo-2' });
  const { manifest } = partes(await r.text(), r.headers.get('content-type'));
  assert.equal(manifest.id, ok.id);
  assert.match(manifest.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(manifest.runtimeVersion, 'bradou-nativo-2');
  assert.equal(manifest.launchAsset.fileExtension, '.bundle');
  assert.equal(manifest.extra.expoClient.extra.servidorPadrao, 'https://exemplo.ts.net');
  // o arquivo baixado confere com o hash (sha256 base64url) que o celular verifica
  const bundle = Buffer.from(await (await fetch(manifest.launchAsset.url)).arrayBuffer());
  assert.equal(bundle.toString(), 'console.log(1)');
  assert.equal(crypto.createHash('sha256').update(bundle).digest('base64url'), manifest.launchAsset.hash);
  assert.equal(manifest.assets[0].contentType, 'image/png');

  // celular já atualizado, ou APK com outra parte nativa: nada a baixar
  r = await pedir({ 'expo-runtime-version': 'bradou-nativo-2', 'expo-current-update-id': ok.id });
  assert.ok(partes(await r.text(), r.headers.get('content-type')).directive);
  r = await pedir({ 'expo-runtime-version': 'bradou-nativo-1' });
  assert.ok(partes(await r.text(), r.headers.get('content-type')).directive);

  srv.close(); clearInterval(store.timer); fs.rmSync(dir, { recursive: true, force: true });
});
