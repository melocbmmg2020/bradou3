'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store');
const { Servico } = require('../src/servico');
const { Telegram } = require('../src/telegram');
const auth = require('../src/auth');

/** Telegram falso: guarda as chamadas e responde como a API real. */
function telegramFalso() {
  const chamadas = [];
  let id = 100;
  const bloqueados = new Set();
  const chamarHttp = async (token, metodo, corpo) => {
    chamadas.push({ metodo, corpo });
    if (metodo === 'getMe') return token.startsWith('123:') ? { ok: true, result: { username: 'bradou5bbm_bot' } } : { ok: false, error_code: 401, description: 'Unauthorized' };
    if (metodo === 'sendMessage' && bloqueados.has(corpo.chat_id)) return { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' };
    if (metodo === 'sendMessage') return { ok: true, result: { message_id: ++id, chat: { id: corpo.chat_id } } };
    return { ok: true, result: true };
  };
  return { chamadas, chamarHttp, bloqueados, enviadas: (chat) => chamadas.filter((c) => c.metodo === 'sendMessage' && c.corpo.chat_id === chat) };
}

function montar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bradou-tg-'));
  const store = new Store(path.join(dir, 'db.json'));
  let agora = 1_000_000;
  const servico = new Servico(store, { agora: () => agora, enviarPush: async () => [] });
  const tg = telegramFalso();
  const telegram = new Telegram(store, servico, { chamarHttp: tg.chamarHttp, log: { warn() {} } });
  const mil = (matricula, nomeGuerra, cpf4) => {
    const m = { id: `m${matricula}`, matricula, nome: nomeGuerra, nomeGuerra, posto: 'Sd', papel: 'militar', senhaHash: auth.hashSenha(cpf4), ativo: true };
    store.db.militares.push(m);
    return m;
  };
  const cbu = mil('900', 'CBU', '9999');
  cbu.papel = 'cbu';
  cbu.unidadeId = store.db.unidades[0].id;
  return { store, servico, telegram, tg, mil, cbu, avancar: (ms) => (agora += ms) };
}

const mensagem = (chat, text, message_id = 1) => ({ update_id: 1, message: { message_id, chat: { id: chat, type: 'private' }, text } });

