/**
 * Leitura da janela do CAD (SIDS) para preencher o acionamento do Bradou.
 *
 * O Bradou Central (PC) fotografa a janela do CAD quando o operador aperta F9 e
 * o reconhecimento de texto do Windows devolve o texto. Aqui separamos:
 *   Localização, Complemento e Natureza Bombeiros (ou Polícia, se a de
 *   Bombeiros estiver vazia).
 * O que é falado: natureza, endereço e complemento. Número da chamada, código
 * da natureza e prioridade ficam de fora.
 */
(function (raiz) {
  'use strict';

  // palavras que o CAD escreve sem acento (a voz fala melhor com acento)
  const ACENTOS = {
    ARVORE: 'árvore', ARVORES: 'árvores', CAIDA: 'caída', CAIDO: 'caído', RESIDENCIA: 'residência', INCENDIO: 'incêndio',
    VEICULO: 'veículo', VEICULOS: 'veículos', TRANSITO: 'trânsito', SAUDE: 'saúde', PRE: 'pré', AGUA: 'água', GAS: 'gás',
    ELETRICO: 'elétrico', ELETRICA: 'elétrica', VITIMA: 'vítima', VITIMAS: 'vítimas', PUBLICA: 'pública', PUBLICO: 'público',
    COMERCIO: 'comércio', INDUSTRIA: 'indústria', OCORRENCIA: 'ocorrência', EMERGENCIA: 'emergência', AREA: 'área',
    LIQUIDO: 'líquido', INFLAMAVEL: 'inflamável', QUIMICO: 'químico', QUIMICA: 'química', BIOLOGICO: 'biológico',
    PREDIO: 'prédio', EDIFICIO: 'edifício', MEDICO: 'médico', ONIBUS: 'ônibus', CAMINHAO: 'caminhão', OBITO: 'óbito',
    CADAVER: 'cadáver', AQUATICO: 'aquático', CORREGO: 'córrego', POCO: 'poço', FIACAO: 'fiação', CRIANCA: 'criança',
    AUXILIO: 'auxílio', PERICIA: 'perícia', PSIQUIATRICO: 'psiquiátrico', SUBSTANCIA: 'substância', MATERIA: 'matéria',
    ANIMAIS: 'animais', REPTEIS: 'répteis', REPTIL: 'réptil', HIDRANTE: 'hidrante', CAO: 'cão', SAO: 'São', JOSE: 'José',
    JOAO: 'João', ANTONIO: 'Antônio', LAZARO: 'Lázaro', MARIA: 'Maria', UBERLANDIA: 'Uberlândia', ARAGUARI: 'Araguari',
    TUPACIGUARA: 'Tupaciguara', MONTE: 'Monte', ALEGRE: 'Alegre', PRACA: 'praça', AVENIDA: 'avenida', NUMERO: 'número',
    SITIO: 'sítio', CHACARA: 'chácara', FABRICA: 'fábrica', ESTACAO: 'estação', SOLICITACAO: 'solicitação',
  };
  const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'nas', 'nos', 'a', 'o', 'com', 'sobre', 'para', 'por']);

  function acentuar(palavra) {
    const P = palavra.toUpperCase();
    if (ACENTOS[P]) return ACENTOS[P];
    let s = palavra.toLowerCase();
    // terminações comuns: -CAO → -ção, -COES → -ções, -SAO → -são, -ENCIA → -ência
    s = s.replace(/cao$/, 'ção').replace(/coes$/, 'ções').replace(/sao$/, 'são').replace(/encia$/, 'ência').replace(/ancia$/, 'ância');
    return s;
  }

  /** "CORTE/PODA DE ARVORE CAIDA" → "Corte/poda de árvore caída" */
  function frase(texto) {
    const s = String(texto || '')
      .replace(/[A-Za-zÀ-ÿ]+/g, (p) => acentuar(p))
      .replace(/\s+/g, ' ')
      .trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /** "RUA ANTONIO LAZARO MACHADO, Nº 270 - SHOPPING PARK - UBERLANDIA" → "Rua Antônio Lázaro Machado, número 270, Shopping Park, Uberlândia" */
  function enderecoFalado(texto) {
    return String(texto || '')
      .replace(/\bN\s*[º°o]\.?\s*(?=\d)/gi, 'número ')
      .replace(/\s+-\s+/g, ', ')
      .replace(/[A-Za-zÀ-ÿ]+/g, (p, i) => {
        if (/^n[uú]mero$/i.test(p)) return 'número';
        if (/^[A-Z]{2,3}$/.test(p) && /^(MG|SP|GO|BH)$/.test(p)) return p;
        const a = acentuar(p);
        return MINUSCULAS.has(a) && i > 0 ? a : a.charAt(0).toUpperCase() + a.slice(1);
      })
      .replace(/\s+/g, ' ')
      .replace(/\s+,/g, ',')
      .trim();
  }

  /** Endereço para o mapa (sem o "Nº", que atrapalha a busca). */
  function enderecoMapa(texto) {
    return String(texto || '').replace(/\bN\s*[º°o]\.?\s*(?=\d)/gi, '').replace(/\s+/g, ' ').trim();
  }

  const vazio = (v) => !v || /^[-–—\s.]*$/.test(v);

  // rótulos da tela "Dados gerais" (tolerante a erros pequenos do reconhecimento de texto)
  const ROTULOS = [
    ['localizacao', /Locali[zs2]a[cç][aã]o\s*[:;]/i],
    ['complemento', /Comp[l1I]emento\s*[:;]/i],
    ['estabelecimento', /Estabe[l1I]ecimento\s*[:;]/i],
    ['referencia', /Refer[eê]ncia\s*[:;]/i],
    ['natBombeiros', /Natureza\s+Bombeiros\s*[:;]/i],
    ['natPolicia', /Natureza\s+Pol[ií]cia\s*[:;]/i],
    ['natPrisional', /Natureza\s+Prisional\s*[:;]/i],
    ['natSocio', /Natureza\s+Socioeducativo\s*[:;]/i],
    ['responsabilidade', /Responsabilidade\s+BM\s*[:;]/i],
    ['evento', /Evento\s*[:;]/i],
    ['fim', /\b(Hist[oó]ricos|Empenhos|Envolvidos|Ve[ií]culos)\b/],
  ];

  function separarCampos(texto) {
    const t = String(texto || '').replace(/\r/g, '');
    const achados = [];
    for (const [nome, re] of ROTULOS) {
      const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
      let m;
      while ((m = g.exec(t))) achados.push({ nome, ini: m.index, fim: m.index + m[0].length });
    }
    achados.sort((a, b) => a.ini - b.ini);
    const campos = {};
    achados.forEach((a, i) => {
      if (a.nome === 'fim' || campos[a.nome] != null) return;
      const prox = achados.slice(i + 1).find((b) => b.ini >= a.fim);
      campos[a.nome] = t.slice(a.fim, prox ? prox.ini : t.length).replace(/\s+/g, ' ').trim();
    });
    return campos;
  }

  /** "S06010 - CORTE/PODA DE ARVORE ... (C) (Prioridade: 1 - Alta)" → "Corte/poda de árvore ..." */
  function limparNatureza(n) {
    if (vazio(n)) return '';
    return frase(
      String(n)
        .replace(/\(\s*Prioridade[^)]*\)?/gi, '')
        .replace(/\(\s*[A-Z]\s*\)/g, '')
        .replace(/^\s*[A-Z]\s?\d{4,6}\s*[-–]\s*/, '')
        .trim(),
    );
  }

  /** Lê o texto da janela do CAD. Devolve null se não achar a localização nem a natureza. */
  function lerTextoCad(texto) {
    const c = separarCampos(texto);
    const natureza = limparNatureza(c.natBombeiros) || limparNatureza(c.natPolicia);
    const endereco = vazio(c.localizacao) ? '' : c.localizacao;
    if (!natureza && !endereco) return null;
    const complemento = vazio(c.complemento) ? '' : frase(c.complemento);
    const falado = [enderecoFalado(endereco), complemento].filter(Boolean).join(', ');
    return { natureza, endereco, complemento, falado, mapa: enderecoMapa(endereco), responsabilidade: vazio(c.responsabilidade) ? '' : c.responsabilidade };
  }

  const api = { lerTextoCad, separarCampos, limparNatureza, enderecoFalado, enderecoMapa, frase };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.BradouCad = api;
})(typeof window !== 'undefined' ? window : globalThis);
