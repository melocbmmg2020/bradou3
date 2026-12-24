'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { lerPlanejamento, regexPrefixo } = require('../src/planejamento');

const VTS = [
  { id: 'v1', prefixo: 'ABT-01' },
  { id: 'v2', prefixo: 'UR-02' },
  { id: 'v3', prefixo: 'ASE-03' },
];
const MIL = [
  { id: 'silva', matricula: '1234567', nome: 'José da Silva', nomeGuerra: 'SILVA', posto: '3º Sgt' },
  { id: 'souza', matricula: '2345678', nome: 'Ana Souza', nomeGuerra: 'SOUZA', posto: 'Cb' },
  { id: 'pereira', matricula: '3456789', nome: 'Rui Pereira', nomeGuerra: 'PEREIRA', posto: 'Sd' },
  { id: 'andrade', matricula: '5555555', nome: 'João Carlos Andrade', nomeGuerra: 'ANDRADE', posto: '1º Ten' },
  { id: 'costa', matricula: '6666666', nome: 'Pedro Costa', nomeGuerra: 'COSTA', posto: 'Sd' },
  { id: 'lima', matricula: '4567890', nome: 'Lia Lima', nomeGuerra: 'LIMA', posto: 'Sd' },
];
const pdf = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n));
const membros = (r, prefixo) => r.viaturas.find((v) => v.prefixo === prefixo).membros.map((m) => m.militarId).sort();

test('prefixo aceita variações de escrita', () => {
  const re = regexPrefixo('ABT-01');
  for (const t of ['ABT-01', 'ABT 01', 'ABT-1', 'ABT01', 'ABT – 001']) assert.ok(new RegExp(re.source).test(t), t);
  assert.ok(!new RegExp(re.source).test('ABT-011'));
});

test('PDF em lista/blocos: número, nome completo, viatura não cadastrada e folga', async () => {
  const r = await lerPlanejamento({ pdf: pdf('planejamento-lista.pdf') }, VTS, MIL);
  assert.deepEqual(membros(r, 'ABT-01'), ['silva', 'souza']);
  assert.deepEqual(membros(r, 'UR-02'), ['pereira']);
  assert.deepEqual(membros(r, 'ASE-03'), ['andrade']);
  assert.deepEqual(membros(r, 'AT-07'), ['costa'], 'COSTA está na AT-07, que não está cadastrada');
  assert.equal(r.semViatura.find((s) => s.militarId === 'lima').motivo, 'folga');
  assert.deepEqual(r.viaturasNaoCadastradas, ['AT-07']);
  assert.deepEqual(r.naoEncontrados.map((n) => n.texto), ['999.888-7'], 'número de militar não cadastrado');
});

test('PDF em tabela: viaturas nas colunas', async () => {
  const r = await lerPlanejamento({ pdf: pdf('planejamento-tabela.pdf') }, VTS, MIL);
  assert.deepEqual(membros(r, 'ABT-01'), ['costa', 'silva', 'souza']);
  assert.deepEqual(membros(r, 'UR-02'), ['pereira']);
  assert.deepEqual(membros(r, 'ASE-03'), ['andrade']);
  assert.equal(r.semViatura[0].militarId, 'lima');
  assert.deepEqual(r.viaturasNaoCadastradas, [], 'data "5º BBM - 24/12" não é viatura');
});

test('texto colado e nome de guerra repetido não é adivinhado', async () => {
  const mil = [...MIL, { id: 'silva2', matricula: '7777777', nome: 'Carla Silva', nomeGuerra: 'SILVA', posto: '3º Sgt' }];
  const r = await lerPlanejamento({ texto: 'UR-02 - Sgt SILVA, Sd PEREIRA\nABT-01: Sd 777.777-7 e Cb Ana Souza' }, VTS, mil);
  assert.deepEqual(membros(r, 'UR-02'), ['pereira'], 'dois 3º Sgt SILVA: fica para o CBU escolher');
  assert.deepEqual(membros(r, 'ABT-01'), ['silva2', 'souza']);
});

test('PDF sem texto (escaneado) dá erro claro', async () => {
  // PDF mínimo válido sem nenhum texto
  const vazio = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
  await assert.rejects(lerPlanejamento({ pdf: vazio }, VTS, MIL), /escaneado/);
});

// ---------------------------------------------------------------- modelo 5º BBM
const VTS_5 = ['ABT 1111', 'ABTS 2222', 'UR 3333', 'ASL 4444', 'ABTS 5555', 'ASL 6666', 'ASL 7777'].map((p, i) => ({ id: `b${i}`, prefixo: p }));
const NOMES_5 = ['ALFA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF', 'HOTEL', 'INDIA', 'JULIETT', 'KILO', 'LIMAO', 'NOVEMBER', 'OSCAR', 'PAPA', 'QUEBEC'];
const MIL_5 = [
  ...NOMES_5.map((n, i) => ({ id: n.toLowerCase(), matricula: String(1100000 + i), nome: `Fulano ${n} Teste`, nomeGuerra: n, posto: 'Sd' })),
  { id: 'mcastro', matricula: '1199999', nome: 'Miguel Castro Teste', nomeGuerra: 'MIGUEL CASTRO', posto: 'Sd' },
];
const deVtr = (p, prefixo) => (p.viaturas.find((v) => v.prefixo === prefixo) || { membros: [] }).membros.map((m) => m.militarId).sort();
const AS_23H = Date.parse('2026-12-25T02:00:00Z'); // 23h em Brasília
const AS_10H = Date.parse('2026-12-24T13:00:00Z');