test('telegram: configura o robô, militar entra com número BM + senha em duas mensagens', async () => {
  const { store, telegram, tg, mil } = montar();
  await assert.rejects(telegram.configurar('xyz'), /Chave inválida/);
  const r = await telegram.configurar('123:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  telegram.parar();
  assert.deepStrictEqual(r, { ativo: true, usuario: 'bradou5bbm_bot' });
  const m = mil('1793215', 'MELO', '1234');

  await telegram.tratar(mensagem(55, '1.793.215'));
  assert.match(tg.enviadas(55).at(-1).corpo.text, /senha/);
  await telegram.tratar(mensagem(55, '1234', 7));
  assert.strictEqual(m.telegramChatId, 55);
  assert.ok(tg.chamadas.some((c) => c.metodo === 'deleteMessage' && c.corpo.message_id === 7), 'apaga a mensagem com a senha');
  assert.match(tg.enviadas(55).at(-1).corpo.text, /Pronto/);
  const acesso = store.db.acessos.at(-1);
  assert.strictEqual(acesso.ok, true);
  assert.strictEqual(acesso.app, 'telegram');
});

test('telegram: senha errada usa o mesmo bloqueio da conta do login', async () => {
  const { telegram, tg, mil } = montar();
  await telegram.configurar('123:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  telegram.parar();
  const m = mil('555', 'SILVA', '4321');
  for (let i = 0; i < 5; i++) await telegram.tratar(mensagem(77, '555 0000'));
  assert.ok(m.bloqueio && m.bloqueio.ate > Date.now(), 'conta bloqueada após 5 erros');
  await telegram.tratar(mensagem(77, '555 4321'));
  assert.ok(!m.telegramChatId, 'bloqueada mesmo com a senha certa');
  assert.match(tg.enviadas(77).at(-1).corpo.text, /bloqueado|Muitas tentativas/);
});

test('telegram: acionamento chega com botão A POSTOS, reenvia e o botão vale como A POSTOS', async () => {
  const { store, servico, telegram, tg, mil, cbu, avancar } = montar();
  await telegram.configurar('123:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  telegram.parar();
  const m = mil('1793215', 'MELO', '1234');
  const outro = mil('2000', 'GABRIEL', '1111');
  await telegram.tratar(mensagem(55, '1793215 1234'));
  const v = servico.salvarViatura({ prefixo: 'ABTS 8576', unidadeId: cbu.unidadeId }, cbu);
  servico.definirMembros(v, [m.id, outro.id], cbu);

  const { acionamentos } = servico.acionar({ natureza: 'Incêndio em edificação', mensagem: 'Rua Tal, 100', viaturaIds: [v.id] }, cbu);
  await new Promise((ok) => setImmediate(ok));
  const ac = acionamentos[0];
  const alarme = tg.enviadas(55).at(-1).corpo;
  assert.match(alarme.text, /ACIONAMENTO — ABTS 8576/);
  assert.match(alarme.text, /Incêndio em edificação/);
  assert.match(alarme.text, /Rua Tal, 100/);
  assert.strictEqual(alarme.reply_markup.inline_keyboard[0][0].callback_data, `ap:${ac.id}`);

  // quem só tem Telegram não aparece como "sem app"
  const det = servico.detalharAcionamento(ac);
  assert.strictEqual(det.membrosDetalhe.find((x) => x.id === m.id).semApp, false);
  assert.strictEqual(det.membrosDetalhe.find((x) => x.id === outro.id).semApp, true);

  // reenvio
  avancar(41_000);
  servico.tick();
  await new Promise((ok) => setImmediate(ok));
  assert.match(tg.enviadas(55).at(-1).corpo.text, /2º aviso/);

  // botão A POSTOS
  await telegram.tratar({ update_id: 2, callback_query: { id: 'q1', data: `ap:${ac.id}`, message: { chat: { id: 55 } } } });
  assert.ok(ac.ciencias[m.id], 'A POSTOS registrado');
  const d2 = servico.detalharAcionamento(ac).membrosDetalhe.find((x) => x.id === m.id);
  assert.strictEqual(d2.origem, 'telegram');
  assert.ok(ac.eventos.some((e) => e.tipo === 'A_POSTOS' && /Telegram/.test(e.texto)));
  await new Promise((ok) => setTimeout(ok, 10));
  assert.ok(tg.chamadas.filter((c) => c.metodo === 'editMessageReplyMarkup').length >= 2, 'tira o botão das mensagens antigas');

  // depois do A POSTOS não reenvia mais
  const antes = tg.enviadas(55).length;
  avancar(41_000);
  servico.tick();
  await new Promise((ok) => setImmediate(ok));
  assert.strictEqual(tg.enviadas(55).length, antes);
  assert.ok(store.db.acessos.length > 0);
});

test('telegram: militar que bloqueou o robô é desconectado e a central mostra o erro', async () => {
  const { servico, telegram, tg, mil, cbu } = montar();
  await telegram.configurar('123:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  telegram.parar();
  const m = mil('1793215', 'MELO', '1234');
  await telegram.tratar(mensagem(55, '1793215 1234'));
  tg.bloqueados.add(55);
  const v = servico.salvarViatura({ prefixo: 'UR 1045', unidadeId: cbu.unidadeId }, cbu);
  servico.definirMembros(v, [m.id], cbu);
  servico.acionar({ natureza: 'Resgate', viaturaIds: [v.id] }, cbu);
  await new Promise((ok) => setTimeout(ok, 10));
  assert.ok(!m.telegramChatId);
  assert.strictEqual(m.ultimoTelegram.ok, false);
  assert.match(m.ultimoTelegram.erro, /bloqueou/);
});
