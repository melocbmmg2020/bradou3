# Bradou 3.0 — App de chamado das guarnições · 5º BBM / CBMMG

App de **chamado** (pager) **sem rastreamento**. O CBU, Sub-CBU ou oficial:

1. **cadastra os militares** (número de bombeiro + 4 primeiros números do CPF como senha);
2. **coloca os militares em cada viatura**: à mão ou **importando o PDF do planejamento**;
3. **aciona uma viatura ou várias de uma vez**, escrevendo a **natureza da ocorrência**.

No celular de cada militar da guarnição, o alarme toca no **volume máximo**, com a
**natureza falada em voz alta**, bip intermitente, **tela e lanterna piscando** e
vibração, até ele tocar em **A POSTOS** ("acordei e estou indo para a viatura").
Todos (a guarnição e a central) veem quem já está a postos: `✅ A POSTOS 2/3`.
Quando a guarnição completa, todos recebem **"✅ ABT-01: TODOS A POSTOS (3/3)"**.

O app não pede nem envia localização.

```
bradou3/
├── server/     servidor Node.js + CENTRAL web (PC e celular do CBU)
├── desktop/    Bradou Central: programa do PC (só fecha com senha do administrador,
│               abre junto com o Windows, pode ser o próprio servidor)
├── app/        app Android (Expo / React Native)
├── ios-xtool/  app iPhone em Swift, instalado SEM App Store (xtool / Sideloadly)
└── .github/    geração gratuita do APK, do instalador Windows e do IPA (GitHub Actions)
```

**Passo a passo** (o que baixar, onde e com o que abrir):
[`PASSO-A-PASSO.md`](PASSO-A-PASSO.md) · resumo técnico em [`docs/instalacao.md`](docs/instalacao.md).

## Quem faz o quê

| Acesso | Onde | O que pode |
|---|---|---|
| **Militar** | app no celular | recebe o chamado, toca em A POSTOS, vê a própria viatura e quem já está a postos |
| **CBU / Sub-CBU / Oficial** | app no celular (botão **CENTRAL**), navegador ou programa do PC | tudo do militar + **acionar viaturas**, **cadastrar militares e viaturas**, **importar o planejamento**, ver histórico e acessos |
| **Administrador** (no 5º BBM: todos os oficiais) | idem | tudo + **promover e rebaixar** (só o administrador muda o acesso de alguém), ajustes (tempo de reenvio etc.), fechar o programa do PC |

**Entrar:** número de bombeiro + os **4 primeiros números do CPF**.
- O servidor guarda só um código embaralhado (*hash* scrypt) desses 4 números, nunca o CPF.
- **5 senhas erradas seguidas bloqueiam a conta por 15 minutos.** O CBU libera na hora
  redigitando os 4 números no cadastro do militar. Também há bloqueio por endereço IP.
- **Todo acesso fica registrado** (aba **ACESSOS**): quem, quando, de onde (app Android,
  app iPhone, navegador, programa do PC) e se entrou ou errou a senha.
- O administrador usa uma senha própria, de no mínimo 8 caracteres.

> 4 números são uma senha fraca; o bloqueio após 5 erros é o que a protege. Não use
> a mesma regra para sistemas com dados sensíveis.

## Central (aba por aba)

- **ACIONAR:** escreva a natureza (ou toque num atalho: *Incêndio em edificação*, *APH*…),
  um complemento falado opcional (endereço, referência) e marque uma ou várias viaturas →
  **ACIONAR** → confirmar. Cada viatura recebe o seu chamado; quem estiver em duas
  viaturas acionadas recebe os dois.
- **EM ANDAMENTO:** cada chamado com as viaturas, `A POSTOS n/total`, quem falta, tempo de
  cada militar, **Reenviar alarme** e **Encerrar**. Aviso vermelho + bipe quando alguém da
  guarnição **não tem o app** ou o iPhone dele está **sem conexão**: avise por telefone ou rádio.
- **VIATURAS:** cadastrar viatura (prefixo `ABT-01`, descrição) e marcar os militares da
  guarnição. Um militar fica em **uma viatura só**: ao entrar numa, sai da outra.
  **📄 Importar planejamento (PDF)**: ver abaixo.