test('planejamento do 5º BBM: colunas, viaturas empilhadas, viatura no meio e dois períodos', async () => {
  const r = await lerPlanejamento({ pdf: pdf('planejamento-5bbm.pdf') }, VTS_5, MIL_5, { agora: AS_10H });
  assert.equal(r.periodos.length, 2);
  assert.equal(r.periodoSugerido, 0, 'às 10h vale o período até as 20h');
  const [dia, noite] = r.periodos;
  assert.deepEqual([dia.inicio, dia.fim, noite.inicio, noite.fim], [8, 20, 20, 8]);

  assert.deepEqual(deVtr(dia, 'ABT 1111'), ['alfa', 'foxtrot']);
  assert.deepEqual(deVtr(dia, 'ABTS 2222'), ['bravo', 'golf', 'kilo', 'november']);
  // a mesma guarnição tripula as viaturas empilhadas no cabeçalho
  assert.deepEqual(deVtr(dia, 'UR 3333'), ['charlie', 'hotel', 'limao']);
  assert.deepEqual(deVtr(dia, 'ASL 4444'), ['charlie', 'hotel', 'limao']);
  assert.deepEqual(deVtr(dia, 'ABTS 5555'), ['delta', 'india']);
  assert.deepEqual(deVtr(dia, 'ASL 6666'), ['echo', 'juliett', 'mcastro']);
  assert.deepEqual(deVtr(dia, 'ASL 7777'), ['oscar'], 'viatura no meio da coluna leva quem está abaixo dela');
  assert.deepEqual(dia.semViatura.map((s) => `${s.militarId}:${s.motivo}`).sort(), ['papa:coringa', 'quebec:auxiliar']);

  assert.deepEqual(deVtr(noite, 'ASL 7777'), ['oscar', 'papa']);
  assert.deepEqual(deVtr(noite, 'UR 8888'), ['charlie', 'hotel', 'limao']);
  assert.deepEqual(noite.viaturasNaoCadastradas, ['UR 8888']);
  assert.deepEqual(deVtr(noite, 'UR 3333'), [], 'UR 3333 não está no período da noite');

  const r2 = await lerPlanejamento({ pdf: pdf('planejamento-5bbm.pdf') }, VTS_5, MIL_5, { agora: AS_23H });
  assert.equal(r2.periodoSugerido, 1, 'às 23h vale o período das 20h às 08h');
});

test('planejamento do 5º BBM: nomes sem cadastro aparecem com posto e viatura', async () => {
  const semHotel = MIL_5.filter((m) => m.id !== 'hotel');
  const r = await lerPlanejamento({ pdf: pdf('planejamento-5bbm.pdf') }, VTS_5, semHotel, { agora: AS_10H });
  const h = r.periodos[0].naoCadastrados.find((n) => n.nomeGuerra === 'HOTEL');
  assert.ok(h, 'HOTEL listado como não cadastrado');
  assert.equal(h.posto, '3º SGT');
  assert.deepEqual(h.viaturas, ['UR 3333', 'ASL 4444']);
  assert.deepEqual(r.periodos[0].naoCadastrados.map((n) => n.texto), ['3º SGT HOTEL'], 'rodapé (férias, permuta) não entra');
});

test('nome de guerra repetido: o posto decide; nome diferente do cadastro: procura no nome completo', async () => {
  const mil = [
    { id: 'lima2sgt', matricula: '1000001', nome: 'Marcos Vinicius de Lima', nomeGuerra: 'LIMA', posto: '2º Sgt' },
    { id: 'limacb', matricula: '1000002', nome: 'Marcos Antonio de Lima', nomeGuerra: 'LIMA', posto: 'Cb' },
    { id: 'urbano', matricula: '1000003', nome: 'Mateus Antônio Urbano', nomeGuerra: 'URBANO', posto: 'Cb' },
    { id: 'bianchini', matricula: '1000004', nome: 'Mateus Nascimento Bianchini', nomeGuerra: 'BIANCHINI', posto: 'Sd' },
    { id: 'bolog', matricula: '1000005', nome: 'Mariana Bolognani Casella', nomeGuerra: 'BOLOGANI', posto: 'Sd' },
  ];
  const r = await lerPlanejamento({ texto: 'ABT-01: CB LIMA, CB MATEUS D, SD BOLOGNANI\nUR-02: 2º SGT LIMA, SD BIANCHINI' }, VTS, mil);
  assert.deepEqual(membros(r, 'ABT-01'), ['bolog', 'limacb', 'urbano']);
  assert.deepEqual(membros(r, 'UR-02'), ['bianchini', 'lima2sgt']);
  assert.equal(r.viaturas.find((v) => v.prefixo === 'ABT-01').membros.find((m) => m.militarId === 'urbano').por, 'nome completo (confira)');
});
