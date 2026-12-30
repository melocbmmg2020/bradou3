import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { cores } from '../tema';

export type LocalOcorrencia = { texto: string; maps?: string | null; waze?: string | null } | null | undefined;

/** Abre a localização da OCORRÊNCIA no Google Maps ou no Waze (o Bradou não rastreia o militar). */
export function BotoesMapa({ local, escuro }: { local: LocalOcorrencia; escuro?: boolean }) {
  if (!local || (!local.maps && !local.waze)) return null;
  const abrir = (url?: string | null) => url && Linking.openURL(url).catch(() => {});
  return (
    <View style={e.linha}>
      {!!local.maps && (
        <Pressable style={({ pressed }) => [e.botao, { backgroundColor: cores.azul }, pressed && e.apertado]} onPress={() => abrir(local.maps)} accessibilityRole="link" accessibilityLabel="Abrir no Google Maps">
          <Text style={e.txt}>🗺️ GOOGLE MAPS</Text>
        </Pressable>
      )}
      {!!local.waze && (
        <Pressable style={({ pressed }) => [e.botao, { backgroundColor: escuro ? '#1BA6E0' : '#0F8CC4' }, pressed && e.apertado]} onPress={() => abrir(local.waze)} accessibilityRole="link" accessibilityLabel="Abrir no Waze">
          <Text style={e.txt}>🚗 WAZE</Text>
        </Pressable>
      )}
    </View>
  );
}

const e = StyleSheet.create({
  linha: { flexDirection: 'row', gap: 8, marginTop: 10 },
  botao: { flex: 1, borderRadius: 6, paddingVertical: 12, alignItems: 'center' },
  apertado: { opacity: 0.8 },
  txt: { color: '#fff', fontWeight: '900', fontSize: 15, letterSpacing: 1 },
});
