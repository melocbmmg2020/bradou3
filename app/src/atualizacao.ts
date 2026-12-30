/**
 * Atualização remota do app (sem baixar o APK de novo).
 *
 * O administrador envia o pacote de atualização na central (ACESSOS → Ajustes);
 * o servidor do Bradou o entrega aos celulares pelo protocolo do expo-updates.
 * Só chegam atualizações feitas para a mesma parte nativa ("runtimeVersion"):
 * mudanças no alarme nativo continuam exigindo o APK completo.
 */
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

let ultimaVerificacao = 0;

/** Procura atualização; aplica na hora só se não houver alarme em andamento. */
export async function procurarAtualizacao(podeRecarregar: () => boolean) {
  if (__DEV__ || !Updates.isEnabled) return;
  if (Date.now() - ultimaVerificacao < 15 * 60 * 1000) return;
  ultimaVerificacao = Date.now();
  try {
    const r = await Updates.checkForUpdateAsync();
    if (!r.isAvailable) return;
    const f = await Updates.fetchUpdateAsync();
    // se houver chamado em andamento, a atualização fica para a próxima abertura do app
    if (f.isNew && podeRecarregar()) await Updates.reloadAsync();
  } catch {
    /* sem rede ou servidor sem atualização: tenta de novo mais tarde */
  }
}

/** Versão mostrada na central (ficha do militar). */
export function versaoDoApp() {
  return {
    versaoApp: String(Constants.expoConfig?.version || ''),
    atualizacao: Updates.isEnabled ? (Updates.isEmbeddedLaunch ? 'original do APK' : String(Updates.createdAt?.toISOString?.() || Updates.updateId || '')) : '',
  };
}
