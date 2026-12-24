'use strict';
/**
 * Áudio falado do acionamento para o iPhone bloqueado.
 *
 * Gera um WAV de até 29 s: bipes do Bradou + voz lendo "Atenção, A B T 01.
 * Acionamento. <natureza>. Endereço: <endereço>. <mensagem>", repetidos.
 * A extensão BradouNSE do app baixa esse arquivo e o usa como SOM da
 * notificação (o iOS limita sons de notificação a 30 s).
 *
 * Motores de voz (variável TTS):
 *   espeak   — espeak-ng local, gratuito e offline (voz robótica, mas clara).
 *              Docker: já instalado na imagem. Padrão se o programa existir.
 *   google   — Google Cloud Text-to-Speech (voz natural). Requer GOOGLE_TTS_KEY.
 *   desligado — sem áudio falado (o iPhone toca o bipe padrão).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const TAXA = 22050;
const LIMITE_SEG = 29;
const BIPE = path.join(__dirname, '..', 'assets', 'bipe.wav');

// ------------------------------------------------------------------- WAV
function lerWav(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('WAV inválido');
  let pos = 12;
  let fmt = null;
  let dados = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    let tam = buf.readUInt32LE(pos + 4);
    const ini = pos + 8;
    if (ini + tam > buf.length) tam = buf.length - ini; // espeak em stdout não sabe o tamanho
    if (id === 'fmt ') fmt = { formato: buf.readUInt16LE(ini), canais: buf.readUInt16LE(ini + 2), taxa: buf.readUInt32LE(ini + 4), bits: buf.readUInt16LE(ini + 14) };
    if (id === 'data') {
      dados = buf.subarray(ini, ini + tam);
      break;
    }
    pos = ini + tam + (tam % 2);
  }
  if (!fmt || !dados) throw new Error('WAV sem fmt/data');
  if (fmt.formato !== 1 || fmt.bits !== 16) throw new Error('Só PCM 16 bits');
  const total = Math.floor(dados.length / 2 / fmt.canais);
  const mono = new Int16Array(total);
  for (let i = 0; i < total; i++) {
    let soma = 0;
    for (let c = 0; c < fmt.canais; c++) soma += dados.readInt16LE((i * fmt.canais + c) * 2);
    mono[i] = Math.round(soma / fmt.canais);
  }
  return { taxa: fmt.taxa, amostras: mono };
}

function reamostrar(amostras, de, para) {
  if (de === para) return amostras;
  const n = Math.floor((amostras.length * para) / de);
  const saida = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * de) / para;
    const a = Math.floor(x);
    const b = Math.min(a + 1, amostras.length - 1);
    saida[i] = Math.round(amostras[a] + (amostras[b] - amostras[a]) * (x - a));
  }
  return saida;
}

/** Normaliza a voz para ~90% do volume máximo (vozes sintéticas costumam sair baixas). */
function normalizar(amostras) {
  let pico = 1;
  for (const v of amostras) pico = Math.max(pico, Math.abs(v));
  const g = Math.min(4, (32767 * 0.9) / pico);
  return amostras.map((v) => Math.max(-32768, Math.min(32767, Math.round(v * g))));
}

