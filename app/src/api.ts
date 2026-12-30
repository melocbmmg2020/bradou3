import { Platform } from 'react-native';
import { lerServidor, lerToken, salvarToken } from './armazenamento';
import type { Status } from './tema';

export class ErroApi extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

export async function chamar<T = any>(metodo: 'GET' | 'POST', caminho: string, corpo?: unknown, tempoMs = 15000): Promise<T> {
  const [base, token] = await Promise.all([lerServidor(), lerToken()]);
  if (!/^https:\/\//i.test(base) && !__DEV__) throw new ErroApi(0, 'Configure um endereço HTTPS válido para o servidor.');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), tempoMs);
  try {
    const r = await fetch(base + caminho, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', 'X-Bradou-App': `app=expo&plataforma=${Platform.OS}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: ctl.signal,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && token) await salvarToken(null);
    if (!r.ok) throw new ErroApi(r.status, j.erro || `Erro HTTP ${r.status}`);
    return j as T;
  } catch (e: any) {
    if (e instanceof ErroApi) throw e;
    throw new ErroApi(0, e?.name === 'AbortError' ? 'Servidor não respondeu' : 'Sem conexão com o servidor');
  } finally {
    clearTimeout(t);
  }
}

// ----------------------------------------------------------------- tipos
export type Militar = { id: string; matricula: string; nome: string; nomeGuerra: string; posto: string; papel: 'militar' | 'cbu' | 'admin'; podeAcionar?: boolean; rotuloPapel?: string };

export type MembroDetalhe = { id: string; nome: string; posto: string; ciente: boolean; cienteEm?: number | null; semConexao?: boolean; semApp?: boolean };

export type Acionamento = {
  id: string;
  status: Status;
  rotulo: string;
  guarnicaoNome: string; // prefixo da viatura
  viatura: string; // descrição da viatura
  ocorrencia: { id: string; numero: string; natureza: string; mensagem?: string; endereco?: string; obs?: string; criadoPorNome?: string; local?: { texto: string; maps?: string | null; waze?: string | null } | null; voz?: { url: string; duracao: number } | null };
  tempos: { acionadaEm: number; todosAPostosEm?: number };
  aPostos: { n: number; total: number };
  alertas: { tipo: string; msg: string; militarId?: string }[];
  membrosDetalhe: MembroDetalhe[];
};

export type MinhaViatura = { id: string; prefixo: string; descricao: string; membros: { id: string; nome: string; posto: string; matricula: string }[] };

export type EstadoMilitar = {
  militar: Militar;
  minhasViaturas: MinhaViatura[];
  escalado: boolean;
  ativos: Acionamento[];
  versao?: string;
};

/** O militar já deu A POSTOS neste acionamento? */
export const estouAPostos = (a: Acionamento, eu: string) => !!a.membrosDetalhe.find((m) => m.id === eu)?.ciente;
