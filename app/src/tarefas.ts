/**
 * Tarefa em segundo plano (push). Este módulo é importado no index.ts ANTES do
 * App, porque o sistema pode iniciar o JS só para executá-la (app fechado,
 * tela bloqueada). Não há rastreamento: só o A POSTOS tocado na notificação.
 */
import * as TaskManager from 'expo-task-manager';
import * as Notifications from 'expo-notifications';
import { chamar } from './api';
import { Platform } from 'react-native';
import { lerJSON, lerToken, salvarJSON } from './armazenamento';
import { BradouAlarme } from '../modules/bradou-alarme';
import { ACAO_CIENCIA } from './notificacoes';

export const TAREFA_PUSH = 'bradou-push';

// Push recebido com o app em 2º plano/fechado, ou botão "A POSTOS"
// tocado direto na notificação.
TaskManager.defineTask<Notifications.NotificationTaskPayload>(TAREFA_PUSH, async ({ data, error }) => {
  if (error || !data) return Notifications.BackgroundNotificationTaskResult.NoData;
  if (!(await lerToken())) return Notifications.BackgroundNotificationTaskResult.NoData;
  try {
    if ('actionIdentifier' in data) {
      const resp = data as unknown as Notifications.NotificationResponse;
      const d = resp.notification?.request?.content?.data as any;
      if (resp.actionIdentifier === ACAO_CIENCIA && d?.acionamentoId) {
        await chamar('POST', `/api/acionamentos/${d.acionamentoId}/ciencia`);
        await Notifications.dismissNotificationAsync(resp.notification.request.identifier).catch(() => {});
      }
    } else {
      const d = extrairDados(data);
      if (d?.tipo === 'ACIONAMENTO' && Platform.OS === 'ios') {
        // (o Android toca o alarme no serviço nativo, antes mesmo do JS)
        const estado = await chamar('GET', '/api/me/estado');
        await alarmKit(estado);
        return Notifications.BackgroundNotificationTaskResult.NewData;
      }
    }
  } catch {
    return Notifications.BackgroundNotificationTaskResult.Failed;
  }
  return Notifications.BackgroundNotificationTaskResult.NoData;
});

/**
 * iOS 26+ (EXPERIMENTAL, build "ios-alarmkit"): dispara um alarme do sistema,
 * em tela cheia na tela bloqueada, para cada acionamento ainda sem "a postos".
 */
async function alarmKit(estado: any) {
  if (!BradouAlarme.alarmKitDisponivel()) return;
  const eu = estado.militar?.id;
  const jaFeitos = new Set(await lerAlarmKit());
  for (const a of estado.ativos || []) {
    const ciente = (a.membrosDetalhe || []).some((m: any) => m.id === eu && m.ciente);
    if (ciente || jaFeitos.has(a.id)) continue;
    if (await BradouAlarme.alarmKitDisparar(`ACIONAMENTO ${a.guarnicaoNome}: ${a.ocorrencia.natureza}`)) jaFeitos.add(a.id);
  }
  await salvarAlarmKit([...jaFeitos].slice(-30));
}

const lerAlarmKit = () => lerJSON<string[]>('alarmKit', []);
const salvarAlarmKit = (ids: string[]) => salvarJSON('alarmKit', ids);

function extrairDados(data: any): any {
  // Formato varia entre plataformas/versões: procura o objeto "data" do Expo.
  const bruto = data?.data?.body ?? data?.data ?? data?.body ?? data;
  if (typeof bruto === 'string') {
    try {
      return JSON.parse(bruto);
    } catch {
      return null;
    }
  }
  if (bruto?.dataString) {
    try {
      return JSON.parse(bruto.dataString);
    } catch {
      return null;
    }
  }
  return bruto;
}

Notifications.registerTaskAsync(TAREFA_PUSH).catch(() => {});
