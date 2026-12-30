import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

type Nativo = {
  configurar(servidor: string, token: string | null): void;
  iniciar(json: string): boolean;
  parar(): void;
  tocando(): string | null;
  marcarAPostos(id: string): void;
  podeTelaCheia(): boolean;
  abrirConfigTelaCheia(): void;
  temAcessoNaoPerturbe(): boolean;
  abrirConfigNaoPerturbe(): void;
  alarmKitDisponivel?(): boolean;
  alarmKitAutorizar?(): Promise<boolean>;
  alarmKitDisparar?(titulo: string): Promise<boolean>;
};

const nativo = requireOptionalNativeModule<Nativo>('BradouAlarme');

export type DadosAlarme = {
  acionamentoId: string;
  guarnicao: string;
  viatura?: string;
  natureza: string;
  endereco?: string;
  mensagem?: string;
  obs?: string;
  teste?: boolean;
  mapa?: string;
  waze?: string;
  audioVoz?: string;
};

/** true no Android com o módulo nativo instalado (build EAS, não Expo Go). */
export const alarmeNativoAndroid = Platform.OS === 'android' && !!nativo;

export const BradouAlarme = {
  configurar: (servidor: string, token: string | null) => nativo?.configurar(servidor, token),
  iniciar: (d: DadosAlarme) => (nativo ? nativo.iniciar(JSON.stringify(d)) : false),
  parar: () => nativo?.parar(),
  tocando: () => nativo?.tocando() ?? null,
  marcarAPostos: (id: string) => nativo?.marcarAPostos(id),
  podeTelaCheia: () => nativo?.podeTelaCheia() ?? true,
  abrirConfigTelaCheia: () => nativo?.abrirConfigTelaCheia(),
  temAcessoNaoPerturbe: () => nativo?.temAcessoNaoPerturbe() ?? true,
  abrirConfigNaoPerturbe: () => nativo?.abrirConfigNaoPerturbe(),
  alarmKitDisponivel: () => !!nativo?.alarmKitDisponivel?.(),
  alarmKitAutorizar: async () => (nativo?.alarmKitAutorizar ? nativo.alarmKitAutorizar() : false),
  alarmKitDisparar: async (titulo: string) => (nativo?.alarmKitDisparar ? nativo.alarmKitDisparar(titulo) : false),
};
