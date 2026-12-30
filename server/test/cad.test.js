'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { lerTextoCad } = require('../public/cad.js');

// texto como o reconhecimento do Windows devolve (dados fictícios)
const JANELA = `Detalhes da Chamada
Chamada nº 2026-11111111-1 (Criada em 01/01/2026 10:00:00 por BM0000000 - FULANO DE TAL)
Dados gerais Históricos Empenhos Envolvidos (1) Veículos (0) REDS (0)
Localização: RUA DAS PALMEIRAS, Nº 123 - JARDIM DAS FLORES - UBERLANDIA
Complemento: FUNDOS
Estabelecimento: -
Referência: PROXIMO A PRACA
Natureza Bombeiros: S06010 - CORTE/PODA DE ARVORE CAIDA SOBRE RESIDENCIA (C) (Prioridade: 1 - Alta)
Natureza Polícia: -
Natureza Prisional: -
Natureza Socioeducativo: -
Responsabilidade BM: 5BBM/1CIA/3PEL
Evento: -`;

test('CAD: natureza, endereço e complemento limpos para a voz', () => {
  const r = lerTextoCad(JANELA);
  assert.equal(r.natureza, 'Corte/poda de árvore caída sobre residência');
  assert.equal(r.falado, 'Rua das Palmeiras, número 123, Jardim das Flores, Uberlândia, Fundos');
  assert.equal(r.mapa, 'RUA DAS PALMEIRAS, 123 - JARDIM DAS FLORES - UBERLANDIA');
  assert.equal(r.responsabilidade, '5BBM/1CIA/3PEL');
  assert.doesNotMatch(r.falado + r.natureza, /2026|Prioridade|S06010|\(C\)/);
});

test('CAD: complemento vazio, natureza só da polícia, texto embaralhado do reconhecimento', () => {
  const r = lerTextoCad(`Localizacao: AVENIDA BRASIL, N° 10 - CENTRO - UBERLANDIA Complemento: - Estabelecimento: -
  Natureza Bombeiros: -
  Natureza Policia: A01002 - ATENDIMENTO A PESSOA EM SURTO DE SAUDE MENTAL (C) (Prioridade: 1 - Alta)`);
  assert.equal(r.natureza, 'Atendimento a pessoa em surto de saúde mental');
  assert.equal(r.falado, 'Avenida Brasil, número 10, Centro, Uberlândia');
  assert.equal(r.complemento, '');
  assert.equal(lerTextoCad('Painel de Despacho Nenhum registro foi encontrado'), null);
});
