'use strict';
/**
 * Leitura do PDF (ou texto) do planejamento/escala: descobre quais militares
 * estão em cada viatura. O resultado é só uma PROPOSTA: o CBU confere e
 * corrige na tela antes de aplicar.
 *
 * Formatos reconhecidos (e misturas deles):
 *   1. Lista:   "ABT-01: 3º Sgt SILVA (123.456-7), Cb SOUZA ..."
 *   2. Blocos:  linha "ABT-01" seguida das linhas dos militares
 *   3. Tabela (planejamento do 5º BBM): colunas por quartel, com uma ou mais
 *      viaturas empilhadas no cabeçalho de cada coluna ("UR 1045 (B) C-01 /
 *      ASL 2276 (B) -03"), os militares abaixo e, às vezes, outra viatura no
 *      meio da coluna ("ASL 1096 (B) -03") com os militares dela embaixo.
 *      Militares da mesma célula vão para TODAS as viaturas empilhadas nela.
 *
 * Períodos: "PLANEJAMENTO ATÉ ÀS 20H" / "DAS 20H ÀS 08H" viram propostas
 * separadas (o CBU escolhe qual aplicar e pode agendar a troca).
 *
 * Rodapé (CORINGA, AUXILIAR CBU, FÉRIAS, PERMUTA, DIVERSOS, OBS...) não é guarnição.
 * Militares são reconhecidos pelo número de bombeiro ou pelo nome completo /
 * nome de guerra (só quando não há outro militar com o mesmo nome de guerra).
 * Nomes com posto ("2º SGT TORRES") que não estão cadastrados são listados.
 */

const SECOES_FORA = /\b(FOLGA|FOLGAS|FERIAS|AFASTAD[OA]S?|DISPENSAD[OA]S?|DISPENSA|LICENCA|LTS|ATESTADO|BAIXAD[OA]S?|EXPEDIENTE|SOBREAVISO|RESERVA)\b/;
// linhas que começam com estas palavras encerram a tabela (rodapé do planejamento)
const RODAPE = /^[\s→>\-–•*]*(CORINGA|AUXILIAR|AUX\.?\s*CBU|FERIAS|LICENCA|PERMUTAS?|DIVERSOS|OBS\b|OBSERVA|SOBREAVISO|CBU\s*:|SUPERVISOR|CH\b|FOLGAS?|AFASTAD|DISPENSA|ATESTADO|EXPEDIENTE|ESTAGIO|CURSO)/;

const POSTOS = /(?<![A-Z])(CEL|TC|TEN|MAJ|CAP|ASP|SUBTEN|SUB TEN|ST|SGT|CB|SD|AL)(?![A-Z])/;
const PALAVRAS_POSTO = new Set(['CEL', 'TC', 'TEN', 'MAJ', 'CAP', 'ASP', 'SUBTEN', 'ST', 'SGT', 'CB', 'SD', 'AL', 'BM', 'X', 'E']);
// "2º SGT TORRES", "SD FELIPE CASTRO SAO", "Cb BM 999.888-7 NOVATO"
const RE_POSTO_NOME = /(?<![A-Z0-9\-–])((?:(?<![\d\-–]\s?)\d\s*[º°ªO.]?\s*)?(?:TEN\s+CEL|SUB\s*TEN|CEL|TC|TEN|MAJ|CAP|ASP|ST|SGT|CB|SD))\.?\s+(?:BM\s+)?(?:[\d.\-]{5,}\s+)?([A-Z][A-Z']{1,}(?:\s+[A-Z][A-Z']{2,})?)/g;
const SOBRAS_NOME = new Set(['B', 'D', 'C', 'E', 'A', 'SAO', 'BM', 'OS']);

// tipos de viatura do CBMMG (para reconhecer viaturas ainda não cadastradas)
const TIPOS_VTR = ['ABT', 'ABTS', 'ABTF', 'ABS', 'ABP', 'ACA', 'AEM', 'AR', 'ASE', 'ASL', 'ASM', 'ASF', 'AT', 'ATP', 'ATR', 'AV', 'AP', 'AA', 'AAT', 'AE', 'UR', 'URSA', 'USA', 'USB', 'UTR', 'MR', 'CCI', 'AC', 'AF', 'AL', 'APH', 'VTR'];