- **MILITARES:** cadastro um a um ou **vários de uma vez** (colar da planilha:
  `número;nome;nome de guerra;posto;4 primeiros do CPF;acesso`). Mostra quem já instalou
  o app (📱) e quem ainda não entrou (⚪).
- **HISTÓRICO:** chamados encerrados + planilha CSV (tempo de cada militar até o A POSTOS).
- **ACESSOS:** registro de entradas e tentativas; para o administrador, os **ajustes**.

O alarme é reenviado a cada 40 s (até 8 vezes) a quem ainda não deu A POSTOS. O chamado
se encerra sozinho depois de 120 min (ajustável).

## Importar o planejamento (PDF)

O CBU escolhe o PDF do planejamento/escala do dia (ou cola o texto do WhatsApp/Word).
O servidor lê o texto do PDF e monta uma **proposta**:

- acha os **prefixos das viaturas cadastradas** (`ABT-01`, `ABT 01`, `ABT-1`, `ABT01`);
- acha os **militares** pelo **número de bombeiro** (com ou sem ponto e traço) ou pelo
  **nome completo / nome de guerra** (se dois militares tiverem o mesmo nome de guerra, não
  adivinha: fica para o CBU escolher);
- entende o **planejamento do 5º BBM** (tabela com uma coluna por quartel): as viaturas
  no cabeçalho de cada coluna, os militares embaixo, viaturas **empilhadas** na mesma
  célula (`UR 1045` + `ASL 2276` = a mesma guarnição nas duas), viatura **no meio da coluna**
  (`ASL 1096`) com os militares que vêm abaixo dela, e os **dois períodos** do dia
  ("até às 20h" e "das 20h às 08h");
- também entende **listas** (`ABT-01: Sgt SILVA, Cb SOUZA`) e **blocos** (viatura numa
  linha e os militares embaixo);
- o rodapé (**CORINGA, AUXILIAR CBU, FÉRIAS, PERMUTA, DIVERSOS, OBS…**) não entra nas viaturas;
- aponta **nomes com posto que não estão cadastrados** ("2º SGT TORRES") e **viaturas do
  PDF que não estão cadastradas**, com botões para cadastrar na hora:
  **＋ Cadastrar os N militares que faltam** abre uma tabela já com posto e nome de guerra;
  é só pôr o número de bombeiro e os 4 primeiros números do CPF de cada um.

Na tela de conferência o CBU escolhe o **período** (o da hora atual vem marcado como
**AGORA**), **tira (×) ou acrescenta** militares e toca em **Aplicar**. Opções:

- "tirar das viaturas quem não está neste planejamento" (marcada por padrão);
- "**trocar sozinho às 20h** para o próximo período": às 20h o sistema troca as guarnições
  sem ninguém precisar mexer (dá para cancelar na aba VIATURAS).

**Guarnição compartilhada:** o mesmo militar pode estar em mais de uma viatura. Se o CBU
aciona `UR 1045` e `ASL 2276` juntas, quem está nas duas recebe **um alarme só**
("UR 1045 + ASL 2276") e **um A POSTOS vale para as duas**.

Depois, tudo pode ser alterado à mão na aba VIATURAS.

> PDF escaneado (foto) não tem texto e não pode ser lido. Use o PDF gerado pelo
> computador (Excel → Salvar como PDF) ou cole o texto.

## Alarme: o que acontece no celular

| | Android | iPhone (instalado com xtool, sem App Store) |
|---|---|---|
| Bip + natureza falada, volume máximo | ✅ volume de **alarme**, mesmo bloqueado, no silencioso e no Não perturbe (com acesso liberado) | ✅ enquanto o app estiver aberto ou em 2º plano (fica ativo enquanto você está numa viatura); toca mesmo no modo silencioso |
| Tela piscando | ✅ tela cheia abre **sozinha sobre a tela de bloqueio** | ✅ com o app na frente; bloqueado, a notificação acende a tela |
| Lanterna piscando | ✅ | ✅ com o app na frente (a Apple não permite com o iPhone bloqueado) |
| A POSTOS sem desbloquear | ✅ na tela de alarme e na notificação | ✅ botão da notificação |
| Se o app for fechado à força | ✅ continua recebendo (push) | ❌ não recebe: aparece "📵 sem conexão" na central |

Botão **TESTAR ALARME** na tela inicial do app.

