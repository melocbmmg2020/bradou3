import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Platform, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { Camera } from 'expo-camera';
import { chamar, Acionamento, EstadoMilitar, estouAPostos, Militar } from './src/api';
import { lerJSON, lerServidor, lerToken, limparTudo, salvarJSON } from './src/armazenamento';
import { BradouAlarme } from './modules/bradou-alarme';
import { ACAO_CIENCIA, configurarNotificacoes, registrarPush } from './src/notificacoes';
import { cores } from './src/tema';
import Login from './src/telas/Login';
import Inicio, { abrirAjustesBateria, Diagnostico } from './src/telas/Inicio';
import Alarme from './src/telas/Alarme';
import Central from './src/telas/Central';
import { procurarAtualizacao } from './src/atualizacao';

const DIAG_INICIAL: Diagnostico = { notificacoes: true, telaCheia: true, erroRede: '' };

function acionamentoDeTeste(estado: EstadoMilitar | null): Acionamento {
  const eu = estado?.militar;
  const v = estado?.minhasViaturas[0];
  return {
    id: 'teste',
    status: 'ACIONADA',
    rotulo: 'Teste',
    guarnicaoNome: v?.prefixo || 'ABT-01',
    viatura: v?.descricao || '',
    ocorrencia: { id: 'teste', numero: '0', natureza: 'Teste de alarme', mensagem: 'Confira se o som, a voz, a vibração e a lanterna funcionaram.' },
    tempos: { acionadaEm: Date.now() },
    aPostos: { n: 0, total: 1 },
    alertas: [],
    membrosDetalhe: eu ? [{ id: eu.id, nome: eu.nomeGuerra || eu.nome, posto: eu.posto, ciente: false }] : [],
  };
}

