#!/usr/bin/env node
'use strict';
/**
 * Junta a saída do "expo export" num arquivo único (.bradou) que o
 * administrador envia na central: ACESSOS → Ajustes → Atualização do app.
 *
 * Uso: node scripts/empacotar-atualizacao.js <pasta-do-export> <expoConfig.json> <saida.bradou>
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const [pasta, arqConfig, saida] = process.argv.slice(2);
if (!pasta || !arqConfig || !saida) {
  console.error('uso: empacotar-atualizacao.js <pasta-do-export> <expoConfig.json> <saida.bradou>');
  process.exit(1);
}
const meta = JSON.parse(fs.readFileSync(path.join(pasta, 'metadata.json'), 'utf8'));
const android = meta.fileMetadata?.android;
if (!android?.bundle) throw new Error('export sem o pacote Android');
const expoConfig = JSON.parse(fs.readFileSync(arqConfig, 'utf8'));
const ler = (p) => fs.readFileSync(path.join(pasta, p)).toString('base64');
const pacote = {
  formato: 'bradou-atualizacao-1',
  plataforma: 'android',
  runtimeVersion: typeof expoConfig.runtimeVersion === 'string' ? expoConfig.runtimeVersion : String(expoConfig.version),
  versao: expoConfig.version,
  criadoEm: new Date().toISOString(),
  expoConfig,
  bundle: { path: android.bundle, base64: ler(android.bundle) },
  assets: android.assets.map((a) => ({ path: a.path, ext: a.ext, base64: ler(a.path) })),
};
fs.writeFileSync(saida, zlib.gzipSync(JSON.stringify(pacote), { level: 9 }));
console.log(`${saida}: runtime ${pacote.runtimeVersion}, versão ${pacote.versao}, ${(fs.statSync(saida).size / 1048576).toFixed(1)} MB`);
