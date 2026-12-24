import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { chamar, Militar } from '../api';
import { lerServidor, salvarJSON, salvarServidor, salvarToken } from '../armazenamento';
import { Textura, Vertice } from '../componentes/Identidade';
import { BradouAlarme } from '../../modules/bradou-alarme';
import { cores, unidade } from '../tema';

export default function Login({ aoEntrar }: { aoEntrar: (m: Militar) => void }) {
  const [matricula, setMatricula] = useState('');
  const [senha, setSenha] = useState('');
  const [servidor, setServidor] = useState('');
  const [verServidor, setVerServidor] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    lerServidor().then(setServidor);
  }, []);

  async function entrar() {
    setErro('');
    setCarregando(true);
    try {
      await salvarServidor(servidor);
      const r = await chamar<{ token: string; militar: Militar }>('POST', '/api/login', { matricula: matricula.trim(), senha });
      await salvarToken(r.token);
      BradouAlarme.configurar(await lerServidor(), r.token);
      await salvarJSON('militar', r.militar);
      aoEntrar(r.militar);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <View style={e.fundo}>
      <Textura />
      <Vertice largura={260} altura={420} estilo={e.vertice} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={e.centro} keyboardShouldPersistTaps="handled">
          <View style={e.cartao}>
            <View style={e.marca}>
              <Image source={require('../../assets/images/cbmmg.png')} style={{ width: 78, height: 78 }} />
              <View style={{ flex: 1 }}>
                <Text style={e.titulo}>BRADOU</Text>
                <Text style={e.sub}>CHAMADO DAS GUARNIÇÕES</Text>
                <Text style={e.sub2}>{unidade.nome}</Text>
              </View>
            </View>

            <Text style={e.rotulo}>NÚMERO DE BOMBEIRO</Text>
            <TextInput style={e.campo} value={matricula} onChangeText={setMatricula} autoCapitalize="none" autoCorrect={false} keyboardType="number-pad" textContentType="username" placeholder="Ex.: 1234567" />
            <Text style={e.rotulo}>SENHA · 4 PRIMEIROS NÚMEROS DO CPF</Text>
            <TextInput style={e.campo} value={senha} onChangeText={setSenha} secureTextEntry keyboardType="number-pad" textContentType="password" onSubmitEditing={entrar} placeholder="••••" />

            {verServidor ? (
              <>
                <Text style={e.rotulo}>ENDEREÇO DO SERVIDOR (HTTPS)</Text>
                <TextInput style={e.campo} value={servidor} onChangeText={setServidor} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://..." />
              </>
            ) : (
              <Pressable onPress={() => setVerServidor(true)}>
                <Text style={e.link}>Configurar servidor</Text>
              </Pressable>
            )}

            <Pressable style={({ pressed }) => [e.botao, pressed && { opacity: 0.8 }]} onPress={entrar} disabled={carregando}>
              {carregando ? <ActivityIndicator color="#fff" /> : <Text style={e.botaoTxt}>ENTRAR</Text>}
            </Pressable>
            {!!erro && <Text style={e.erro}>{erro}</Text>}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const e = StyleSheet.create({
  fundo: { flex: 1, backgroundColor: cores.cinza1 },
  vertice: { position: 'absolute', left: -120, top: 60, opacity: 0.95 },
  centro: { flexGrow: 1, justifyContent: 'center', padding: 22 },
  cartao: { backgroundColor: cores.cinza1, borderTopWidth: 6, borderTopColor: cores.laranja1, padding: 22, elevation: 10, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 20, shadowOffset: { width: 0, height: 10 } },
  marca: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 18 },
  titulo: { color: '#fff', fontSize: 30, fontWeight: '900' },
  sub: { color: cores.offwhite, fontSize: 11, letterSpacing: 2.5 },
  sub2: { color: cores.laranja2, fontSize: 12, marginTop: 4, fontWeight: '700' },
  rotulo: { color: cores.offwhite, fontSize: 12, fontWeight: '700', marginTop: 14, marginBottom: 6, letterSpacing: 0.5 },
  campo: { backgroundColor: '#fff', borderRadius: 4, paddingHorizontal: 12, paddingVertical: 12, fontSize: 17, color: cores.cinza1 },
  link: { color: cores.laranja2, marginTop: 14, textDecorationLine: 'underline' },
  botao: { backgroundColor: cores.laranja1, borderRadius: 4, paddingVertical: 16, alignItems: 'center', marginTop: 22 },
  botaoTxt: { color: '#fff', fontWeight: '900', letterSpacing: 2, fontSize: 16 },
  erro: { color: '#FFB4A8', fontWeight: '700', marginTop: 12 },
});
