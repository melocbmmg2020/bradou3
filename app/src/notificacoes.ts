import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { chamar } from './api';
import { versaoDoApp } from './atualizacao';
import { cores } from './tema';

export const CANAL_ACIONAMENTO = 'acionamento';
export const CANAL_AVISOS = 'avisos';
export const CATEGORIA_ACIONAMENTO = 'acionamento';
export const ACAO_CIENCIA = 'CIENCIA';

/** Configura canais (Android) e categoria com o botão "Confirmar ciência". */
export async function configurarNotificacoes() {
  if (Platform.OS === 'android') {
    // Uso ALARM: toca no volume de alarme, que costuma ficar alto mesmo com o
    // celular no silencioso. "bypassDnd" só vale se o militar autorizar o app
    // em "Não perturbe" (o app orienta isso na tela inicial).
    await Notifications.setNotificationChannelAsync(CANAL_ACIONAMENTO, {
      name: 'Acionamentos',
      description: 'Alarme de acionamento da guarnição',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'alarme.wav',
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.ALARM,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
        flags: { enforceAudibility: true, requestHardwareAudioVideoSynchronization: false },
      },
      vibrationPattern: [0, 500, 500, 500, 500, 500, 500, 500],
      enableVibrate: true,
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      lightColor: cores.laranja1,
      enableLights: true,
    });
    await Notifications.setNotificationChannelAsync(CANAL_AVISOS, {
      name: 'Status da guarnição',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: cores.laranja1,
    });
  }
  await Notifications.setNotificationCategoryAsync(CATEGORIA_ACIONAMENTO, [
    {
      identifier: ACAO_CIENCIA,
      buttonTitle: 'A POSTOS',
      // No iOS a ação abre o app para garantir o envio; no Android vai em 2º plano.
      options: { opensAppToForeground: Platform.OS === 'ios', isAuthenticationRequired: false },
    },
  ]);

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function pedirPermissaoNotificacoes() {
  const atual = await Notifications.getPermissionsAsync();
  // No iOS pede sempre: o sistema só mostra o que ainda não foi decidido
  // (ex.: "Alertas Críticos" depois de atualizar para o build ios-critical).
  if (atual.granted && Platform.OS !== 'ios') return true;
  const r = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowSound: true, allowBadge: true, allowCriticalAlerts: true },
  });
  return r.granted;
}

/** Obtém o token de push e registra no servidor. */
export async function registrarPush(): Promise<string | null> {
  if (!Device.isDevice) return null;
  if (!(await pedirPermissaoNotificacoes())) return null;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  await chamar('POST', '/api/push-token', { token, plataforma: Platform.OS, ...versaoDoApp() });
  return token;
}
