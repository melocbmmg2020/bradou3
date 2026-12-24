/**
 * Alarme de acionamento (app aberto / tela de alarme):
 *   bip intermitente → voz lendo o acionamento → bip → voz ... até "A POSTOS".
 * Junto: vibração 0,5 s / 0,5 s, brilho da tela no máximo (a tela pisca e a
 * lanterna pisca na própria tela de alarme).
 *
 * Com o app fechado quem toca é a notificação (som de alarme), reenviada pelo
 * servidor a cada ~40 s; ao tocar nela abre esta tela e a voz começa.
 */
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Speech from 'expo-speech';
import * as Brightness from 'expo-brightness';
import { Platform, Vibration } from 'react-native';
import { BradouAlarme, alarmeNativoAndroid, type DadosAlarme } from '../modules/bradou-alarme';

let player: AudioPlayer | null = null;
let rodando = false;
let geracao = 0;
let brilhoAnterior: number | null = null;

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Monta o texto falado a partir do acionamento. */
export function textoFalado(a: { guarnicaoNome: string; ocorrencia: { natureza: string; endereco?: string; mensagem?: string } }) {
  const partes = [`Atenção, ${soletrarSigla(a.guarnicaoNome)}.`, 'Acionamento.', `${a.ocorrencia.natureza}.`];
  if (a.ocorrencia.endereco) partes.push(`Endereço: ${a.ocorrencia.endereco}.`);
  if (a.ocorrencia.mensagem) partes.push(a.ocorrencia.mensagem);
  return partes.join(' ');
}

/** "ABT-01" → "A B T 01": a voz lê a sigla letra a letra em vez de inventar uma palavra. */
function soletrarSigla(s: string) {
  return s.replace(/\b([A-Z]{2,4})\b/g, (m) => m.split('').join(' ')).replace(/-/g, ' ');
}

function falar(texto: string, minhaGeracao: number) {
  return new Promise<void>((ok) => {
    if (minhaGeracao !== geracao) return ok();
    Speech.speak(texto, {
      language: 'pt-BR',
      rate: Platform.OS === 'ios' ? 0.5 : 0.95,
      pitch: 1.0,
      volume: 1.0,
      useApplicationAudioSession: true, // iOS: fala mesmo no modo silencioso
      onDone: () => ok(),
      onStopped: () => ok(),
      onError: () => ok(),
    });
    // segurança: se o motor de voz não avisar o fim, segue em frente
    setTimeout(ok, Math.min(30_000, 2_000 + texto.length * 110));
  });
}

async function bipes(n: number, minhaGeracao: number) {
  for (let i = 0; i < n && minhaGeracao === geracao; i++) {
    try {
      player?.seekTo(0);
      player?.play();
    } catch {
      /* ignora */
    }
    await espera(2_100); // o bip do Bradou dura 2 s
    try {
      player?.pause();
    } catch {
      /* ignora */
    }
    await espera(250);
  }
}

/**
 * No Android (build com o módulo nativo) quem toca é o serviço nativo: o mesmo
 * que dispara com o celular bloqueado — volume de alarme, voz, lanterna e a
 * tela de alarme sobre o bloqueio. No iOS (app aberto) toca aqui, em JS.
 */
export async function tocarAlarme(texto: string, dados?: DadosAlarme) {
  if (alarmeNativoAndroid && dados && BradouAlarme.iniciar(dados)) return;
  pararAlarme();
  const minha = ++geracao;
  rodando = true;
  try {
    await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' });
    if (!player) player = createAudioPlayer(require('../assets/sounds/alarme_curto.wav'));
    player.loop = false;
    player.volume = 1;
  } catch {
    /* sem áudio: segue com voz/vibração */
  }
  try {
    if (brilhoAnterior == null) brilhoAnterior = await Brightness.getBrightnessAsync();
    await Brightness.setBrightnessAsync(1);
  } catch {
    /* ignora */
  }
  Vibration.vibrate([0, 500, 500], true);

  while (rodando && minha === geracao) {
    await bipes(2, minha);
    if (minha !== geracao) break;
    await falar(texto, minha);
    await espera(700);
  }
}

export function pararAlarme() {
  if (Platform.OS !== 'web') BradouAlarme.parar(); // serviço nativo (Android) / AlarmKit (iOS)
  rodando = false;
  geracao++;
  Vibration.cancel();
  Speech.stop().catch(() => {});
  try {
    player?.pause();
  } catch {
    /* ignora */
  }
  if (brilhoAnterior != null) {
    const b = brilhoAnterior;
    brilhoAnterior = null;
    (Platform.OS === 'android' ? Brightness.restoreSystemBrightnessAsync() : Brightness.setBrightnessAsync(b)).catch(() => {});
  }
}
