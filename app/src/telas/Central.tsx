import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { lerServidor, lerToken } from '../armazenamento';
import { cores } from '../tema';

/**
 * Central de chamado (CBU, Sub-CBU, oficiais) dentro do app: a mesma página do
 * PC, já com o acesso de quem está logado (o token vai no endereço, após "#",
 * que não é enviado ao servidor nem fica em registros).
 */
export default function Central({ aoVoltar }: { aoVoltar: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    (async () => {
      const [base, token] = await Promise.all([lerServidor(), lerToken()]);
      setUrl(`${base}/#t=${token}`);
    })();
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: cores.offwhite }}>
      <View style={e.barra}>
        <Pressable onPress={aoVoltar} hitSlop={12}>
          <Text style={e.voltar}>‹ Meus chamados</Text>
        </Pressable>
        <Text style={e.titulo}>CENTRAL</Text>
      </View>
      {!!erro && (
        <Text style={e.erro} onPress={() => setErro('')}>
          {erro} (toque para tentar de novo)
        </Text>
      )}
      {url && !erro ? (
        <WebView
          source={{ uri: url }}
          originWhitelist={['https://*', 'http://*']}
          startInLoadingState
          renderLoading={() => <ActivityIndicator style={{ marginTop: 40 }} color={cores.laranja1} size="large" />}
          onError={(ev) => setErro(`Sem conexão com a central: ${ev.nativeEvent.description}`)}
          setSupportMultipleWindows={false}
          allowFileAccess={false}
          javaScriptEnabled
          domStorageEnabled
        />
      ) : null}
    </View>
  );
}

const e = StyleSheet.create({
  barra: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: cores.cinza1, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 4, borderBottomColor: cores.laranja1 },
  voltar: { color: '#fff', fontWeight: '700', fontSize: 16 },
  titulo: { color: cores.laranja2, fontWeight: '900', letterSpacing: 3 },
  erro: { backgroundColor: cores.vermelho, color: '#fff', padding: 10, fontWeight: '700' },
});
