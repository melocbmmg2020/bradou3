import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';

// AFTER_FIRST_UNLOCK: o token precisa ser lido pela tarefa de push em 2º plano
// mesmo com a tela bloqueada.
const OPC_SEGURO: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

const K = {
  token: 'bradou.token',
  servidor: 'bradou.servidor',
  militar: 'bradou.militar',
  alarmKit: 'bradou.alarmKit',
};

export async function lerToken() {
  return SecureStore.getItemAsync(K.token, OPC_SEGURO);
}
export async function salvarToken(t: string | null) {
  if (t) await SecureStore.setItemAsync(K.token, t, OPC_SEGURO);
  else await SecureStore.deleteItemAsync(K.token, OPC_SEGURO);
}

export async function lerServidor(): Promise<string> {
  const s = await AsyncStorage.getItem(K.servidor);
  return (s || (Constants.expoConfig?.extra?.servidorPadrao as string) || '').trim().replace(/\/+$/, '');
}
export async function salvarServidor(url: string) {
  await AsyncStorage.setItem(K.servidor, url.trim().replace(/\/+$/, ''));
}

export async function lerJSON<T>(chave: keyof typeof K, padrao: T): Promise<T> {
  try {
    const v = await AsyncStorage.getItem(K[chave]);
    return v ? (JSON.parse(v) as T) : padrao;
  } catch {
    return padrao;
  }
}
export async function salvarJSON(chave: keyof typeof K, valor: unknown) {
  await AsyncStorage.setItem(K[chave], JSON.stringify(valor));
}

export async function limparTudo() {
  await salvarToken(null);
  await AsyncStorage.multiRemove([K.militar, K.alarmKit]);
}