const normalizar = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

const soDigitos = (s) => String(s || '').replace(/\D/g, '');
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "ABT-01" -> casa com "ABT 01", "ABT-1", "ABT01", "ABT – 001". */
function regexPrefixo(prefixo) {
  const partes = normalizar(prefixo).match(/[A-Z]+|\d+/g);
  if (!partes) return null;
  const corpo = partes.map((p) => (/^\d+$/.test(p) ? `0*${String(Number(p))}` : escapar(p))).join('[\\s\\-–./]*');
  return new RegExp(`(?<![A-Z0-9])${corpo}(?![0-9])`, 'g');
}

/** Extrai texto com posição de cada trecho (pdf.js), agrupado em linhas. */
async function linhasDoPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: false, isEvalSupported: false, disableFontFace: true, verbosity: 0 }).promise;
  const linhas = [];
  for (let p = 1; p <= Math.min(doc.numPages, 60); p++) {
    const pagina = await doc.getPage(p);
    const { items } = await pagina.getTextContent();
    const trechos = items
      .filter((it) => it.str && it.str.trim())
      .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0 }));
    // agrupa por altura (tolerância de 3 pt)
    trechos.sort((a, b) => b.y - a.y || a.x - b.x);
    const daPagina = [];
    let atual = null;
    for (const t of trechos) {
      if (!atual || Math.abs(atual.y - t.y) > 3) {
        atual = { pagina: p, y: t.y, itens: [] };
        daPagina.push(atual);
      }
      atual.itens.push(t);
    }
    for (const l of daPagina) {
      l.itens.sort((a, b) => a.x - b.x);
      linhas.push({ ...montarLinha(l), posicao: true });
    }
  }
  await doc.destroy();
  return linhas;
}

/** Texto simples (colado do WhatsApp, Word...): cada linha sem posição. */
function linhasDoTexto(texto) {
  return String(texto || '')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => ({ ...montarLinha({ pagina: 1, y: 0, itens: [{ str: l, x: 0, w: 0 }] }), posicao: false }));
}

/** Junta os trechos de uma linha guardando, para cada caractere, o x do trecho (célula) de onde veio. */
function montarLinha(l) {
  let texto = '';
  const x0s = [];
  let fimAnterior = null;
  for (const it of l.itens) {
    if (texto && (fimAnterior == null || it.x - fimAnterior > 1.5) && !texto.endsWith(' ')) {
      texto += ' ';
      x0s.push(it.x);
    }
    for (let i = 0; i < it.str.length; i++) x0s.push(it.x);
    texto += it.str;
    fimAnterior = it.x + it.w;
  }
  return { pagina: l.pagina, texto, norm: normalizar(texto), x0s };
}

function prepararCadastro(viaturas, militares) {
  const vts = viaturas.map((v) => ({ id: v.id, prefixo: v.prefixo, re: regexPrefixo(v.prefixo) })).filter((v) => v.re);
  const tipos = new Set(TIPOS_VTR);
  for (const v of viaturas) {
    const t = normalizar(v.prefixo).match(/^[A-Z]+/);
    if (t && t[0].length >= 2) tipos.add(t[0]);
  }
  const reTipos = new RegExp(`(?<![A-Z0-9])(${[...tipos].sort((a, b) => b.length - a.length).join('|')})\\s*([-–]?)\\s*(\\d{2,5})(?![0-9/])`, 'g');
  const porNumero = new Map();
  const porNome = [];
  const contagemGuerra = new Map();
  for (const m of militares) {
    const g = normalizar(m.nomeGuerra).trim();
    if (g.length >= 3) contagemGuerra.set(g, (contagemGuerra.get(g) || 0) + 1);
  }
  for (const m of militares) {
    const d = soDigitos(m.matricula);
    if (d.length >= 5) porNumero.set(d, m);
    const nomes = [];
    const completo = normalizar(m.nome).trim();
    if (completo.split(/\s+/).length >= 2) nomes.push({ s: completo, peso: 3 });
    const g = normalizar(m.nomeGuerra).trim();
    if (g.length >= 3 && contagemGuerra.get(g) === 1) nomes.push({ s: g, peso: 1 });
    for (const n of nomes) porNome.push({ m, peso: n.peso, re: new RegExp(`(?<![A-Z])${escapar(n.s).replace(/\s+/g, '\\s+')}(?![A-Z])`, 'g') });
  }
  // nomes mais longos primeiro (nome completo antes do de guerra)
  porNome.sort((a, b) => b.peso - a.peso || b.re.source.length - a.re.source.length);
  const todos = militares.map((m) => ({ m, posto: chavePosto(m.posto), guerra: normalizar(m.nomeGuerra).trim().replace(/\s+/g, ' '), nomes: normalizar(m.nome).split(/\s+/) }));
  return { vts, reTipos, porNumero, porNome, todos };
}

