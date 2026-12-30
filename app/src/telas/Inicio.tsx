import React from 'react';
import { Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Acionamento, EstadoMilitar, estouAPostos } from '../api';
import { Cabecalho, Vertice } from '../componentes/Identidade';
import { BotoesMapa } from '../componentes/BotoesMapa';
import { OuvirVoz } from '../componentes/OuvirVoz';
import { cores } from '../tema';

export type Diagnostico = { notificacoes: boolean; telaCheia: boolean; erroRede: string };

type Props = {
  estado: EstadoMilitar | null;
  diag: Diagnostico;
  erroPush: string;
  aoTentarPush: () => void;
  atualizando: boolean;
  aoAtualizar: () => void;
  aoCorrigirPermissoes: () => void;
  aoConfirmar: (ac: Acionamento) => void;
  aoAbrirCentral: () => void;
  aoSair: () => void;
  aoTestar: () => void;
};

const duracao = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}min ${String(s % 60).padStart(2, '0')}s`;
};

export default function Inicio(p: Props) {
  const { estado, diag } = p;
  const m = estado?.militar;
  const pendencias = [
    !diag.notificacoes ? 'Notificações bloqueadas — você NÃO receberá o alarme' : null,
    Platform.OS === 'android' && !diag.telaCheia ? 'Alarme em tela cheia não permitido' : null,
  ].filter(Boolean) as string[];

  return (
    <View style={{ flex: 1, backgroundColor: cores.offwhite }}>
      <Cabecalho
        direita={
          <Pressable onPress={p.aoSair} hitSlop={10}>
            <Text style={{ color: '#fff', fontWeight: '700' }}>Sair</Text>
          </Pressable>
        }
      />
      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={p.atualizando} onRefresh={p.aoAtualizar} tintColor={cores.laranja1} />}>
        <Text style={e.ola}>
          {m?.posto} {m?.nomeGuerra || m?.nome}
        </Text>
        <Text style={e.papel}>
          Nº {m?.matricula} · {m?.rotuloPapel || 'Militar'}
        </Text>

        {m?.podeAcionar && (
          <Pressable onPress={p.aoAbrirCentral} style={[e.central]}>
            <Vertice largura={60} altura={90} cor="#FFFFFF22" estilo={{ position: 'absolute', right: -6, top: 0 }} />
            <Text style={e.centralTit}>🚨 CENTRAL</Text>
            <Text style={e.centralSub}>Acionar viaturas, cadastrar militares, importar o planejamento (PDF)</Text>
          </Pressable>
        )}

        {pendencias.length > 0 && (
          <Pressable style={e.pendencia} onPress={p.aoCorrigirPermissoes}>
            {pendencias.map((t) => (
              <Text key={t} style={e.pendenciaTxt}>
                ⚠ {t}
              </Text>
            ))}
            <Text style={e.pendenciaAcao}>Toque para corrigir</Text>
          </Pressable>
        )}
        {!!p.erroPush && (
          <Pressable style={e.pendencia} onPress={p.aoTentarPush}>
            <Text style={e.pendenciaTxt}>⚠ Alarme com o celular BLOQUEADO não está ativo (push não registrado)</Text>
            <Text style={[e.pendenciaTxt, { fontWeight: '400', fontSize: 12 }]}>Motivo: {p.erroPush}</Text>
            <Text style={e.pendenciaAcao}>Toque para tentar de novo</Text>
          </Pressable>
        )}
        {!!diag.erroRede && <Text style={e.erroRede}>{diag.erroRede}</Text>}

        {/* CHAMADOS EM ANDAMENTO */}
        {estado?.ativos.map((ac) => <CartaoChamado key={ac.id} ac={ac} eu={estado.militar.id} aoConfirmar={() => p.aoConfirmar(ac)} />)}

        {/* MINHA VIATURA */}
        <Text style={e.secao}>MINHA VIATURA HOJE</Text>
        {estado && !estado.minhasViaturas.length && (
          <View style={e.vazio}>
            <Text style={e.vazioTxt}>Você não está escalado em nenhuma viatura. O CBU coloca os militares nas viaturas pela central ou pelo planejamento.</Text>
          </View>
        )}
        {estado?.minhasViaturas.map((v) => (
          <View key={v.id} style={e.viatura}>
            <Text style={e.vtrPrefixo}>
              {v.prefixo} <Text style={e.vtrDesc}>{v.descricao}</Text>
            </Text>
            {v.membros.map((x) => (
              <Text key={x.id} style={e.vtrMembro}>
                • {x.posto} {x.nome}
                {x.id === m?.id ? ' (você)' : ''}
              </Text>
            ))}
          </View>
        ))}

        <Pressable style={e.teste} onPress={p.aoTestar}>
          <Text style={e.testeTxt}>🔊 TESTAR ALARME (som, voz, vibração e lanterna)</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function CartaoChamado({ ac, eu, aoConfirmar }: { ac: Acionamento; eu: string; aoConfirmar: () => void }) {
  const todos = ac.aPostos.n === ac.aPostos.total;
  const euOk = estouAPostos(ac, eu);
  return (
    <View style={[e.cartao, { borderLeftColor: todos ? cores.verde : cores.vermelho }]}>
      <Text style={e.cartaoGu}>
        {ac.guarnicaoNome}
        {ac.viatura ? ` · ${ac.viatura}` : ''}
      </Text>
      <Text style={e.cartaoNat}>{ac.ocorrencia.natureza}</Text>
      {!!ac.ocorrencia.mensagem && <Text style={e.cartaoMsg}>{ac.ocorrencia.mensagem}</Text>}
      <BotoesMapa local={ac.ocorrencia.local} />
      <OuvirVoz voz={ac.ocorrencia.voz} />
      <Text style={e.cartaoMeta}>
        {new Date(ac.tempos.acionadaEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
        {ac.ocorrencia.criadoPorNome ? ` · acionado por ${ac.ocorrencia.criadoPorNome}` : ''}
      </Text>

      <View style={[e.apostos, todos && e.apostosOk]}>
        <Text style={[e.apostosTxt, todos && { color: cores.verde }]}>
          {todos ? '✅ TODOS A POSTOS' : '⏳ AGUARDANDO A POSTOS'} · {ac.aPostos.n}/{ac.aPostos.total}
        </Text>
      </View>
      {ac.membrosDetalhe.map((x) => (
        <View key={x.id} style={e.membro}>
          <Text style={{ width: 24 }}>{x.ciente ? '✅' : '⏳'}</Text>
          <Text style={e.membroNome}>
            {x.posto} {x.nome}
            {x.id === eu ? ' (você)' : ''}
          </Text>
          {x.ciente && x.cienteEm ? <Text style={e.membroTempo}>{duracao(x.cienteEm - ac.tempos.acionadaEm)}</Text> : null}
        </View>
      ))}
      {!euOk && (
        <Pressable style={e.btnAPostos} onPress={aoConfirmar}>
          <Text style={e.btnAPostosTxt}>A POSTOS</Text>
        </Pressable>
      )}
    </View>
  );
}

export function abrirAjustesBateria() {
  if (Platform.OS === 'android') Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => Linking.openSettings());
  else Linking.openSettings();
}

const e = StyleSheet.create({
  ola: { fontSize: 20, fontWeight: '900', color: cores.cinza1 },
  papel: { fontSize: 13, color: cores.cinza2, marginBottom: 12 },
  central: { borderRadius: 6, padding: 18, overflow: 'hidden', marginBottom: 12, backgroundColor: cores.laranja1 },
  centralTit: { color: '#fff', fontWeight: '900', fontSize: 22, letterSpacing: 2 },
  centralSub: { color: '#fff', marginTop: 4, fontSize: 13, paddingRight: 40 },
  pendencia: { backgroundColor: '#FDECEA', borderRadius: 6, padding: 12, marginBottom: 10, borderLeftWidth: 5, borderLeftColor: cores.vermelho },
  pendenciaTxt: { color: cores.vermelho, fontWeight: '700', marginBottom: 2 },
  pendenciaAcao: { color: cores.cinza1, textDecorationLine: 'underline', marginTop: 4 },
  erroRede: { color: cores.vermelho, fontSize: 12, marginBottom: 8 },
  secao: { marginTop: 14, marginBottom: 6, fontWeight: '900', color: cores.cinza2, letterSpacing: 1.5, fontSize: 12 },
  vazio: { padding: 14, backgroundColor: '#fff', borderRadius: 6 },
  vazioTxt: { color: cores.cinza2, fontSize: 14 },
  viatura: { backgroundColor: '#fff', borderRadius: 6, padding: 12, borderLeftWidth: 6, borderLeftColor: cores.laranja1, marginBottom: 8 },
  vtrPrefixo: { fontSize: 22, fontWeight: '900', color: cores.cinza1 },
  vtrDesc: { fontSize: 13, fontWeight: '400', color: cores.cinza2 },
  vtrMembro: { fontSize: 15, color: cores.cinza1, marginTop: 3 },
  teste: { borderWidth: 2, borderColor: cores.laranja1, borderRadius: 6, padding: 12, alignItems: 'center', marginTop: 14 },
  testeTxt: { color: cores.laranja1, fontWeight: '900', fontSize: 13, letterSpacing: 0.5 },
  cartao: { backgroundColor: '#fff', borderRadius: 6, borderLeftWidth: 8, marginBottom: 14, padding: 12, elevation: 2, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  cartaoGu: { fontSize: 20, fontWeight: '900', color: cores.cinza1 },
  cartaoNat: { fontSize: 17, color: cores.vermelho, fontWeight: '800', marginTop: 2 },
  cartaoMsg: { fontSize: 14, color: cores.cinza1, marginTop: 2 },
  cartaoMeta: { fontSize: 12, color: cores.cinza2, marginTop: 2 },
  apostos: { marginVertical: 8, padding: 10, borderRadius: 4, backgroundColor: '#FFF4E0' },
  apostosOk: { backgroundColor: '#E6F4EA' },
  apostosTxt: { fontWeight: '900', letterSpacing: 1, color: '#8A5A00', fontSize: 15 },
  membro: { flexDirection: 'row', alignItems: 'center', paddingVertical: 3 },
  membroNome: { flex: 1, color: cores.cinza1, fontSize: 15 },
  membroTempo: { color: cores.cinza2, fontSize: 12 },
  btnAPostos: { backgroundColor: cores.verde, borderRadius: 6, paddingVertical: 18, alignItems: 'center', marginTop: 10 },
  btnAPostosTxt: { color: '#fff', fontWeight: '900', letterSpacing: 3, fontSize: 22 },
});