export default function App() {
  const [pronto, setPronto] = useState(false);
  const [militar, setMilitar] = useState<Militar | null>(null);
  const [estado, setEstado] = useState<EstadoMilitar | null>(null);
  const [diag, setDiag] = useState<Diagnostico>(DIAG_INICIAL);
  const [atualizando, setAtualizando] = useState(false);
  const [teste, setTeste] = useState(false);
  const [erroPush, setErroPush] = useState('');
  const [central, setCentral] = useState(false);
  const estadoRef = useRef<EstadoMilitar | null>(null);

  // ---------------------------------------------------------- inicialização
  useEffect(() => {
    (async () => {
      await configurarNotificacoes().catch(() => {});
      const token = await lerToken();
      if (token) {
        BradouAlarme.configurar(await lerServidor(), token);
        setMilitar(await lerJSON<Militar | null>('militar', null));
      }
      setPronto(true);
    })();
  }, []);

  // Registro do push: sem ele o alarme NÃO toca com o celular bloqueado. O erro aparece na tela.
  const tentarPush = useCallback(async () => {
    try {
      const t = await registrarPush();
      setErroPush(t ? '' : 'Notificações não permitidas para o Bradou');
    } catch (e: any) {
      setErroPush(String(e?.message || e || 'erro desconhecido'));
    }
  }, []);

  const atualizarDiag = useCallback(async (erroRede = '') => {
    const n = await Notifications.getPermissionsAsync();
    setDiag({ notificacoes: n.granted, telaCheia: Platform.OS !== 'android' || BradouAlarme.podeTelaCheia(), erroRede });
  }, []);

  const atualizar = useCallback(async () => {
    if (!(await lerToken())) {
      setMilitar(null);
      return;
    }
    try {
      const e = await chamar<EstadoMilitar>('GET', '/api/me/estado');
      setEstado(e);
      estadoRef.current = e;
      await salvarJSON('militar', e.militar);
      await atualizarDiag();
    } catch (err: any) {
      if (err.status === 401) {
        await limparTudo();
        setMilitar(null);
      } else {
        await atualizarDiag(err.message);
      }
    }
  }, [atualizarDiag]);

  // ---------------------------------------------------------- ciclo
  useEffect(() => {
    if (!militar) return;
    tentarPush();
    atualizar();
    const semChamado = () => !(estadoRef.current?.ativos || []).length;
    procurarAtualizacao(semChamado);
    let timer: ReturnType<typeof setTimeout>;
    const laço = () => {
      const ativos = estadoRef.current?.ativos || [];
      // enquanto alguém da guarnição não deu "a postos", atualiza a cada 3 s
      const aguardando = ativos.some((a) => a.aPostos.n < a.aPostos.total);
      timer = setTimeout(async () => {
        if (AppState.currentState === 'active') await atualizar();
        laço();
      }, aguardando ? 3000 : ativos.length ? 5000 : 20000);
    };
    laço();
    const subApp = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      atualizar();
      procurarAtualizacao(semChamado);
    });
    const subRecebida = Notifications.addNotificationReceivedListener(() => atualizar());
    const subResposta = Notifications.addNotificationResponseReceivedListener(async (r) => {
      const d = r.notification.request.content.data as any;
      if (r.actionIdentifier === ACAO_CIENCIA && d?.acionamentoId) {
        await chamar('POST', `/api/acionamentos/${d.acionamentoId}/ciencia`).catch(() => {});
      }
      atualizar();
    });
    return () => {
      clearTimeout(timer);
      subApp.remove();
      subRecebida.remove();
      subResposta.remove();
    };
  }, [militar, atualizar]);

  // ---------------------------------------------------------- ações
  async function corrigirPermissoes() {
    const n = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: true, allowCriticalAlerts: true },
    });
    // câmera: usada só para piscar a lanterna no alarme (iOS / app aberto)
    await Camera.requestCameraPermissionsAsync().catch(() => null);
    if (Platform.OS === 'ios' && BradouAlarme.alarmKitDisponivel()) await BradouAlarme.alarmKitAutorizar().catch(() => false);
    if (Platform.OS === 'android' && !BradouAlarme.podeTelaCheia()) {
      await new Promise<void>((ok) =>
        Alert.alert(
          'Alarme em tela cheia',
          'Para o alarme abrir sozinho sobre a tela bloqueada, permita "Notificações em tela cheia" para o Bradou.',
          [
            { text: 'Permitir', onPress: () => { BradouAlarme.abrirConfigTelaCheia(); ok(); } },
            { text: 'Depois', style: 'cancel', onPress: () => ok() },
          ],
        ),
      );
    }
    if (!n.granted) {
      Alert.alert('Permissão necessária', 'Ative as notificações do Bradou, senão o alarme não toca.', [
        { text: 'Abrir ajustes', onPress: () => Linking.openSettings() },
        { text: 'Depois', style: 'cancel' },
      ]);
    } else if (Platform.OS === 'android') {
      Alert.alert(
        'Bateria e "Não perturbe"',
        'Para o Android não interromper o Bradou, marque-o como "Sem restrições" no uso de bateria. Para o alarme subir o volume mesmo no "Não perturbe", dê ao Bradou acesso ao "Não perturbe".',
        [
          { text: 'Bateria', onPress: abrirAjustesBateria },
          ...(!BradouAlarme.temAcessoNaoPerturbe() ? [{ text: 'Não perturbe', onPress: () => BradouAlarme.abrirConfigNaoPerturbe() }] : []),
          { text: 'OK', style: 'cancel' as const },
        ],
      );
    }
    atualizar();
  }

  async function confirmar(ac: Acionamento) {
    await chamar('POST', `/api/acionamentos/${ac.id}/ciencia`);
    BradouAlarme.marcarAPostos(ac.id);
    BradouAlarme.parar();
    await Notifications.dismissAllNotificationsAsync().catch(() => {});
    await atualizar();
  }

  function sair() {
    Alert.alert('Sair do Bradou?', 'Você deixará de receber acionamentos neste aparelho.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sair',
        style: 'destructive',
        onPress: async () => {
          await chamar('POST', '/api/logout').catch(() => {});
          BradouAlarme.parar();
          BradouAlarme.configurar('', null);
          await limparTudo();
          setEstado(null);
          setMilitar(null);
          setCentral(false);
        },
      },
    ]);
  }

  // ---------------------------------------------------------- render
  if (!pronto) return <View style={{ flex: 1, backgroundColor: cores.cinza1 }} />;

  // alarme na tela enquanto houver chamado sem o meu A POSTOS (por cima até da central)
  const pendente = estado?.ativos.find((a) => !estouAPostos(a, estado.militar.id));

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={{ flex: 1, backgroundColor: pendente ? cores.vermelho : cores.cinza1 }} edges={['top']}>
        {!militar ? (
          <Login
            aoEntrar={async (m) => {
              setMilitar(m);
              await corrigirPermissoes();
            }}
          />
        ) : pendente ? (
          <Alarme ac={pendente} eu={estado!.militar.id} aoConfirmar={() => confirmar(pendente)} />
        ) : teste ? (
          <Alarme ac={acionamentoDeTeste(estado)} eu={estado?.militar.id || ''} teste aoConfirmar={async () => setTeste(false)} />
        ) : central && estado?.militar.podeAcionar ? (
          <Central aoVoltar={() => { setCentral(false); atualizar(); }} />
        ) : (
          <Inicio
            estado={estado}
            diag={diag}
            erroPush={erroPush}
            aoTentarPush={tentarPush}
            atualizando={atualizando}
            aoAtualizar={async () => {
              setAtualizando(true);
              await Promise.all([atualizar(), tentarPush()]);
              setAtualizando(false);
            }}
            aoCorrigirPermissoes={corrigirPermissoes}
            aoConfirmar={confirmar}
            aoAbrirCentral={() => setCentral(true)}
            aoSair={sair}
            aoTestar={() => setTeste(true)}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
