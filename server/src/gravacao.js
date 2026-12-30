'use strict';
/**
 * Mensagem de voz gravada pela central (microfone do PC) para a guarnição.
 *
 * A central converte a gravação em WAV (mono, 16 kHz) antes de enviar: é o
 * formato que qualquer Android toca. O arquivo fica na pasta de dados do
 * servidor e é baixado pelo celular por um link assinado (sem login), como o
 * áudio falado do iPhone. App antigo ignora o campo e segue só com a voz
 * sintética da natureza e do endereço.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 2.5 * 1024 * 1024; // ~75 s em 16 kHz mono
const MAX_SEG = 60;

function erro(status, msg) {
  return Object.assign(new Error(msg), { status });
}

/** Confere o cabeçalho WAV e devolve a duração em segundos. */
function duracaoWav(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw erro(400, 'A gravação não é um áudio WAV válido');
  let pos = 12;
  let taxaBytes = 0;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const tam = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ') taxaBytes = buf.readUInt32LE(pos + 16);
    if (id === 'data') {
      if (!taxaBytes) break;
      return Math.min(tam, buf.length - pos - 8) / taxaBytes;
    }
    pos += 8 + tam + (tam % 2);
  }
  throw erro(400, 'A gravação não é um áudio WAV válido');
}

class Gravacoes {
  constructor(store, pasta) {
    this.store = store;
    this.pasta = pasta || path.join(path.dirname(store.arquivo || '.'), 'gravacoes');
  }

  segredo() {
    const c = this.store.db.config;
    if (!c.segredoAudio) {
      c.segredoAudio = crypto.randomBytes(32).toString('hex');
      this.store.marcar();
    }
    return c.segredoAudio;
  }

  assinatura(id) {
    return crypto.createHmac('sha256', this.segredo()).update(`voz:${id}`).digest('base64url').slice(0, 32);
  }

  conferir(id, k) {
    const esperado = this.assinatura(id);
    return typeof k === 'string' && k.length === esperado.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(esperado));
  }

  caminho(id) {
    if (!/^[\w-]+$/.test(id)) throw erro(400, 'id inválido');
    return path.join(this.pasta, `${id}.wav`);
  }

  /** Link relativo: o celular junta com o endereço do servidor que ele já conhece. */
  url(id) {
    return `/api/voz-gravada/${id}.wav?k=${this.assinatura(id)}`;
  }

  /** Recebe o WAV em base64 (ou data URL) e guarda. */
  salvar(id, base64) {
    const limpo = String(base64 || '').replace(/^data:[^,]*,/, '');
    const buf = Buffer.from(limpo, 'base64');
    if (!buf.length) throw erro(400, 'Gravação vazia');
    if (buf.length > MAX_BYTES) throw erro(413, 'Gravação longa demais (máximo de 1 minuto)');
    const duracao = duracaoWav(buf);
    if (duracao > MAX_SEG + 1) throw erro(413, 'Gravação longa demais (máximo de 1 minuto)');
    if (duracao < 0.3) throw erro(400, 'Gravação curta demais');
    fs.mkdirSync(this.pasta, { recursive: true });
    fs.writeFileSync(this.caminho(id), buf);
    return { url: this.url(id), duracao: Math.round(duracao * 10) / 10 };
  }

  obter(id) {
    try {
      return fs.readFileSync(this.caminho(id));
    } catch {
      return null;
    }
  }

  /** Apaga gravações de chamados antigos (as de mais de 30 dias). */
  limpar(dias = 30) {
    try {
      const limite = Date.now() - dias * 864e5;
      for (const f of fs.readdirSync(this.pasta)) {
        const p = path.join(this.pasta, f);
        if (fs.statSync(p).mtimeMs < limite) fs.rmSync(p, { force: true });
      }
    } catch {
      /* pasta ainda não existe */
    }
  }
}

module.exports = { Gravacoes, duracaoWav };