**Android:** módulo nativo `app/modules/bradou-alarme`: o push de chamado chega a um
serviço próprio que toca bip + voz pt-BR no fluxo de alarme, pisca lanterna e tela
(`AlarmeActivity` sobre a tela de bloqueio) e envia o A POSTOS direto do nativo.

**iPhone sem App Store:** sem conta paga da Apple não existe push. O app fica conectado à
central (espera longa: o servidor responde em ~1 s quando há chamado) e se mantém vivo com
áudio silencioso **enquanto o militar está escalado em uma viatura**. A central mostra quem
está "📵 sem conexão". O app instalado com Apple ID gratuito vence em 7 dias (renovar).

## Servidor

Node.js 20+. Única dependência: `pdfjs-dist` (leitura do PDF).

```bash
cd server
npm install --omit=optional
npm test                 # 19 testes: acesso/bloqueio, permissões, chamado, A POSTOS, PDF, migração
npm start                # http://localhost:8080
```

Na primeira execução é criado o administrador (usuário `admin`, senha mostrada no
terminal; ou defina `ADMIN_MATRICULA` / `ADMIN_SENHA`).

Demonstração (3 viaturas, 9 militares, senha de todos `1234`, CBU `1000001`):

```bash
DATA=./data/demo.json npm run demo:seed
DATA=./data/demo.json PUSH_DESLIGADO=1 npm start
```

Produção: HTTPS obrigatório para os apps. `Dockerfile` pronto; persista `/dados`.

| Variável | Uso |
|---|---|
| `PORT`, `DATA` | porta e arquivo de dados |
| `ADMIN_MATRICULA`, `ADMIN_SENHA` | administrador inicial |
| `PUBLIC_URL` | endereço HTTPS público (voz no som da notificação do iPhone com conta paga) |
| `TTS`, `TTS_VOZ`, `GOOGLE_TTS_KEY` | motor de voz do servidor (`espeak` padrão) |
| `IOS_CRITICAL=1` | só se a Apple conceder *Critical Alerts* |
| `EXPO_ACCESS_TOKEN` | se ativar a segurança de push no Expo |
| `CONFIAR_PROXY=1` | registrar o IP real quando o servidor está atrás de proxy (nginx, Cloudflare) |
| `CORS_ORIGIN`, `TZ` | CORS e fuso do relatório (padrão `America/Sao_Paulo`) |

Banco da versão anterior (com rastreamento) é convertido sozinho: guarnições viram
viaturas, "despachante" vira CBU, posições e trilhas são apagadas.

## Apps

- **Android:** `app/`. Gere o APK de graça pelo GitHub Actions (*Bradou Android (APK)*),
  com o `google-services.json` do Firebase como segredo. Detalhes no PASSO-A-PASSO.
  Não funciona no Expo Go.
- **iPhone:** `ios-xtool/` — `xtool dev` com o iPhone no cabo, ou o IPA do GitHub Actions
  + Sideloadly. Detalhes em `ios-xtool/README.md`.
- **CBU no celular:** o mesmo app; quem tem acesso de CBU/oficial vê o botão **CENTRAL**
  (a central web dentro do app, já logada).

### Orientações aos militares
- Android: permitir notificações, **Notificações em tela cheia**, acesso ao **Não
  perturbe** e bateria **Sem restrições** (o app leva a cada ajuste).
- iPhone: permitir notificações; **não fechar o Bradou** na lista de apps; volume alto.

## Identidade visual

Manual de Identidade Visual do CBMMG (nov/2022): Laranja `#F47920`/`#F7941E`, Off-white
`#F1E9E2`, Cinza `#434A4F`/`#606A70`, textura de triângulos, vértice, distintivo.
Unidade: **5º BBM** (`app/src/tema.ts`, `ios-xtool/Sources/Bradou/Tema.swift`, painel).

## Limitações (honestas)
- **Testar em aparelhos reais antes de usar no serviço.** O código Kotlin (Android) e
  Swift (iPhone) **não foi compilado** onde foi escrito; o primeiro build pode pedir ajustes.
- iPhone sem App Store: sem push. Fechado à força ou sem internet = não recebe; app
  vence em 7 dias. A central avisa ("📵 sem conexão").
- A leitura do PDF depende do formato: confira sempre a proposta antes de aplicar.
- Senha de 4 dígitos: protegida por bloqueio e registro de acessos, mas é fraca por natureza.
