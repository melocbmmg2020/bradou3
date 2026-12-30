import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { lerServidor } from '../armazenamento';
import { cores } from '../tema';

export type VozGravada = { url: string; duracao: number } | null | undefined;

/** Botão para ouvir a mensagem de voz gravada pela central. */
export function OuvirVoz({ voz }: { voz: VozGravada }) {
  const player = useRef<AudioPlayer | null>(null);
  const [tocando, setTocando] = useState(false);
  useEffect(() => () => player.current?.remove(), []);
  if (!voz?.url) return null;

  async function alternar() {
    if (tocando && player.current) {
      player.current.pause();
      setTocando(false);
      return;
    }
    try {
      if (!player.current) {
        const base = await lerServidor();
        player.current = createAudioPlayer({ uri: voz!.url.startsWith('http') ? voz!.url : base + voz!.url });
        player.current.addListener('playbackStatusUpdate', (s) => {
          if (s.didJustFinish) setTocando(false);
        });
      }
      player.current.seekTo(0);
      player.current.play();
      setTocando(true);
    } catch {
      setTocando(false);
    }
  }

  return (
    <Pressable style={({ pressed }) => [e.botao, pressed && { opacity: 0.8 }]} onPress={alternar} accessibilityRole="button" accessibilityLabel="Ouvir mensagem de voz">
      <Text style={e.txt}>{tocando ? '⏸ PARAR' : `🎙️ OUVIR MENSAGEM DE VOZ (${Math.round(voz.duracao)} s)`}</Text>
    </Pressable>
  );
}

const e = StyleSheet.create({
  botao: { backgroundColor: cores.laranja1, borderRadius: 6, paddingVertical: 12, alignItems: 'center', marginTop: 10 },
  txt: { color: '#fff', fontWeight: '900', fontSize: 15, letterSpacing: 1 },
});
