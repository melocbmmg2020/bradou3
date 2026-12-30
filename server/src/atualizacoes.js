'use strict';
/**
 * Atualização remota do app (protocolo do expo-updates, versão 1), servida
 * pelo próprio servidor do Bradou — sem conta em serviço externo.
 *
 * O administrador envia o pacote ".bradou" (gerado no GitHub Actions pelo
 * workflow "Atualização do app") na central. Os celulares perguntam ao abrir
 * o app e baixam só o que mudou (poucos MB). Uma atualização só vale para o
 * APK com a mesma parte nativa ("runtimeVersion").
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const TIPOS = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', wav: 'audio/wav', mp3: 'audio/mpeg', ttf: 'font/ttf', otf: 'font/otf', json: 'application/json' };

function erro(status, msg) {
  return Object.assign(new Error(msg), { status });
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest();
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

/** UUID a partir de um hash (o expo-updates exige que o id seja um UUID). */
function uuidDe(hex) {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function multipart(partes) {
  const fronteira = `bradou-${crypto.randomBytes(8).toString('hex')}`;
  const corpo = partes
    .map((p) => `--${fronteira}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Disposition: form-data; name="${p.nome}"\r\n\r\n${JSON.stringify(p.valor)}\r\n`)
    .join('') + `--${fronteira}--\r\n`;
  return { corpo: Buffer.from(corpo, 'utf8'), tipo: `multipart/mixed; boundary=${fronteira}` };
}

class Atualizacoes {
  constructor(store, pasta) {
    this.store = store;
    this.pasta = pasta || path.join(path.dirname(store.arquivo || '.'), 'atualizacoes');
  }

  arqIndice() {
    return path.join(this.pasta, 'indice.json');
  }

  /** { [runtimeVersion]: { id, versao, criadoEm, enviadoEm, enviadoPor, launch, assets, expoConfig } } */
  indice() {
    try {
      return JSON.parse(fs.readFileSync(this.arqIndice(), 'utf8'));
    } catch {
      return {};
    }
  }

  /** Resumo para a central. */
  listar() {
    return Object.entries(this.indice()).map(([runtime, u]) => ({ runtime, id: u.id, versao: u.versao, criadoEm: u.criadoEm, enviadoEm: u.enviadoEm, enviadoPor: u.enviadoPor, tamanho: u.tamanho }));
  }

  /** Recebe o pacote .bradou (gzip de JSON, em base64) enviado pela central. */
  instalar(base64, autor) {
    let pacote;
    try {
      const buf = Buffer.from(String(base64 || '').replace(/^data:[^,]*,/, ''), 'base64');
      pacote = JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
    } catch {
      throw erro(400, 'Arquivo inválido: envie o arquivo .bradou gerado no GitHub (workflow "Atualização do app").');
    }
    if (pacote.formato !== 'bradou-atualizacao-1' || pacote.plataforma !== 'android' || !pacote.bundle?.base64 || !pacote.runtimeVersion) throw erro(400, 'Este arquivo não é uma atualização do Bradou.');
    const runtime = String(pacote.runtimeVersion);
    if (!/^[\w.-]{1,60}$/.test(runtime)) throw erro(400, 'Versão nativa inválida no pacote.');

    const pastaArq = path.join(this.pasta, 'arquivos');
    fs.mkdirSync(pastaArq, { recursive: true });
    const gravar = (base64Arq, ext, lancador) => {
      const buf = Buffer.from(base64Arq, 'base64');
      const chave = md5(buf);
      fs.writeFileSync(path.join(pastaArq, chave), buf);
      return {
        hash: b64url(sha256(buf)),
        key: chave,
        fileExtension: lancador ? '.bundle' : `.${ext}`,
        contentType: lancador ? 'application/javascript' : TIPOS[String(ext).toLowerCase()] || 'application/octet-stream',
        bytes: buf.length,
      };
    };
    const launch = gravar(pacote.bundle.base64, 'bundle', true);
    const assets = (pacote.assets || []).map((a) => gravar(a.base64, a.ext, false));
    const id = uuidDe(sha256(Buffer.from(launch.hash + assets.map((a) => a.hash).join(''))).toString('hex'));

    const indice = this.indice();
    indice[runtime] = {
      id,
      versao: pacote.versao || '',
      criadoEm: pacote.criadoEm || new Date().toISOString(),
      enviadoEm: Date.now(),
      enviadoPor: autor || '',
      tamanho: [launch, ...assets].reduce((s, a) => s + a.bytes, 0),
      launch,
      assets,
      expoConfig: pacote.expoConfig || {},
    };
    fs.writeFileSync(this.arqIndice(), JSON.stringify(indice));
    this.limparArquivos(indice);
    return { runtime, id, versao: indice[runtime].versao };
  }

  /** Apaga arquivos que nenhuma atualização usa mais. */
  limparArquivos(indice) {
    const usados = new Set();
    for (const u of Object.values(indice)) [u.launch, ...u.assets].forEach((a) => usados.add(a.key));
    const pastaArq = path.join(this.pasta, 'arquivos');
    for (const f of fs.readdirSync(pastaArq)) if (!usados.has(f)) fs.rmSync(path.join(pastaArq, f), { force: true });
  }

  remover(runtime) {
    const indice = this.indice();
    delete indice[runtime];
    fs.mkdirSync(this.pasta, { recursive: true });
    fs.writeFileSync(this.arqIndice(), JSON.stringify(indice));
    try {
      this.limparArquivos(indice);
    } catch {
      /* sem arquivos */
    }
  }

  /** Resposta ao celular (GET /api/atualizacao/manifest). */
  manifest(cabecalhos, base) {
    const plataforma = cabecalhos['expo-platform'];
    const runtime = cabecalhos['expo-runtime-version'];
    const atualAtual = cabecalhos['expo-current-update-id'];
    const comum = { 'expo-protocol-version': '1', 'expo-sfv-version': '0', 'cache-control': 'private, max-age=0' };
    const u = plataforma === 'android' && runtime ? this.indice()[runtime] : null;
    if (!u || u.id === atualAtual) {
      const m = multipart([{ nome: 'directive', valor: { type: 'noUpdateAvailable' } }]);
      return { status: 200, cabecalhos: { ...comum, 'content-type': m.tipo }, corpo: m.corpo };
    }
    const url = (a) => `${base}/api/atualizacao/arquivo/${a.key}`;
    const item = (a) => ({ hash: a.hash, key: a.key, fileExtension: a.fileExtension, contentType: a.contentType, url: url(a) });
    const manifesto = {
      id: u.id,
      createdAt: new Date(u.criadoEm).toISOString(),
      runtimeVersion: runtime,
      launchAsset: item(u.launch),
      assets: u.assets.map(item),
      metadata: {},
      extra: { expoClient: u.expoConfig },
    };
    const m = multipart([
      { nome: 'manifest', valor: manifesto },
      { nome: 'extensions', valor: { assetRequestHeaders: {} } },
    ]);
    return { status: 200, cabecalhos: { ...comum, 'content-type': m.tipo }, corpo: m.corpo };
  }

  arquivo(chave) {
    if (!/^[a-f0-9]{32}$/.test(chave)) return null;
    const indice = this.indice();
    for (const u of Object.values(indice)) {
      const a = [u.launch, ...u.assets].find((x) => x.key === chave);
      if (a) {
        try {
          return { buf: fs.readFileSync(path.join(this.pasta, 'arquivos', chave)), tipo: a.contentType };
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}

module.exports = { Atualizacoes };