function escreverWav(amostras, taxa = TAXA) {
  const dados = Buffer.alloc(amostras.length * 2);
  for (let i = 0; i < amostras.length; i++) dados.writeInt16LE(amostras[i], i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + dados.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(taxa, 24);
  h.writeUInt32LE(taxa * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(dados.length, 40);
  return Buffer.concat([h, dados]);
}

/** bipe, bipe, voz, pausa, bipe, voz, ... cortado em LIMITE_SEG. */
function montarFaixa(bipeWav, falaWav) {
  const bipe = reamostrar(lerWav(bipeWav).amostras, lerWav(bipeWav).taxa, TAXA);
  const f = lerWav(falaWav);
  const fala = normalizar(reamostrar(f.amostras, f.taxa, TAXA));
  const silencio = (s) => new Int16Array(Math.round(s * TAXA));
  const partes = [bipe, silencio(0.15), bipe, silencio(0.3), fala, silencio(0.6)];
  const limite = LIMITE_SEG * TAXA;
  let total = partes.reduce((n, p) => n + p.length, 0);
  while (total + bipe.length + fala.length + TAXA < limite) {
    partes.push(bipe, silencio(0.3), fala, silencio(0.6));
    total += bipe.length + fala.length + Math.round(0.9 * TAXA);
  }
  const saida = new Int16Array(Math.min(total, limite));
  let pos = 0;
  for (const p of partes) {
    if (pos >= saida.length) break;
    saida.set(p.subarray(0, saida.length - pos), pos);
    pos += p.length;
  }
  return escreverWav(saida);
}

// ------------------------------------------------------------------- texto
function soletrarSigla(s) {
  return String(s || '').replace(/\b([A-Z]{2,4})\b/g, (m) => m.split('').join(' ')).replace(/-/g, ' ');
}

function textoFalado(ac, oc) {
  const partes = [`Atenção, ${soletrarSigla(ac.guarnicaoNome)}.`, 'Acionamento.', `${oc.natureza}.`];
  if (oc.endereco) partes.push(`Endereço: ${oc.endereco}.`);
  if (oc.mensagem) partes.push(oc.mensagem);
  return partes.join(' ').slice(0, 600);
}

// ------------------------------------------------------------------- motores
function motor() {
  const t = (process.env.TTS || '').toLowerCase();
  if (t) return t;
  const r = spawnSync('espeak-ng', ['--version'], { stdio: 'ignore' });
  return r.status === 0 ? 'espeak' : 'desligado';
}

function espeak(texto) {
  return new Promise((ok, falha) => {
    // texto vai como argumento (sem shell): não há injeção de comando
    const p = spawn('espeak-ng', ['-v', process.env.TTS_VOZ || 'pt-br', '-s', '150', '-a', '200', '--stdout', texto]);
    const partes = [];
    p.stdout.on('data', (c) => partes.push(c));
    p.on('error', falha);
    p.on('close', (cod) => (cod === 0 ? ok(Buffer.concat(partes)) : falha(new Error('espeak-ng falhou'))));
  });
}

async function google(texto) {
  const chave = process.env.GOOGLE_TTS_KEY;
  if (!chave) throw new Error('GOOGLE_TTS_KEY não definida');
  const r = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(chave)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      input: { text: texto },
      voice: { languageCode: 'pt-BR', name: process.env.TTS_VOZ || 'pt-BR-Neural2-B' },
      audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: TAXA, speakingRate: 1.0 },
    }),
  });
  if (!r.ok) throw new Error(`Google TTS HTTP ${r.status}`);
  const j = await r.json();
  return Buffer.from(j.audioContent, 'base64');
}

async function sintetizar(texto) {
  const m = motor();
  if (m === 'espeak') return espeak(texto);
  if (m === 'google') return google(texto);
  return null;
}

// ------------------------------------------------------------------- serviço
class Voz {
  constructor({ urlPublica, segredo, sintetizador } = {}) {
    this.urlPublica = (urlPublica || '').replace(/\/+$/, '');
    this.segredo = segredo || crypto.randomBytes(32).toString('hex');
    this.sintetizar = sintetizador || sintetizar;
    this.cache = new Map(); // acionamentoId -> Promise<Buffer|null>
    this.bipe = fs.existsSync(BIPE) ? fs.readFileSync(BIPE) : null;
  }

  ativo() {
    return !!this.urlPublica && !!this.bipe;
  }

  assinatura(id) {
    return crypto.createHmac('sha256', this.segredo).update(id).digest('base64url').slice(0, 32);
  }

  conferir(id, k) {
    const esperado = this.assinatura(id);
    return typeof k === 'string' && k.length === esperado.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(esperado));
  }

  /** Começa a gerar o áudio e devolve a URL assinada (ou null se desativado). */
  preparar(ac, oc) {
    if (!this.ativo()) return null;
    if (!this.cache.has(ac.id)) {
      const p = Promise.resolve()
        .then(() => this.sintetizar(textoFalado(ac, oc)))
        .then((fala) => (fala ? montarFaixa(this.bipe, fala) : null))
        .catch((e) => {
          console.warn('[voz] falha ao gerar áudio:', e.message);
          return null;
        });
      this.cache.set(ac.id, p);
      if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value);
    }
    return `${this.urlPublica}/api/audio/${ac.id}.wav?k=${this.assinatura(ac.id)}`;
  }

  async obter(id) {
    const p = this.cache.get(id);
    return p ? p : null;
  }
}

module.exports = { Voz, lerWav, escreverWav, montarFaixa, textoFalado, soletrarSigla, motor };
