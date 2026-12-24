'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Voz, lerWav, escreverWav, montarFaixa, textoFalado } = require('../src/voz');
const { Store } = require('../src/store');
const { Servico } = require('../src/servico');
const { criarApp } = require('../src/index');

// "voz" falsa: 3 s de tom em 16 kHz estéreo (exercita reamostragem e mixagem)
function falaFalsa() {
  const taxa = 16000;
  const n = taxa * 3;
  const est = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) est[2 * i] = est[2 * i + 1] = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / taxa));
  const b = escreverWav(est, taxa);
  b.writeUInt16LE(2, 22); // 2 canais
  b.writeUInt32LE(taxa * 4, 28);
  b.writeUInt16LE(4, 32);
  return b;
}

test('texto falado soletra a sigla e inclui a mensagem do COBOM', () => {
  const t = textoFalado({ guarnicaoNome: 'ABT-01' }, { natureza: 'Incêndio', endereco: 'Rua A, 10', mensagem: 'Vítima presa.' });
  assert.equal(t, 'Atenção, A B T 01. Acionamento. Incêndio. Endereço: Rua A, 10. Vítima presa.');
});

test('faixa: bipes + voz, 22050 Hz mono, no máximo 29 s (limite do iOS é 30 s)', () => {
  const bipe = fs.readFileSync(path.join(__dirname, '..', 'assets', 'bipe.wav'));
  const wav = montarFaixa(bipe, falaFalsa());
  const r = lerWav(wav);
  assert.equal(r.taxa, 22050);
  const seg = r.amostras.length / r.taxa;
  assert.ok(seg > 20 && seg <= 29, `duração ${seg}`);
  // a voz foi normalizada (pico alto)
  let pico = 0;
  for (const v of r.amostras) pico = Math.max(pico, Math.abs(v));
  assert.ok(pico > 20000);
});

test('rota de áudio: exige assinatura e entrega o WAV; push leva a URL', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-voz-'));
  const store = new Store(path.join(dir, 'db.json'));
  const voz = new Voz({ urlPublica: 'https://bradou.exemplo', segredo: 'x', sintetizador: async () => falaFalsa() });
  const enviados = [];
  const sv = new Servico(store, { enviarPush: (m) => enviados.push(...m), urlAudio: (ac, oc) => voz.preparar(ac, oc) });
  store.upsert('militares', { id: 'a', matricula: 'a', nome: 'A', papel: 'militar', pushToken: 'ExponentPushToken[a]' });
  store.upsert('viaturas', { id: 'g', prefixo: 'UR-01', membros: ['a'] });
  const { acionamentos } = sv.acionar({ natureza: 'APH', mensagem: 'Idoso caído', viaturaIds: ['g'] }, null);
  const alarme = enviados.find((m) => m.data.tipo === 'ACIONAMENTO');
  assert.match(alarme.data.audio, /^https:\/\/bradou\.exemplo\/api\/audio\/.+\.wav\?k=/);
  assert.equal(alarme.mutableContent, true);
  assert.equal(alarme.data.mensagem, 'Idoso caído');

  const app = criarApp({ store, servico: sv, voz });
  const srv = http.createServer(app.tratar).listen(0);
  const base = `http://localhost:${srv.address().port}`;
  const caminho = new URL(alarme.data.audio).pathname + new URL(alarme.data.audio).search;
  const ok = await fetch(base + caminho);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'audio/wav');
  assert.ok((await ok.arrayBuffer()).byteLength > 22050 * 2 * 20);
  const ruim = await fetch(`${base}/api/audio/${acionamentos[0].id}.wav?k=falsa`);
  assert.equal(ruim.status, 403);
  srv.close();
  clearInterval(store.timer);
  fs.rmSync(dir, { recursive: true, force: true });
});
