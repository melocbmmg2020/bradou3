'use strict';
/**
 * Bradou 3.0 — servidor do app de chamado das guarnições (sem rastreamento).
 * Node.js 20+; única dependência: pdfjs-dist (leitura do PDF do planejamento).
 *
 *   PORT=8080 DATA=./data/db.json node src/index.js
 */
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('./store');
const { Telegram } = require('./telegram');
const { Servico, publico, erro, nomeDe, normalizarPapel, NIVEL, ROTULO_PAPEL, CONFIG_PADRAO, permissoes, podeAcionarViatura, podeEditarGuarnicao } = require('./servico');
const auth = require('./auth');
const { Voz } = require('./voz');
const { lerPlanejamento } = require('./planejamento');
const { ehLinkCurto, resolverLinkCurto } = require('./local');
const { Atualizacoes } = require('./atualizacoes');

const PORT = Number(process.env.PORT || 8080);
const ARQUIVO = process.env.DATA || path.join(__dirname, '..', 'data', 'db.json');
const PUBLICO = path.join(__dirname, '..', 'public');

const TENTATIVAS_MAX = 5; // erros seguidos de senha antes de bloquear
const BLOQUEIO_MIN = 15;

function criarApp({ store, servico, voz, chamarHttp, atualizacoes }) {
  atualizacoes = atualizacoes || new Atualizacoes(store);
  if (!servico.telegram) new Telegram(store, servico);
  const clientesSSE = new Map(); // res -> militar
  let pendenteSSE = null;
  servico.on('mudou', () => {
    // agrega rajadas de mudanças em um único envio a cada 400 ms
    if (pendenteSSE) return;
    pendenteSSE = setTimeout(() => {
      pendenteSSE = null;
      for (const [res, eu] of clientesSSE) res.write(`event: estado\ndata: ${JSON.stringify(servico.estadoDaCentral(eu))}\n\n`);
    }, 400);
  });

  const rotas = [];
  const rota = (metodo, padrao, papel, fn, limite) => {
    const chaves = [];
    const re = new RegExp('^' + padrao.replace(/:(\w+)/g, (_, k) => (chaves.push(k), '([^/]+)')) + '$');
    rotas.push({ metodo, re, chaves, papel, fn, limite: limite || 1e6 });
  };

  // ------------------------------------------------------------------ acesso
  // Login: número de bombeiro + 4 primeiros dígitos do CPF (só o hash fica guardado).
  // 5 erros seguidos bloqueiam a conta por 15 minutos; o mesmo vale por endereço IP.
  const falhasIp = new Map(); // ip -> { n, ate }
  rota('POST', '/api/login', null, ({ corpo, req }) => {
    const ip = ipDe(req);
    const app = String(req.headers['x-bradou-app'] || '').match(/app=([\w-]+)/)?.[1] || 'painel';
    const matricula = String(corpo.matricula || '').trim();
    const agora = Date.now();
    const fi = falhasIp.get(ip);
    if (fi && fi.ate > agora) {
      servico.registrarAcesso({ matricula, ok: false, motivo: 'IP bloqueado', ip, app });
      throw erro(429, `Muitas tentativas erradas. Tente de novo em ${Math.ceil((fi.ate - agora) / 60000)} min.`);
    }
    const m = store.militarPorMatricula(matricula);
    if (m && m.bloqueio && m.bloqueio.ate > agora) {
      servico.registrarAcesso({ matricula, militarId: m.id, ok: false, motivo: 'conta bloqueada', ip, app });
      throw erro(429, `Acesso bloqueado por excesso de tentativas. Tente de novo em ${Math.ceil((m.bloqueio.ate - agora) / 60000)} min ou peça ao CBU para redefinir.`);
    }
    const senha = String(corpo.senha || '').trim();
    if (!m || m.ativo === false || !auth.conferirSenha(senha, m.senhaHash)) {
      const f = falhasIp.get(ip) || { n: 0, ate: 0 };
      f.n += 1;
      if (f.n >= TENTATIVAS_MAX * 2) Object.assign(f, { n: 0, ate: agora + BLOQUEIO_MIN * 60000 });
      falhasIp.set(ip, f);
      if (m) {
        const b = (m.bloqueio = m.bloqueio && m.bloqueio.ate > agora ? m.bloqueio : { falhas: m.bloqueio?.falhas || 0, ate: 0 });
        b.falhas += 1;
        if (b.falhas >= TENTATIVAS_MAX) Object.assign(b, { falhas: 0, ate: agora + BLOQUEIO_MIN * 60000 });
        store.marcar();
      }
      servico.registrarAcesso({ matricula, militarId: m?.id || null, ok: false, motivo: !m ? 'número não cadastrado' : m.ativo === false ? 'militar inativo' : 'senha errada', ip, app });
      throw erro(401, 'Número de bombeiro ou senha inválida');
    }
    delete m.bloqueio;
    falhasIp.delete(ip);
    const token = auth.criarSessao(store, m.id);
    m.ultimoAcesso = { ts: agora, app };
    servico.registrarAcesso({ matricula: m.matricula, militarId: m.id, nome: nomeDe(m), ok: true, ip, app });
    return { token, militar: { ...publico(m), papel: normalizarPapel(m.papel), podeAcionar: (NIVEL[m.papel] || 1) >= 2, rotuloPapel: ROTULO_PAPEL[m.papel] } };
  });

  // Bradou Central (programa do PC): confere se é administrador para permitir
  // fechar o programa. Não cria sessão.
  rota('POST', '/api/conferir-admin', null, ({ corpo, req }) => {
    const m = store.militarPorMatricula(corpo.matricula || '');
    const ok = !!(m && m.ativo !== false && !(m.bloqueio && m.bloqueio.ate > Date.now()) && auth.conferirSenha(corpo.senha || '', m.senhaHash));
    servico.registrarAcesso({ matricula: String(corpo.matricula || ''), militarId: m?.id || null, ok, motivo: ok ? 'fechar Bradou Central' : 'fechar Bradou Central: senha errada', ip: ipDe(req), app: 'central-pc' });
    if (!ok) throw erro(401, 'Número de bombeiro ou senha inválida');
    return { admin: m.papel === 'admin', matricula: m.matricula };
  });

  rota('POST', '/api/logout', 'militar', ({ token, eu }) => {
    eu.pushToken = null;
    auth.encerrarSessao(store, token);
    return { ok: true };
  });

  // Só o administrador tem senha própria (os demais usam o início do CPF).
  rota('POST', '/api/senha', 'admin', ({ eu, corpo }) => {
    if (!auth.conferirSenha(corpo.atual || '', eu.senhaHash)) throw erro(400, 'Senha atual incorreta');
    if (String(corpo.nova || '').length < 8) throw erro(400, 'A nova senha do administrador deve ter ao menos 8 caracteres');
    eu.senhaHash = auth.hashSenha(corpo.nova);
    store.marcar();
    return { ok: true };
  });

  // Áudio falado do acionamento (baixado pela extensão de notificação do iOS).
  // Sem login: protegido por assinatura HMAC na URL.
  rota('GET', '/api/audio/:arquivo', null, async ({ params, url }) => {
    const id = params.arquivo.replace(/\.wav$/, '');
    if (!voz || !voz.conferir(id, url.searchParams.get('k'))) throw erro(403, 'Assinatura inválida');
    if (!(await voz.obter(id))) {
      const ac = store.acionamento(id); // servidor reiniciado: gera de novo
      if (ac) voz.preparar(ac, store.ocorrencia(ac.ocorrenciaId));
    }
    const wav = await voz.obter(id);
    if (!wav) throw erro(404, 'Áudio indisponível');
    return { __bruto: wav, tipo: 'audio/wav', nome: `${id}.wav`, inline: true };
  });

  // ------------------------------------------------------------ app militar
  rota('POST', '/api/push-token', 'militar', ({ eu, corpo }) => {
    // um token pertence a um único militar (aparelho trocou de dono)
    for (const m of store.db.militares) if (m.pushToken === corpo.token && m.id !== eu.id) m.pushToken = null;
    eu.pushToken = corpo.token || null;
    eu.plataforma = corpo.plataforma || null;
    if (corpo.versaoApp) eu.versaoApp = { versao: String(corpo.versaoApp).slice(0, 20), atualizacao: String(corpo.atualizacao || '').slice(0, 60), em: Date.now() };
    store.marcar();
    servico.emit('mudou', { tipo: 'militar', id: eu.id });
    return { ok: true };
  });

  // Espera longa (?v=<versão>&espera=25): responde na hora se algo mudou;
  // senão segura a conexão até mudar ou dar o tempo. É assim que o iPhone
  // instalado sem App Store (sem push) recebe o acionamento em ~1 s.
  rota('GET', '/api/me/estado', 'militar', async ({ eu, url, res }) => {
    const calcular = () => {
      const e = servico.estadoDoMilitar(eu);
      return { ...e, versao: crypto.createHash('sha1').update(JSON.stringify(e)).digest('base64url').slice(0, 16) };
    };
    const atual = calcular();
    const espera = Math.min(Number(url.searchParams.get('espera')) || 0, 30);
    if (!espera || url.searchParams.get('v') !== atual.versao) return atual;
    await new Promise((ok) => {
      let feito = false;
      const fim = () => {
        if (feito) return;
        feito = true;
        clearTimeout(limite);
        servico.off('mudou', aoMudar);
        res.off('close', fim);
        ok();
      };
      const aoMudar = () => setTimeout(fim, 300); // agrupa rajadas
      const limite = setTimeout(fim, espera * 1000);
      servico.on('mudou', aoMudar);
      res.on('close', fim); // app desconectou
    });
    return calcular();
  });

  // A POSTOS (para o alarme e avisa a todos)
  rota('POST', '/api/acionamentos/:id/ciencia', 'militar', ({ eu, params }) => servico.detalharAcionamento(servico.darCiencia(eu, params.id)));

  // ------------------------------------------------- central (CBU / oficial)
  rota('GET', '/api/central/estado', 'cbu', ({ eu }) => servico.estadoDaCentral(eu));

  // ------------------------------------------- atualização remota do app (expo-updates)
  const baseDe = (req) => {
    if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const local = /^(localhost|127\.|10\.|192\.168\.|\[::1\])/.test(host);
    const proto = String(req.headers['x-forwarded-proto'] || (local ? 'http' : 'https')).split(',')[0];
    return `${proto}://${host}`;
  };
  rota('GET', '/api/atualizacao/manifest', null, ({ req }) => {
    const r = atualizacoes.manifest(req.headers, baseDe(req));
    return { __bruto: r.corpo, status: r.status, cabecalhos: r.cabecalhos };
  });
  rota('GET', '/api/atualizacao/arquivo/:chave', null, ({ params }) => {
    const a = atualizacoes.arquivo(params.chave);
    if (!a) throw erro(404, 'Arquivo não encontrado');
    return { __bruto: a.buf, cabecalhos: { 'Content-Type': a.tipo, 'Cache-Control': 'public, max-age=31536000, immutable' } };
  });
  rota('GET', '/api/admin/atualizacao-app', 'admin', () => atualizacoes.listar());
  rota('POST', '/api/admin/atualizacao-app', 'admin', ({ eu, corpo }) => {
    const r = atualizacoes.instalar(corpo.arquivo, nomeDe(eu));
    servico.emit('mudou', {});
    return r;
  }, 60e6);
  rota('DELETE', '/api/admin/atualizacao-app/:runtime', 'admin', ({ params }) => (atualizacoes.remover(params.runtime), { ok: true }));

  // mensagem de voz gravada na central: baixada pelo celular com link assinado
  rota('GET', '/api/voz-gravada/:arquivo', null, ({ params, url }) => {
    const id = params.arquivo.replace(/\.wav$/, '');
    if (!servico.gravacoes.conferir(id, url.searchParams.get('k'))) throw erro(403, 'Assinatura inválida');
    const wav = servico.gravacoes.obter(id);
    if (!wav) throw erro(404, 'Gravação indisponível');
    return { __bruto: wav, tipo: 'audio/wav', nome: `${id}.wav`, inline: true };
  });

  rota('POST', '/api/chamados', 'cbu', async ({ eu, corpo }) => {
    // link curto do Google Maps (maps.app.goo.gl): descobre as coordenadas para o Waze
    let localResolvido = '';
    if (corpo.local && ehLinkCurto(corpo.local)) localResolvido = await resolverLinkCurto(String(corpo.local).trim(), { chamarHttp: chamarHttp || fetch }).catch(() => '');
    const r = servico.acionar({ ...corpo, localResolvido }, eu);
    return { ocorrencia: r.ocorrencia, acionamentos: r.acionamentos.map((a) => servico.detalharAcionamento(a)) };
  }, 4e6);

  const acionamentoDoMeuEscopo = (eu, id) => {
    const ac = store.acionamento(id);
    if (!ac) throw erro(404, 'Acionamento não encontrado');
    const v = store.viatura(ac.viaturaId);
    if (!podeAcionarViatura(eu, v || {})) throw erro(403, 'Esta viatura não é da sua unidade');
    return ac;
  };
  rota('POST', '/api/acionamentos/:id/realarmar', 'cbu', ({ eu, params }) => (acionamentoDoMeuEscopo(eu, params.id), { enviados: servico.realarmar(params.id) }));
  rota('POST', '/api/acionamentos/:id/encerrar', 'cbu', ({ eu, params }) => (acionamentoDoMeuEscopo(eu, params.id), servico.detalharAcionamento(servico.encerrar(params.id, eu))));

  rota('POST', '/api/militares/transferir', 'admin', ({ eu, corpo }) => ({ transferidos: servico.transferirMilitares(corpo.ids, corpo.unidadeId, eu) }));
  rota('POST', '/api/militares/lotacao-pelas-guarnicoes', 'admin', ({ eu }) => ({ definidos: servico.lotacaoPelasGuarnicoes(eu) }));
  rota('POST', '/api/militares', 'admin', ({ eu, corpo }) => ({ militar: publico(servico.salvarMilitar({ ...corpo, papelObrigatorio: true }, eu)) }));
  rota('POST', '/api/militares/:id/testar-push', 'cbu', ({ params }) => servico.testarPush(params.id));
  // Telegram (iPhone): robô configurado pelo administrador; o militar entra no robô com número BM + senha
  const militarOu404 = (id) => store.militar(id) || (() => { throw erro(404, 'Militar não encontrado'); })();
  rota('POST', '/api/militares/:id/testar-telegram', 'cbu', ({ params }) => servico.telegram.testar(militarOu404(params.id)));
  rota('DELETE', '/api/militares/:id/telegram', 'cbu', ({ params }) => (servico.telegram.desligar(militarOu404(params.id)), { ok: true }));
  rota('POST', '/api/admin/telegram', 'admin', async ({ corpo }) => {
    try {
      return await servico.telegram.configurar(corpo.token);
    } catch (e) {
      throw erro(e.status || 500, e.message);
    }
  });
  rota('DELETE', '/api/militares/:id', 'admin', ({ eu, params }) => (servico.removerMilitar(params.id, eu), { ok: true }));

  // Importação em lote: uma linha por militar
  //   número;nome completo;nome de guerra;posto;4 primeiros do CPF[;papel]
  rota('POST', '/api/militares/importar', 'admin', ({ eu, corpo }) => {
    const resultado = { criados: 0, atualizados: 0, erros: [] };
    // formato da tela "cadastrar quem falta" do planejamento: [{ matricula, nome, nomeGuerra, posto, cpf4 }]
    if (Array.isArray(corpo.militares)) {
      corpo.militares.forEach((d, i) => {
        try {
          if (store.militarPorMatricula(d.matricula)) throw new Error(`número ${d.matricula} já cadastrado`);
          servico.salvarMilitar({ matricula: d.matricula, nome: d.nome || d.nomeGuerra, nomeGuerra: d.nomeGuerra, posto: d.posto, cpf4: String(d.cpf4 || '') }, eu);
          resultado.criados++;
        } catch (e) {
          resultado.erros.push(`${d.posto || ''} ${d.nomeGuerra || ''} (linha ${i + 1}): ${e.message}`.trim());
        }
      });
      return resultado;
    }
    String(corpo.texto || '')
      .split(/\r?\n/)
      .forEach((linha, i) => {
        const c = linha.split(/[;\t]/).map((x) => x.trim());
        if (!linha.trim() || !/\d/.test(c[0] || '')) return; // cabeçalho ou linha vazia
        try {
          const existente = store.militarPorMatricula(c[0]);
          const papel = /admin/i.test(c[5] || '') ? 'admin' : /cbu|oficial|sub/i.test(c[5] || '') ? 'cbu' : /cobom/i.test(c[5] || '') ? 'cobom' : /sentinela/i.test(c[5] || '') ? 'sentinela' : undefined;
          servico.salvarMilitar({ id: existente?.id, matricula: c[0], nome: c[1], nomeGuerra: c[2], posto: c[3], cpf4: (c[4] || '').replace(/\D/g, '').slice(0, 4) || undefined, papel }, eu);
          resultado[existente ? 'atualizados' : 'criados']++;
        } catch (e) {
          resultado.erros.push(`Linha ${i + 1}: ${e.message}`);
        }
      });
    return resultado;
  });

  rota('POST', '/api/viaturas', 'cbu', ({ eu, corpo }) => {
    if (permissoes(eu).cadastraEstrutura) return servico.salvarViatura(corpo, eu);
    // CBU: só a guarnição das viaturas da própria unidade
    const v = corpo.id ? store.viatura(corpo.id) : null;
    if (!v || !podeEditarGuarnicao(eu, v)) throw erro(403, v ? 'Esta viatura não é da sua unidade' : 'Só o COBOM ou o administrador geral cadastra viaturas');
    if (Array.isArray(corpo.membros)) servico.definirMembros(v, corpo.membros, eu);
    return v;
  });
  const estrutura = (eu) => {
    if (!permissoes(eu).cadastraEstrutura) throw erro(403, 'Só o COBOM ou o administrador geral altera unidades e viaturas');
  };
  rota('DELETE', '/api/viaturas/:id', 'cbu', ({ eu, params }) => (estrutura(eu), servico.removerViatura(params.id), { ok: true }));
  rota('POST', '/api/unidades', 'cbu', ({ eu, corpo }) => (estrutura(eu), servico.salvarUnidade(corpo)));
  rota('POST', '/api/unidades/:id/mover', 'cbu', ({ eu, params, corpo }) => (estrutura(eu), servico.moverUnidade(params.id, Number(corpo.direcao))));
  rota('DELETE', '/api/unidades/:id', 'cbu', ({ eu, params }) => (estrutura(eu), servico.removerUnidade(params.id), { ok: true }));
  rota('POST', '/api/viaturas/:id/membros', 'cbu', ({ eu, params, corpo }) => {
    const v = store.viatura(params.id);
    if (!v) throw erro(404, 'Viatura não encontrada');
    if (!podeEditarGuarnicao(eu, v)) throw erro(403, 'Esta viatura não é da sua unidade');
    return servico.definirMembros(v, corpo.membros || [], eu, true, corpo.exclusivo === true);
  });

  // Planejamento em PDF (ou texto colado): devolve a proposta para conferência
  rota(
    'POST',
    '/api/planejamento/ler',
    'cbu',
    async ({ eu, corpo }) => {
      const p = permissoes(eu);
      if (!p.cadastraEstrutura && !p.editaGuarnicaoUnidade) throw erro(403, 'Sem permissão para importar o planejamento');
      const pdf = corpo.pdfBase64 ? Buffer.from(String(corpo.pdfBase64).replace(/^data:[^,]*,/, ''), 'base64') : null;
      if (!pdf && !String(corpo.texto || '').trim()) throw erro(400, 'Envie o PDF do planejamento ou cole o texto');
      if (pdf && pdf.subarray(0, 5).toString() !== '%PDF-') throw erro(400, 'O arquivo enviado não é um PDF');
      return lerPlanejamento({ pdf, texto: corpo.texto }, store.db.viaturas, store.db.militares.filter((m) => m.ativo !== false));
    },
    25e6,
  );
  rota('POST', '/api/planejamento/aplicar', 'cbu', ({ eu, corpo }) => ({ viaturas: servico.aplicarPlanejamento(corpo, eu), ignoradas: servico.ultimasIgnoradas || [] }));
  rota('POST', '/api/planejamento/cancelar-trocas', 'cbu', ({ eu }) => {
    const p = permissoes(eu);
    if (!p.cadastraEstrutura && !p.editaGuarnicaoUnidade) throw erro(403, 'Sem permissão');
    servico.cancelarTrocas();
    return { ok: true };
  });

  rota('GET', '/api/acessos', 'admin', ({ url }) => {
    const limite = Math.min(Number(url.searchParams.get('limite')) || 300, 2000);
    return (store.db.acessos || []).slice(-limite).reverse();
  });

  rota('GET', '/api/relatorio', 'cbu', () => {
    const linhas = [['chamado', 'natureza', 'complemento', 'viatura', 'acionada_por', 'acionada_em', 'todos_a_postos_em', 'tempo_ate_todos_seg', 'militar', 'a_postos_em', 'tempo_militar_seg', 'situacao_final']];
    const f = (t) => (t ? new Date(t).toLocaleString('pt-BR', { timeZone: process.env.TZ || 'America/Sao_Paulo' }) : '');
    for (const a of store.db.acionamentos) {
      const oc = store.ocorrencia(a.ocorrenciaId) || {};
      const t = a.tempos || {};
      const todos = t.todosAPostosEm ? Math.round((t.todosAPostosEm - t.acionadaEm) / 1000) : '';
      for (const id of a.membros) {
        const m = store.militar(id) || {};
        const c = a.ciencias[id];
        linhas.push([oc.numero, oc.natureza, oc.mensagem, a.guarnicaoNome, oc.criadoPorNome, f(t.acionadaEm), f(t.todosAPostosEm), todos, `${m.posto || ''} ${m.nomeGuerra || m.nome || id}`.trim(), f(c), c ? Math.round((c - t.acionadaEm) / 1000) : '', c ? 'a postos' : 'não respondeu']);
      }
    }
    const csv = linhas.map((l) => l.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    return { __bruto: '\uFEFF' + csv, tipo: 'text/csv; charset=utf-8', nome: 'chamados.csv' };
  });

  // --------------------------------------------------------------- admin
  rota('GET', '/api/admin/config', 'admin', () => servico.config());
  rota('POST', '/api/admin/config', 'admin', ({ corpo }) => {
    for (const k of Object.keys(CONFIG_PADRAO)) if (corpo[k] != null && isFinite(corpo[k]) && Number(corpo[k]) > 0) store.db.config[k] = Number(corpo[k]);
    if (corpo.cidadePadrao != null) store.db.config.cidadePadrao = String(corpo.cidadePadrao).trim().slice(0, 80);
    store.marcar();
    servico.emit('mudou', {});
    return servico.config();
  });

  // ----------------------------------------------------------------- HTTP
  async function tratar(req, res) {
    const url = new URL(req.url, 'http://x');
    cabecalhosSeguranca(res);

    if (req.method === 'OPTIONS') return responder(res, 204, null);

    if (url.pathname === '/api/central/stream' || url.pathname === '/api/painel/stream') return stream(req, res, url);

    if (!url.pathname.startsWith('/api/')) return estatico(url.pathname, res);

    for (const r of rotas) {
      if (r.metodo !== req.method) continue;
      const mm = url.pathname.match(r.re);
      if (!mm) continue;
      try {
        const params = Object.fromEntries(r.chaves.map((k, i) => [k, decodeURIComponent(mm[i + 1])]));
        const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || null;
        let eu = null;
        if (r.papel) {
          eu = auth.militarDoToken(store, token);
          if (!eu) throw erro(401, 'Sessão expirada. Entre novamente.');
          if ((NIVEL[eu.papel] || 1) < NIVEL[r.papel]) throw erro(403, 'Sem permissão');
          if (req.headers['x-bradou-app']) servico.registrarContato(eu, req.headers['x-bradou-app']);
        }
        const corpo = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await lerCorpo(req, r.limite) : {};
        const saida = await r.fn({ req, res, url, params, corpo, eu, token });
        if (res.destroyed || res.writableEnded) return;
        if (saida && saida.__bruto != null) {
          res.writeHead(saida.status || 200, saida.cabecalhos || { 'Content-Type': saida.tipo, 'Content-Disposition': `${saida.inline ? 'inline' : 'attachment'}; filename="${saida.nome}"`, 'Cache-Control': 'private, max-age=3600' });
          return res.end(saida.__bruto);
        }
        return responder(res, 200, saida);
      } catch (e) {
        if (!e.status) console.error(e);
        return responder(res, e.status || 500, { erro: e.status ? e.message : 'Erro interno' });
      }
    }
    return responder(res, 404, { erro: 'Rota não encontrada' });
  }

  function stream(req, res, url) {
    const eu = auth.militarDoToken(store, url.searchParams.get('token'));
    if (!eu || (NIVEL[eu.papel] || 1) < NIVEL.cbu) return responder(res, 401, { erro: 'Sem permissão' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`event: estado\ndata: ${JSON.stringify(servico.estadoDaCentral(eu))}\n\n`);
    clientesSSE.set(res, eu);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping);
      clientesSSE.delete(res);
    });
  }

  return { tratar, clientesSSE };
}

