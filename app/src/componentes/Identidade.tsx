import React from 'react';
import { Image, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Svg, { Defs, Path, Pattern, Polygon, Rect } from 'react-native-svg';
import { cores, unidade } from '../tema';

/** Textura de triângulos (Manual de Identidade Visual, p. 09). */
export function Textura({ cor = '#FFFFFF', opacidade = 1 }: { cor?: string; opacidade?: number }) {
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <Pattern id="tri" width={48} height={42} patternUnits="userSpaceOnUse">
          <Path d="M0 42 24 0 48 42z" fill={cor} fillOpacity={0.035 * opacidade} />
          <Path d="M24 0h24L36 21z" fill={cor} fillOpacity={0.06 * opacidade} />
          <Path d="M0 0h24L12 21z" fill={cor} fillOpacity={0.025 * opacidade} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#tri)" />
    </Svg>
  );
}

/** Vértice/seta — "movimento e dinamismo" (Manual, p. 06). */
export function Vertice({ largura = 70, altura = 70, cor = cores.laranja1, estilo }: { largura?: number; altura?: number; cor?: string; estilo?: ViewStyle }) {
  return (
    <Svg width={largura} height={altura} viewBox="0 0 100 100" style={estilo} pointerEvents="none">
      <Polygon points="0,0 55,0 100,50 55,100 0,100 45,50" fill={cor} />
    </Svg>
  );
}

export function Cabecalho({ direita }: { direita?: React.ReactNode }) {
  return (
    <View style={e.cab}>
      <Textura />
      <Image source={require('../../assets/images/cbmmg.png')} style={e.logo} accessibilityLabel="Distintivo do CBMMG" />
      <View style={{ flex: 1 }}>
        <Text style={e.titulo}>BRADOU</Text>
        <Text style={e.sub}>{unidade.sigla.toUpperCase()} · CBMMG</Text>
      </View>
      {direita}
      <Vertice largura={34} altura={56} estilo={{ marginRight: -16 }} />
    </View>
  );
}

const e = StyleSheet.create({
  cab: {
    backgroundColor: cores.cinza1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
    borderBottomWidth: 5,
    borderBottomColor: cores.laranja1,
    overflow: 'hidden',
  },
  logo: { width: 46, height: 46 },
  titulo: { color: cores.branco, fontSize: 24, fontWeight: '900', letterSpacing: 0.5 },
  sub: { color: cores.offwhite, fontSize: 11, letterSpacing: 3, opacity: 0.9 },
});