/** "2º Sgt", "2° SGT", "Sgt" -> { base: 'SGT', dig: '2' | null } */
function chavePosto(p) {
  const n = normalizar(p);
  const dig = (n.match(/\d/) || [null])[0];
  const base = /TEN\s*CEL|\bTC\b/.test(n) ? 'TC' : /SUB\s*TEN|\bST\b/.test(n) ? 'ST' : /CEL/.test(n) ? 'CEL' : /MAJ/.test(n) ? 'MAJ' : /CAP/.test(n) ? 'CAP' : /ASP/.test(n) ? 'ASP' : /TEN/.test(n) ? 'TEN' : /SGT/.test(n) ? 'SGT' : /\bCB\b/.test(n) ? 'CB' : /\bSD\b/.test(n) ? 'SD' : null;
  return { base, dig: base === 'TEN' || base === 'SGT' ? dig : null };
}
const mesmoPosto = (a, b) => a.base && a.base === b.base && (!a.dig || !b.dig || a.dig === b.dig);

/**
 * "CB LIMA" quando há mais de um LIMA: escolhe pelo posto. Se o nome de guerra
 * do cadastro for outro ("CB MATEUS" = Cb URBANO, Mateus Antônio Urbano), procura
 * o nome no nome completo de quem tem o mesmo posto. Só aceita se der um só.
 */
function resolverPorPosto(cad, posto, nome) {
  const p = chavePosto(posto);
  if (!p.base) return null;
  const alvo = normalizar(nome).trim().replace(/\s+/g, ' ');
  const porGuerra = cad.todos.filter((t) => t.guerra === alvo && mesmoPosto(t.posto, p));
  if (porGuerra.length === 1) return { militar: porGuerra[0].m, por: 'posto + nome de guerra' };
  if (porGuerra.length > 1) return null;
  const palavras = alvo.split(' ');
  const porNome = cad.todos.filter((t) => mesmoPosto(t.posto, p) && palavras.every((w) => t.nomes.includes(w)));
  if (porNome.length === 1) return { militar: porNome[0].m, por: 'nome completo (confira)' };
  return null;
}

