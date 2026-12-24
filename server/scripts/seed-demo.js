'use strict';
/**
 * Dados de demonstração: 3 viaturas e 9 militares.
 *   node scripts/seed-demo.js   (com o servidor PARADO; usa DATA ou data/db.json)
 * Todos os militares de demonstração entram com a senha 1234.
 */
const path = require('node:path');
const { Store } = require('../src/store');
const { Servico } = require('../src/servico');
const { garantirAdmin } = require('../src/index');

const store = new Store(process.env.DATA || path.join(__dirname, '..', 'data', 'db.json'));
garantirAdmin(store);
const adm = store.db.militares.find((m) => m.papel === 'admin');
const sv = new Servico(store, { enviarPush: () => {} });

const pessoas = [
  ['1000001', 'Marcos Antônio Reis', 'REIS', '2º Ten', 'cbu'],
  ['1000002', 'Paulo Henrique Dias', 'DIAS', '1º Sgt', 'cbu'],
  ['1234567', 'José da Silva', 'SILVA', '3º Sgt'],
  ['2345678', 'Ana Paula Souza', 'SOUZA', 'Cb'],
  ['3456789', 'Rui Pereira', 'PEREIRA', 'Sd'],
  ['4567890', 'Lia Lima', 'LIMA', 'Sd'],
  ['5678901', 'Pedro Costa', 'COSTA', 'Cb'],
  ['6789012', 'Bruno Alves', 'ALVES', 'Sd'],
  ['7890123', 'Carla Mendes', 'MENDES', 'Sd'],
];
const ids = {};
for (const [matricula, nome, nomeGuerra, posto, papel] of pessoas) {
  const existente = store.militarPorMatricula(matricula);
  const m = sv.salvarMilitar({ id: existente?.id, matricula, nome, nomeGuerra, posto, papel: papel || 'militar', cpf4: '1234' }, adm);
  ids[nomeGuerra] = m.id;
}
const vts = [
  ['ABT-01', 'Auto Bomba Tanque', ['SILVA', 'SOUZA', 'PEREIRA']],
  ['UR-02', 'Unidade de Resgate', ['LIMA', 'COSTA']],
  ['ASE-03', 'Auto Salvamento', ['ALVES', 'MENDES']],
];
for (const [prefixo, descricao, membros] of vts) {
  const existente = store.db.viaturas.find((v) => v.prefixo === prefixo);
  sv.salvarViatura({ id: existente?.id, prefixo, descricao, membros: membros.map((n) => ids[n]) }, adm);
}
store.salvarAgora();
clearInterval(store.timer);
console.log('Demonstração pronta: 3 viaturas, 9 militares (senha de todos: 1234). CBU: 1000001.');
