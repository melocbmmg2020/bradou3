/**
 * Identidade visual CBMMG — Manual de Identidade Visual, Guia de Aplicações (nov/2022).
 * Cores institucionais (p. 08) + cores do distintivo para semântica de status.
 */
export const cores = {
  laranja1: '#F47920',
  laranja2: '#F7941E',
  offwhite: '#F1E9E2',
  cinza1: '#434A4F',
  cinza2: '#606A70',
  branco: '#FFFFFF',
  // cores do distintivo (triângulo, círculo, machados, tocha)
  vermelho: '#D7141A',
  azul: '#1E4FA0',
  verde: '#2E7D32',
  amarelo: '#F2B705',
};

export type Status = 'ACIONADA' | 'A_POSTOS' | 'ENCERRADA';

export const corStatus: Record<Status, string> = {
  ACIONADA: cores.vermelho,
  A_POSTOS: cores.verde,
  ENCERRADA: '#999999',
};

/**
 * Fonte institucional: Creato Display (gratuita). Para usá-la, coloque os .otf em
 * assets/fonts e carregue com expo-font (ver README). Sem os arquivos, cai na
 * fonte do sistema com pesos equivalentes.
 */
export const fonte = {
  regular: undefined as string | undefined,
  negrito: undefined as string | undefined,
};

/** Unidade exibida no app — ajuste aqui para outra fração/batalhão. */
export const unidade = {
  sigla: '5º BBM',
  nome: '5º Batalhão de Bombeiros Militar',
  corporacao: 'Corpo de Bombeiros Militar de Minas Gerais',
};