/** Encontra viaturas, militares, nomes e números desconhecidos numa linha. */
function analisarLinha(l, cad) {
  const x = (i) => l.x0s[i] ?? 0;
  const viaturas = [];
  for (const v of cad.vts) {
    v.re.lastIndex = 0;
    for (const m of l.norm.matchAll(v.re)) viaturas.push({ id: v.id, prefixo: v.prefixo, pos: m.index, fim: m.index + m[0].length, x: x(m.index) });
  }
  // viaturas citadas mas não cadastradas (ex.: "ABTS 8576", "AT-07")
  cad.reTipos.lastIndex = 0;
  for (const m of l.norm.matchAll(cad.reTipos)) {
    if (viaturas.some((v) => m.index < v.fim && m.index + m[0].length > v.pos)) continue;
    viaturas.push({ id: null, prefixo: `${m[1]}${m[2] ? '-' : ' '}${m[3]}`, pos: m.index, fim: m.index + m[0].length, x: x(m.index) });
  }
  const ocupado = viaturas.map((v) => [v.pos, v.fim]);
  const livre = (ini, fim) => !ocupado.some(([a, b]) => ini < b && fim > a);

  const militares = [];
  const desconhecidos = [];
  // números de bombeiro: 5 a 9 dígitos, com ou sem pontos/traço (sem espaço nem barra,
  // para não juntar com datas e horários)
  const temPosto = POSTOS.test(l.norm);
  for (const m of l.norm.matchAll(/(?<![\d.\-])\d[\d.\-]{3,11}\d(?![\d])/g)) {
    const d = soDigitos(m[0]);
    if (d.length < 5 || d.length > 9 || !livre(m.index, m.index + m[0].length)) continue;
    const mil = cad.porNumero.get(d);
    if (mil) {
      militares.push({ militar: mil, pos: m.index, x: x(m.index), por: 'número' });
      ocupado.push([m.index, m.index + m[0].length]);
    } else if (temPosto && d.length >= 6 && d.length <= 8) desconhecidos.push({ texto: m[0].trim(), pos: m.index }); // provável militar não cadastrado
  }
  for (const n of cad.porNome) {
    if (militares.some((x) => x.militar.id === n.m.id)) continue;
    n.re.lastIndex = 0;
    for (const m of l.norm.matchAll(n.re)) {
      if (!livre(m.index, m.index + m[0].length)) continue;
      militares.push({ militar: n.m, pos: m.index, x: x(m.index), por: n.peso > 1 ? 'nome' : 'nome de guerra' });
      ocupado.push([m.index, m.index + m[0].length]);
      break;
    }
  }
  // o mesmo militar pode aparecer por número e por nome: fica uma vez
  const vistos = new Set();
  const unicos = militares.filter((x) => (vistos.has(x.militar.id) ? false : vistos.add(x.militar.id)));

  // "2º SGT TORRES" sem cadastro: posto + nome que não casou com ninguém
  const naoCadastrados = [];
  for (const m of l.norm.matchAll(RE_POSTO_NOME)) {
    const iNome = m.index + m[0].length - m[2].length;
    const fim = m.index + m[0].length;
    if (!livre(iNome, fim)) continue;
    const ocupadoPorMilitar = unicos.some((u) => u.pos >= m.index && u.pos < fim);
    if (ocupadoPorMilitar) continue;
    // nome com acento como está no PDF (o texto normalizado tem o mesmo tamanho quando o PDF vem em NFC)
    const original = l.texto.length === l.norm.length ? l.texto.slice(iNome, fim).toUpperCase() : m[2];
    const palavras = original.split(/\s+/).filter((p) => !PALAVRAS_POSTO.has(normalizar(p)));
    while (palavras.length > 1 && SOBRAS_NOME.has(normalizar(palavras[palavras.length - 1]))) palavras.pop();
    if (!palavras.length || SOBRAS_NOME.has(normalizar(palavras[0])) || palavras[0].length < 3) continue;
    const posto = m[1].replace(/\s+/g, ' ').replace(/^(\d)\s*[º°ªO.]?\s*/, '$1º ');
    const achado = resolverPorPosto(cad, posto, palavras.join(' ')) || (palavras.length > 1 ? resolverPorPosto(cad, posto, palavras[0]) : null);
    if (achado && !unicos.some((u) => u.militar.id === achado.militar.id)) {
      unicos.push({ ...achado, pos: m.index, x: x(m.index), comPosto: true, postoPdf: posto });
      ocupado.push([m.index, fim]);
      continue;
    }
    naoCadastrados.push({ texto: `${posto} ${palavras.join(' ')}`, posto, nomeGuerra: palavras.join(' '), pos: m.index, x: x(m.index) });
    ocupado.push([m.index, fim]);
  }
  // posto escrito antes do nome no PDF ("CB LIMA"): serve para descartar nomes soltos
  // (ex.: "SÃO JORGE" no cabeçalho) e para avisar quando o posto difere do cadastro
  for (const u of unicos) {
    if (u.postoPdf === undefined) {
      const antes = l.norm.slice(Math.max(0, u.pos - 22), u.pos);
      const pm = antes.match(/(?<![A-Z0-9\-–])((?:(?<![\d\-–]\s?)\d\s*[º°ªO.]?\s*)?(?:TEN\s+CEL|SUB\s*TEN|CEL|TC|TEN|MAJ|CAP|ASP|ST|SGT|CB|SD))\.?\s+(?:BM\s+)?(?:[\d.\-]{5,}\s+)?$/);
      u.postoPdf = pm ? pm[1].replace(/\s+/g, ' ').replace(/^(\d)\s*[º°ªO.]?\s*/, '$1º ') : null;
      u.comPosto = !!pm || u.por === 'número';
    }
    const cad = chavePosto(u.militar.posto);
    if (u.postoPdf && cad.base && !mesmoPosto(chavePosto(u.postoPdf), cad)) {
      u.postoDiferente = true;
      u.por = `${u.por} — no PDF está ${u.postoPdf}, confira`;
    }
  }
  return {
    viaturas: viaturas.sort((a, b) => a.pos - b.pos),
    militares: unicos.sort((a, b) => a.pos - b.pos),
    naoCadastrados,
    desconhecidos,
    rodape: RODAPE.test(l.norm),
    fora: l.norm.match(SECOES_FORA),
  };
}

