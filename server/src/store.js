'use strict';
/**
 * Armazenamento simples em arquivo JSON (data/db.json), com gravação atômica.
 * Suficiente para um batalhão (centenas de militares, milhares de chamados). Para volumes maiores troque por PostgreSQL mantendo a mesma API.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VAZIO = () => ({
  versao: 1,
  config: {},
  militares: [],
  sessoes: {},
  viaturas: [], // { id, prefixo, descricao, unidadeId, membros: [militarId] }
  unidades: null, // { id, nome, ordem }: unidades e frações (Sede, pelotões); null = criar as padrão
  ocorrencias: [],
  acionamentos: [],
  acessos: [], // registro de logins (sucesso e falha)
  seq: { ocorrencia: 0 },
});

class Store {
  constructor(arquivo) {
    this.arquivo = arquivo;
    this.sujo = false;
    this.db = VAZIO();
    if (fs.existsSync(arquivo)) {
      this.db = { ...VAZIO(), ...JSON.parse(fs.readFileSync(arquivo, 'utf8')) };
      this.migrar();
    } else {
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      this.migrar();
      this.salvarAgora();
    }
    this.timer = setInterval(() => this.sujo && this.salvarAgora(), 2000);
    this.timer.unref();
  }

  /** Bancos da versão com rastreamento: guarnições viram viaturas, despachante vira CBU. */
  migrar() {
    const db = this.db;
    if (Array.isArray(db.guarnicoes) && db.guarnicoes.length && !db.viaturas.length) {
      db.viaturas = db.guarnicoes.map((g) => ({ id: g.id, prefixo: String(g.viatura || g.nome || 'VTR').toUpperCase(), descricao: g.viatura ? g.nome : '', membros: g.membros || [] }));
    }
    for (const k of ['guarnicoes', 'quarteis', 'posicoes', 'dicas', 'trilhas']) delete db[k];
    // acessos por unidade: cabos e soldados viram sentinelas (uma vez só)
    if ((db.versaoAcessos || 1) < 2) {
      for (const m of db.militares) if ((!m.papel || m.papel === 'militar') && /^\s*(cb|cabo|sd|soldado)\b/i.test(String(m.posto || ''))) m.papel = 'sentinela';
      db.versaoAcessos = 2;
    }
    if (!Array.isArray(db.unidades)) {
      db.unidades = ['5º BBM Sede', 'Pelotão Industrial', 'Pelotão Oeste', 'Pelotão São Jorge'].map((nome, ordem) => ({ id: crypto.randomUUID(), nome, ordem }));
    }
    for (const m of db.militares) {
      if (m.papel === 'despachante') m.papel = 'cbu';
      delete m.emServico;
    }
    this.sujo = true;
  }

  marcar() {
    this.sujo = true;
  }

  salvarAgora() {
    const tmp = this.arquivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db));
    fs.renameSync(tmp, this.arquivo);
    this.sujo = false;
  }

  id() {
    return crypto.randomUUID();
  }

  // --- militares
  militar(id) {
    return this.db.militares.find((m) => m.id === id);
  }
  militarPorMatricula(matricula) {
    // "123.456-7", "1234567" e "123456-7" são o mesmo número
    const alvo = String(matricula).trim().toLowerCase();
    const dig = alvo.replace(/\D/g, '');
    return this.db.militares.find((m) => {
      const s = String(m.matricula).toLowerCase();
      return s === alvo || (dig.length >= 4 && s.replace(/\D/g, '') === dig);
    });
  }

  // --- demais coleções
  viatura(id) {
    return this.db.viaturas.find((v) => v.id === id);
  }
  ocorrencia(id) {
    return this.db.ocorrencias.find((o) => o.id === id);
  }
  acionamento(id) {
    return this.db.acionamentos.find((a) => a.id === id);
  }
  acionamentosAtivos() {
    return this.db.acionamentos.filter((a) => !a.encerradoEm);
  }

  upsert(colecao, obj) {
    const lista = this.db[colecao];
    const i = lista.findIndex((x) => x.id === obj.id);
    if (i >= 0) lista[i] = { ...lista[i], ...obj };
    else lista.push(obj);
    this.marcar();
    return i >= 0 ? lista[i] : obj;
  }

  remover(colecao, id) {
    this.db[colecao] = this.db[colecao].filter((x) => x.id !== id);
    this.marcar();
  }

  proximoNumeroOcorrencia() {
    this.db.seq.ocorrencia += 1;
    this.marcar();
    const ano = new Date().getFullYear();
    return `${ano}-${String(this.db.seq.ocorrencia).padStart(5, '0')}`;
  }
}

module.exports = { Store };
