'use strict';
/**
 * Envio de push pelo serviço do Expo (que entrega via FCM no Android e APNs no
 * iOS). As credenciais FCM/APNs ficam configuradas no projeto EAS do app;
 * o servidor só precisa, opcionalmente, do EXPO_ACCESS_TOKEN se o "enhanced
 * push security" estiver ativo no projeto.
 */
const URL_EXPO = 'https://exp.host/--/api/v2/push/send';

function montarAlarme(militar, ac, oc, tentativa, audio) {
  const critico = process.env.IOS_CRITICAL === '1';
  const titulo = `🚨 ACIONAMENTO — ${ac.guarnicaoNome}`;
  const corpo = `${oc.natureza}${oc.mensagem ? ' · ' + oc.mensagem : ''}`;
  const msg = {
    to: militar.pushToken,
    title: titulo,
    body: tentativa > 1 ? `[${tentativa}º aviso] ${corpo}` : corpo,
    // iOS: com Critical Alerts aprovado, toca mesmo no silencioso/Foco
    sound: critico ? { critical: true, name: 'alarme.wav', volume: 1 } : 'alarme.wav',
    priority: 'high',
    channelId: 'acionamento',
    mutableContent: true, // a extensão do iOS troca o som pelo áudio falado
    // "time-sensitive" fura o modo Foco; "critical" só com o entitlement da Apple
    interruptionLevel: critico ? 'critical' : 'time-sensitive',
    ttl: 300,
    data: {
      tipo: 'ACIONAMENTO',
      acionamentoId: ac.id,
      // lidos pelo alarme nativo do Android (voz alta) e pela extensão do iOS
      guarnicao: ac.guarnicaoNome,
      viatura: ac.viatura || '',
      natureza: oc.natureza,
      endereco: '',
      mensagem: oc.mensagem || '',
      obs: '',
      // localização da ocorrência: botões "Google Maps" e "Waze" na tela de alarme
      mapa: oc.local?.maps || '',
      waze: oc.local?.waze || '',
      localTexto: oc.local?.texto || '',
      // mensagem de voz gravada na central (link relativo ao servidor)
      audioVoz: oc.voz?.url || '',
      audio: audio || null,
      critico,
      ocorrenciaId: oc.id,
    },
    categoryId: 'acionamento',
  };
  if (militar.plataforma === 'android') return soDados(msg);
  return msg;
}

/**
 * Android: o acionamento vai SÓ COM DADOS (sem título/texto). Com título, o
 * Google entrega como "notificação" e, com a tela bloqueada, o próprio Android
 * a exibe sem acordar o app: tocava só o som do canal, sem voz, lanterna nem
 * tela de alarme. Só com dados, o alarme nativo do Bradou é sempre chamado.
 */
function soDados(msg) {
  const { title, body, sound, channelId, mutableContent, interruptionLevel, categoryId, ...resto } = msg;
  return { ...resto, data: { ...msg.data, titulo: title, corpo: body } };
}

function montarAviso(militar, titulo, corpo, data) {
  return {
    to: militar.pushToken,
    title: titulo,
    body: corpo,
    sound: 'default',
    priority: 'high',
    channelId: 'avisos',
    data: data || {},
  };
}

async function enviar(mensagens, log = console) {
  const validas = mensagens.filter((m) => m.to && /^Expo(nent)?PushToken\[/.test(m.to));
  if (!validas.length) return [];
  if (process.env.PUSH_DESLIGADO === '1') {
    log.info?.(`[push] (desligado) ${validas.length} mensagem(ns)`);
    return [];
  }
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  const resultados = [];
  for (let i = 0; i < validas.length; i += 100) {
    const lote = validas.slice(i, i + 100);
    try {
      const r = await fetch(URL_EXPO, { method: 'POST', headers, body: JSON.stringify(lote) });
      const j = await r.json().catch(() => ({}));
      resultados.push(...(j.data || []));
      if (!r.ok) log.warn?.('[push] erro HTTP', r.status, JSON.stringify(j).slice(0, 300));
    } catch (e) {
      log.warn?.('[push] falha de rede:', e.message);
    }
  }
  return resultados;
}

const URL_RECIBOS = 'https://exp.host/--/api/v2/push/getReceipts';

/** Recibos do Expo: dizem se o Google (FCM) / a Apple aceitaram a entrega. */
async function buscarRecibos(ids, log = console) {
  if (!ids.length || process.env.PUSH_DESLIGADO === '1') return {};
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  try {
    const r = await fetch(URL_RECIBOS, { method: 'POST', headers, body: JSON.stringify({ ids }) });
    const j = await r.json().catch(() => ({}));
    return j.data || {};
  } catch (e) {
    log.warn?.('[push] recibos:', e.message);
    return {};
  }
}

/** Texto curto, em português, para o erro que o Expo/Google devolveu. */
function explicarErro(t) {
  if (!t) return 'sem resposta do serviço de push';
  const cod = t.details?.error || '';
  const msg = t.message || '';
  if (cod === 'DeviceNotRegistered') return 'celular não registrado (app desinstalado ou reinstalado): abra o app e entre de novo';
  if (cod === 'InvalidCredentials') return 'credencial do Firebase inválida no Expo (FCM V1): confira a chave em expo.dev → Credentials';
  if (cod === 'MessageTooBig') return 'mensagem grande demais';
  if (cod === 'MessageRateExceeded') return 'muitas mensagens seguidas para este celular';
  if (cod === 'MismatchSenderId') return 'o app foi gerado com outro projeto do Firebase (google-services.json diferente)';
  return `${cod || 'erro'}${msg ? ': ' + msg : ''}`;
}

module.exports = { montarAlarme, montarAviso, enviar, buscarRecibos, explicarErro };