/** "ATÉ ÀS 20H" / "DAS 20H ÀS 08H" -> { inicio, fim } (horas) */
function lerPeriodo(norm) {
  let m = norm.match(/\bDAS?\s*(\d{1,2})\s*(?:H|:00)\w*\s*(?:AS|A|ATE)\s*(?:AS\s*)?(\d{1,2})\s*(?:H|:00)/);
  if (m) return { inicio: Number(m[1]) % 24, fim: Number(m[2]) % 24 };
  m = norm.match(/\bATE\s*(?:AS|A)?\s*(\d{1,2})\s*(?:H|:00)/);
  if (m) return { inicio: null, fim: Number(m[1]) % 24 };
  m = norm.match(/\bA PARTIR DAS?\s*(\d{1,2})\s*(?:H|:00)/);
  if (m) return { inicio: Number(m[1]) % 24, fim: null };
  return null;
}

const horaEm = (ts) => Number(new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', hourCycle: 'h23', timeZone: process.env.TZ || 'America/Sao_Paulo' }).format(new Date(ts)));
const dentro = (h, p) => (p.inicio == null || p.fim == null ? false : p.inicio < p.fim ? h >= p.inicio && h < p.fim : h >= p.inicio || h < p.fim);

/**
 * Monta a proposta de distribuição (uma por período do planejamento).
 */
function interpretar(linhas, viaturas, militares, opcoes = {}) {
  const cad = prepararCadastro(viaturas, militares);
  const analises = linhas.map((l) => ({ l, a: analisarLinha(l, cad) }));

  // 1) divide em períodos
  const secoes = [];
  let atualSecao = { rotulo: 'Planejamento', inicio: null, fim: null, itens: [] };
  for (const it of analises) {
    const p = !it.a.rodape && !it.a.viaturas.length && !it.a.militares.length ? lerPeriodo(it.l.norm) : null;
    if (p) {
      if (atualSecao.itens.some((x) => x.a.viaturas.length || x.a.militares.length)) secoes.push(atualSecao);
      atualSecao = { rotulo: it.l.texto.trim().slice(0, 90), ...p, itens: [] };
      continue;
    }
    atualSecao.itens.push(it);
  }
  secoes.push(atualSecao);
  // completa horários: "até 20h" começa quando o outro período termina
  secoes.forEach((s, i) => {
    if (s.inicio == null && secoes.length > 1) s.inicio = secoes[(i - 1 + secoes.length) % secoes.length].fim;
    if (s.fim == null && secoes.length > 1) s.fim = secoes[(i + 1) % secoes.length].inicio;
  });

  const periodos = secoes.map((s, i) => ({ indice: i, rotulo: s.rotulo, inicio: s.inicio, fim: s.fim, ...interpretarSecao(s.itens, viaturas, cad) }));
  const h = horaEm(opcoes.agora || Date.now());
  let sugerido = periodos.findIndex((p) => dentro(h, p));
  if (sugerido < 0) sugerido = 0;
  return {
    linhas: linhas.length,
    amostra: linhas.slice(0, 80).map((l) => l.texto),
    periodos,
    periodoSugerido: sugerido,
    ...periodos[sugerido], // compatibilidade: campos do período sugerido no topo
  };
}

function interpretarSecao(itens, viaturasCadastradas, cad) {
  const destino = new Map(); // chave -> { viaturaId, prefixo, novo, membros, pendentes }
  const chave = (v) => v.id || `novo:${normalizar(v.prefixo).replace(/[^A-Z0-9]/g, '')}`;
  const alvo = (v) => {
    const k = chave(v);
    if (!destino.has(k)) destino.set(k, { viaturaId: v.id, prefixo: v.prefixo, novo: !v.id, membros: [], pendentes: [] });
    return destino.get(k);
  };
  const atribuido = new Set();
  const semViatura = [];
  const naoEncontrados = [];
  const naoCadastrados = [];

  const atribuir = (grupo, achado, linha) => {
    for (const v of grupo) {
      const d = alvo(v);
      if (!d.membros.some((m) => m.militarId === achado.militar.id)) d.membros.push({ militarId: achado.militar.id, nome: nomeDe(achado.militar), por: achado.por, linha });
    }
    atribuido.add(achado.militar.id);
  };
  const pendente = (grupo, nc, linha) => {
    const d = grupo ? grupo.map((v) => v.prefixo) : [];
    if (!naoCadastrados.some((x) => x.texto === nc.texto)) naoCadastrados.push({ texto: nc.texto, posto: nc.posto, nomeGuerra: nc.nomeGuerra, viaturas: d, linha });
    if (grupo) for (const v of grupo) alvo(v).pendentes.push(nc.texto);
  };
  const fora = (achado, linha, motivo) => {
    if (!semViatura.some((s) => s.militarId === achado.militar.id)) semViatura.push({ militarId: achado.militar.id, nome: nomeDe(achado.militar), linha, motivo });
  };

  // colunas da tabela: onde começam as células das pessoas (texto alinhado à esquerda)
  const xsPessoas = [];
  let noRodape = false;
  // se o planejamento escreve o posto antes dos nomes, nome solto sem posto não é militar
  const achados = itens.flatMap((i) => i.a.militares);
  if (achados.length >= 4 && achados.filter((m) => m.comPosto).length / achados.length >= 0.7) {
    itens = itens.map((i) => ({ ...i, a: { ...i.a, militares: i.a.militares.filter((m) => m.comPosto) } }));
  }
  for (const { l, a } of itens) {
    if (!l.posicao) continue;
    if (a.viaturas.length) noRodape = false;
    if (a.rodape) noRodape = true;
    if (noRodape) continue;
    for (const p of [...a.militares, ...a.naoCadastrados]) xsPessoas.push(p.x);
  }
  const colunas = [];
  for (const x of xsPessoas.sort((a, b) => a - b)) if (!colunas.length || x - colunas[colunas.length - 1] > 8) colunas.push(x);
  const colunaDe = (x) => {
    let c = colunas[0] ?? 0;
    for (const k of colunas) if (k <= x + 3) c = k;
    return c;
  };

  let modo = null; // 'tabela' | 'lista'
  let grupoLista = null; // viaturas do bloco atual (modo lista)
  let porColuna = new Map(); // coluna -> { grupo: [viaturas], comPessoas }
  let ignorar = false;
  let motivoFora = null;

  itens.forEach(({ l, a }, i) => {
    const n = i + 1;
    const { viaturas: vs, militares: ms, naoCadastrados: nc } = a;
    for (const d of a.desconhecidos) naoEncontrados.push({ texto: d.texto, linha: n, contexto: l.texto.slice(0, 120) });

    if (!vs.length && (a.rodape || a.fora)) {
      // rodapé / FOLGA / FÉRIAS...: quem vem depois não está em viatura
      ignorar = true;
      motivoFora = ((a.rodape && l.norm.match(RODAPE)[1]) || a.fora[1]).toLowerCase().replace(/\s+/g, ' ').replace(/[:.]$/, '');
      grupoLista = null;
      for (const m of ms) fora(m, n, motivoFora);
      return;
    }

    const tabela = l.posicao && colunas.length > 1 && (vs.length >= 2 || modo === 'tabela');
    if (vs.length && tabela) {
      if (modo !== 'tabela' || ignorar) porColuna = new Map();
      modo = 'tabela';
      ignorar = false;
      for (const v of vs) {
        const c = colunaDe(v.x);
        const st = porColuna.get(c);
        if (!st || st.comPessoas) porColuna.set(c, { grupo: [v], comPessoas: false });
        else st.grupo.push(v);
      }
    } else if (vs.length) {
      modo = 'lista';
      ignorar = false;
      if (!ms.length && !nc.length) {
        // linha só com viatura(s): os militares das linhas de baixo vão para ela(s)
        grupoLista = vs;
        return;
      }
      // "ABT-01 SILVA SOUZA  UR-02 COSTA": cada militar vai para a viatura à esquerda dele
      const daEsquerda = (pos) => {
        const antes = vs.filter((v) => v.pos < pos);
        return [antes.length ? antes[antes.length - 1] : vs[0]];
      };
      for (const m of ms) atribuir(daEsquerda(m.pos), m, n);
      for (const p of nc) pendente(daEsquerda(p.pos), p, n);
      grupoLista = [vs[vs.length - 1]];
      return;
    }

    // pessoas da linha
    if (ignorar) {
      for (const m of ms) fora(m, n, motivoFora);
      return;
    }
    const grupoDe = (x) => {
      if (modo === 'tabela') {
        const st = porColuna.get(colunaDe(x));
        if (!st) return null;
        st.comPessoas = true;
        return st.grupo;
      }
      return grupoLista;
    };
    for (const m of ms) {
      const g = grupoDe(m.x);
      if (g) atribuir(g, m, n);
      else fora(m, n, null);
    }
    for (const p of nc) {
      const g = grupoDe(p.x);
      if (g) pendente(g, p, n);
    }
  });

  // registradas que não apareceram também entram (vazias), para o CBU ver
  for (const v of viaturasCadastradas) alvo({ id: v.id, prefixo: v.prefixo });
  const lista = [...destino.values()];
  return {
    viaturas: lista,
    semViatura: semViatura.filter((s) => !atribuido.has(s.militarId)),
    naoEncontrados,
    naoCadastrados,
    conflitos: [],
    viaturasNaoCadastradas: lista.filter((v) => v.novo).map((v) => v.prefixo),
  };
}

function nomeDe(m) {
  return `${m.posto || ''} ${m.nomeGuerra || m.nome || ''}`.trim();
}

async function lerPlanejamento({ pdf, texto }, viaturas, militares, opcoes) {
  let linhas;
  if (pdf) {
    try {
      linhas = await linhasDoPdf(pdf);
    } catch (e) {
      const err = new Error('Não foi possível ler o PDF (arquivo protegido ou corrompido).');
      err.status = 400;
      throw err;
    }
    if (!linhas.length) {
      const err = new Error('Este PDF não tem texto (parece escaneado/foto). Use o PDF gerado no computador ou cole o texto do planejamento.');
      err.status = 400;
      throw err;
    }
  } else {
    linhas = linhasDoTexto(texto);
  }
  return interpretar(linhas, viaturas, militares, opcoes);
}

module.exports = { lerPlanejamento, interpretar, linhasDoTexto, regexPrefixo, normalizar, lerPeriodo };
