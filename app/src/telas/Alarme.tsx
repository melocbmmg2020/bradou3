import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Acionamento } from '../api';
import { Textura } from '../componentes/Identidade';
import { BotoesMapa } from '../componentes/BotoesMapa';
import { OuvirVoz } from '../componentes/OuvirVoz';
import { pararAlarme, textoFalado, tocarAlarme } from '../alarme';
import { cores } from '../tema';
import { alarmeNativoAndroid } from '../../modules/bradou-alarme';

type Props = { ac: Acionamento; eu: string; aoConfirmar: () => Promise<void>; teste?: boolean };

/**
 * Tela cheia de acionamento: bip + voz + vibração + tela e lanterna piscando,
 * até o militar tocar em "A POSTOS". Mostra quem da guarnição já está a postos.
 */
export default function Alarme({ ac, eu, aoConfirmar, teste }: Props) {
  useKeepAwake();
  const pisca = useRef(new Animated.Value(0)).current;
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [lanterna, setLanterna] = useState(false);
  const [permCamera] = useCameraPermissions();
  const texto = textoFalado(ac);
  const dados = {
    acionamentoId: ac.id,
    guarnicao: ac.guarnicaoNome,
    viatura: ac.viatura,
    natureza: ac.ocorrencia.natureza,
    endereco: ac.ocorrencia.endereco,
    mensagem: ac.ocorrencia.mensagem,
    obs: ac.ocorrencia.obs,
    teste: !!teste,
    mapa: ac.ocorrencia.local?.maps || '',
    waze: ac.ocorrencia.local?.waze || '',
    audioVoz: ac.ocorrencia.voz?.url || '',
  };

  useEffect(() => {
    tocarAlarme(texto, dados);
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pisca, { toValue: 1, duration: 350, useNativeDriver: false }),
        Animated.timing(pisca, { toValue: 0, duration: 350, useNativeDriver: false }),
      ]),
    );
    anim.start();
    // lanterna: 350 ms acesa / 350 ms apagada (mesmo ritmo da tela)
    const t = setInterval(() => setLanterna((l) => !l), 350);
    return () => {
      anim.stop();
      clearInterval(t);
      setLanterna(false);
      pararAlarme();
    };
    // o texto do chamado não muda depois de acionado; não reinicia o alarme
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pisca]);

  const fundo = pisca.interpolate({ inputRange: [0, 1], outputRange: [cores.vermelho, '#FFFFFF'] });
  const corTexto = pisca.interpolate({ inputRange: [0, 1], outputRange: ['#FFFFFF', cores.vermelho] });

  async function confirmar() {
    setEnviando(true);
    setErro('');
    try {
      pararAlarme();
      await aoConfirmar();
    } catch (e: any) {
      setErro(e.message + ' — tente novamente.');
      tocarAlarme(texto, dados);
    } finally {
      setEnviando(false);
    }
  }

  const { n, total } = ac.aPostos;

  return (
    <Animated.View style={[e.tela, { backgroundColor: fundo }]}>
      <Textura opacidade={2} />
      {permCamera?.granted && !alarmeNativoAndroid && (
        // Câmera invisível, usada só para controlar a lanterna (flash).
        <CameraView style={e.camera} facing="back" enableTorch={lanterna} animateShutter={false} />
      )}
      <View style={e.topo}>
        <Image source={require('../../assets/images/cbmmg.png')} style={{ width: 84, height: 84 }} />
        <Animated.Text style={[e.acionamento, { color: corTexto }]}>{teste ? 'TESTE DE ALARME' : 'ACIONAMENTO'}</Animated.Text>
        <Animated.Text style={[e.guarnicao, { color: corTexto }]}>
          {ac.guarnicaoNome}
          {ac.viatura ? ` · ${ac.viatura}` : ''}
        </Animated.Text>
      </View>

      <View style={e.caixa}>
        <Text style={e.natureza}>{ac.ocorrencia.natureza}</Text>
        {!!ac.ocorrencia.endereco && <Text style={e.endereco}>{ac.ocorrencia.endereco}</Text>}
        {!!ac.ocorrencia.mensagem && <Text style={e.mensagem}>🔊 {ac.ocorrencia.mensagem}</Text>}
        {!!ac.ocorrencia.obs && <Text style={e.obs}>{ac.ocorrencia.obs}</Text>}
        <BotoesMapa local={ac.ocorrencia.local} escuro />
        {!alarmeNativoAndroid && <OuvirVoz voz={ac.ocorrencia.voz} />}
      </View>

      <View style={e.guarnicaoCaixa}>
        <Text style={e.contador}>
          A POSTOS {n}/{total}
        </Text>
        <ScrollView style={{ maxHeight: 150 }}>
          {ac.membrosDetalhe.map((m) => (
            <Text key={m.id} style={e.membro}>
              {m.ciente ? '✅' : '⏳'} {m.posto} {m.nome}
              {m.id === eu ? ' (você)' : ''}
            </Text>
          ))}
        </ScrollView>
      </View>

      <Pressable style={({ pressed }) => [e.botao, pressed && { transform: [{ scale: 0.98 }] }]} onPress={confirmar} disabled={enviando} accessibilityRole="button" accessibilityLabel="A postos">
        {enviando ? <ActivityIndicator color={cores.vermelho} size="large" /> : <Text style={e.botaoTxt}>{teste ? 'ENCERRAR TESTE' : 'A POSTOS'}</Text>}
      </Pressable>
      {!!erro && <Text style={e.erro}>{erro}</Text>}
    </Animated.View>
  );
}

const e = StyleSheet.create({
  tela: { flex: 1, padding: 20, justifyContent: 'space-between', paddingTop: 40, paddingBottom: 36, gap: 10 },
  camera: { position: 'absolute', width: 2, height: 2, opacity: 0.01, top: 0, left: 0 },
  topo: { alignItems: 'center', gap: 4 },
  acionamento: { fontSize: 36, fontWeight: '900', letterSpacing: 3 },
  guarnicao: { fontSize: 22, fontWeight: '800' },
  caixa: { backgroundColor: cores.cinza1, padding: 16, borderRadius: 6, borderLeftWidth: 6, borderLeftColor: cores.laranja1 },
  natureza: { color: '#fff', fontSize: 24, fontWeight: '900' },
  endereco: { color: '#fff', fontSize: 17, marginTop: 6 },
  mensagem: { color: cores.laranja2, fontSize: 16, marginTop: 6, fontWeight: '700' },
  obs: { color: cores.offwhite, fontSize: 14, marginTop: 6 },
  guarnicaoCaixa: { backgroundColor: '#000000AA', padding: 12, borderRadius: 6 },
  contador: { color: '#fff', fontWeight: '900', fontSize: 18, letterSpacing: 2, marginBottom: 4 },
  membro: { color: '#fff', fontSize: 15, paddingVertical: 2 },
  botao: { backgroundColor: cores.verde, borderRadius: 8, paddingVertical: 26, alignItems: 'center', elevation: 8, borderWidth: 4, borderColor: '#fff' },
  botaoTxt: { color: '#fff', fontSize: 30, fontWeight: '900', letterSpacing: 4 },
  erro: { color: '#fff', backgroundColor: '#000A', padding: 6, textAlign: 'center', fontWeight: '700' },
});