// ------------------------------------------------------------------ utils
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wav': 'audio/wav' };

function estatico(p, res) {
  const rel = p === '/' ? '/index.html' : p;
  const alvo = path.normalize(path.join(PUBLICO, rel));
  if (!alvo.startsWith(PUBLICO)) return responder(res, 403, { erro: 'Proibido' });
  fs.readFile(alvo, (err, buf) => {
    if (err) return responder(res, 404, { erro: 'Não encontrado' });
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(alvo)] || 'application/octet-stream' });
    res.end(buf);
  });
}

function ipDe(req) {
  const fwd = process.env.CONFIAR_PROXY === '1' ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  return fwd || req.socket.remoteAddress || '?';
}

function cabecalhosSeguranca(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Bradou-App');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
}

function responder(res, status, obj) {
  if (status === 204) {
    res.writeHead(204);
    return res.end();
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function lerCorpo(req, limite = 1e6) {
  return new Promise((ok, falha) => {
    let tam = 0;
    const partes = [];
    req.on('data', (c) => {
      tam += c.length;
      if (tam > limite) {
        falha(erro(413, 'Requisição muito grande'));
        req.destroy();
      } else partes.push(c);
    });
    req.on('end', () => {
      if (!partes.length) return ok({});
      try {
        ok(JSON.parse(Buffer.concat(partes).toString('utf8')));
      } catch {
        falha(erro(400, 'JSON inválido'));
      }
    });
    req.on('error', falha);
  });
}

function garantirAdmin(store) {
  if (store.db.militares.some((m) => m.papel === 'admin')) return;
  const matricula = process.env.ADMIN_MATRICULA || 'admin';
  const senha = process.env.ADMIN_SENHA || auth.senhaAleatoria();
  store.upsert('militares', { id: store.id(), matricula, nome: 'Administrador', nomeGuerra: 'Admin', posto: '', papel: 'admin', ativo: true, senhaHash: auth.hashSenha(senha) });
  store.salvarAgora();
  console.log('──────────────────────────────────────────────');
  console.log(` Administrador criado → número/usuário: ${matricula}`);
  if (!process.env.ADMIN_SENHA) console.log(` senha provisória: ${senha}  (troque no primeiro acesso)`);
  console.log('──────────────────────────────────────────────');
}

function iniciar() {
  const store = new Store(ARQUIVO);
  garantirAdmin(store);
  if (!store.db.config.segredoAudio) {
    store.db.config.segredoAudio = crypto.randomBytes(32).toString('hex');
    store.salvarAgora();
  }
  const voz = new Voz({ urlPublica: process.env.PUBLIC_URL, segredo: process.env.AUDIO_SEGREDO || store.db.config.segredoAudio });
  const servico = new Servico(store, { urlAudio: (ac, oc) => voz.preparar(ac, oc) });
  const app = criarApp({ store, servico, voz });
  servico.telegram.iniciar();
  if (servico.telegram.ativo()) console.log(`Telegram: robô @${servico.telegram.usuario()} ativo`);
  console.log(voz.ativo() ? `Áudio falado (iPhone): ativo, motor "${require('./voz').motor()}"` : 'Áudio falado (iPhone): desativado — defina PUBLIC_URL');
  setInterval(() => servico.tick(), 5000).unref();
  const srv = http.createServer(app.tratar);
  // HOST=127.0.0.1 no servidor da nuvem: só o túnel HTTPS (Tailscale Funnel) chega ao Bradou
  srv.listen(PORT, process.env.HOST || undefined, () => console.log(`Bradou 3.0 ouvindo em http://${process.env.HOST || 'localhost'}:${PORT}`));
  const sair = () => {
    store.salvarAgora();
    process.exit(0);
  };
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);
  return { store, servico, srv };
}

// BRADOU_INICIAR=1: iniciado pelo programa da central (Bradou Central, modo "este PC é o servidor").
if (require.main === module || process.env.BRADOU_INICIAR === '1') iniciar();

module.exports = { criarApp, garantirAdmin, iniciar };
