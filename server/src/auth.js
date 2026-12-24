'use strict';
const crypto = require('node:crypto');

const SESSAO_DIAS = 30;

function hashSenha(senha) {
  const sal = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(senha), sal, 64).toString('hex');
  return `scrypt$${sal}$${h}`;
}

function conferirSenha(senha, guardado) {
  if (!guardado) return false;
  const [, sal, h] = guardado.split('$');
  const calc = crypto.scryptSync(String(senha), sal, 64);
  const esperado = Buffer.from(h, 'hex');
  return esperado.length === calc.length && crypto.timingSafeEqual(esperado, calc);
}

function criarSessao(store, militarId) {
  const token = crypto.randomBytes(32).toString('base64url');
  store.db.sessoes[token] = { militarId, criadoEm: Date.now() };
  store.marcar();
  return token;
}

function militarDoToken(store, token) {
  if (!token) return null;
  const s = store.db.sessoes[token];
  if (!s) return null;
  if (Date.now() - s.criadoEm > SESSAO_DIAS * 86400000) {
    delete store.db.sessoes[token];
    store.marcar();
    return null;
  }
  const m = store.militar(s.militarId);
  return m && m.ativo !== false ? m : null;
}

function encerrarSessao(store, token) {
  delete store.db.sessoes[token];
  store.marcar();
}

function senhaAleatoria() {
  return crypto.randomBytes(6).toString('base64url');
}

module.exports = { hashSenha, conferirSenha, criarSessao, militarDoToken, encerrarSessao, senhaAleatoria };
