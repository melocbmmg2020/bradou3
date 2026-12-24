# Instalação passo a passo — Bradou 3.0 · 5º BBM

Tudo gratuito. São 3 programas:

| Programa | Onde | Pasta do projeto | Como instala |
|---|---|---|---|
| **Bradou Central** | PC da mesa do SOU/COBOM (Windows) | `desktop/` | instalador `.exe` ou pasta portátil `.zip` |
| **Bradou Android** | celulares Android da guarnição | `app/` | APK por link (sem Play Store) |
| **Bradou iPhone** | iPhones da guarnição | `ios-xtool/` | xtool ou SideStore (sem App Store), Apple ID gratuito |

Contas gratuitas necessárias: **Firebase** e **Expo** (push do Android), um
**Apple ID** por iPhone e, se o PC do COBOM for o servidor, **Tailscale**
(endereço HTTPS para os celulares).

---

## 1. Bradou Central — PC do SOU/COBOM

### O que ele faz
- Abre a central de chamado em janela própria, maximizada.
- **Só fecha com usuário e senha de ADMINISTRADOR** (Alt+F4, botão ✕ e
  "Fechar janela" pedem a senha). Se o servidor estiver fora do ar, vale a
  senha local de emergência definida na instalação.
- **Abre sozinho quando o Windows inicia** (login do usuário).
- Se for encerrado à força (Gerenciador de Tarefas), a tarefa agendada
  "Bradou Central (vigia)" o **reabre em até 1 minuto**.
- Alerta novo (sem a postos, sem chegada, sem sinal, iPhone sem conexão):
  **bipe** e o ícone **pisca na barra de tarefas**.
- Pode ser o **próprio servidor** do Bradou (modo "Este computador é o servidor").
- Registra em `bradou-central.log` quem fechou e quando.

### Instalar
1. Gere o instalador: no GitHub do projeto, **Actions → "Bradou Central
   (Windows)" → Run workflow** e baixe `Bradou Central Setup 3.0.0.exe`.
   (Sem GitHub: use a pasta portátil `Bradou Central-3.0.0-win.zip`.
   Extraia em `C:\Bradou Central\` e abra `Bradou Central.exe`.)
2. Se o Windows mostrar "O Windows protegeu o computador", clique em
   **Mais informações → Executar assim mesmo** (o programa não tem
   certificado de assinatura pago).
3. Na primeira abertura aparece a **Configuração**:
   - **Este computador é o servidor** (recomendado se não houver servidor), porta `8080`;
   - ou **Conectar a um servidor existente** e informe o endereço;
   - defina o **usuário (padrão `admin`) e a senha do administrador** (mínimo 8 caracteres).
4. A central abre. Entre com esse usuário e senha e cadastre, na aba
   **MILITARES**, os militares (número de bombeiro + 4 primeiros números do CPF) e,
   na aba **VIATURAS**, as viaturas com suas guarnições (ou importe o PDF do planejamento).
5. Para mudar a configuração depois: tente fechar → senha de administrador →
   **CONFIGURAÇÕES…**.

Recomendações para o PC do COBOM:
- Energia: **nunca suspender** (Configurações → Sistema → Energia).
- Para o Bradou voltar sozinho depois de uma queda de energia, o Windows
  precisa entrar no usuário sem digitar senha (login automático da conta do
  COBOM) e a BIOS deve ligar o PC quando a energia voltar ("Restore on AC
  power loss").
- Limite honesto: quem tiver a senha de **administrador do Windows** consegue
  desinstalar ou desativar a tarefa. Use uma conta comum do Windows para a mesa.

### Celulares chegando ao PC (modo "este computador é o servidor")
Os apps só conectam por **HTTPS**. Forma gratuita e sem abrir portas no roteador:
1. Instale o **Tailscale** no PC (tailscale.com, conta gratuita).
2. Em um Prompt de Comando como administrador: `tailscale funnel --bg 8080`
   (na primeira vez ele mostra um link para ativar o Funnel na conta: abra e autorize).
3. Ele mostra um endereço como `https://cobom-5bbm.algum-nome.ts.net`.
   Coloque-o em **Endereço público** (Configurações do Bradou Central) e use
   esse endereço no login dos celulares.

(Se a rede do CBMMG bloquear o Tailscale, use um servidor com HTTPS próprio —
ver `server/` e o `Dockerfile` — e escolha "Conectar a um servidor existente".)

---

## 2. Bradou Android

### 2.1 Preparar (uma vez, por quem administra)
1. **Firebase (gratuito):** console.firebase.google.com → Criar projeto →
   adicionar app **Android** com o pacote `br.mg.cbmmg.bbm5.bradou` → baixe o
   **`google-services.json`** e coloque em `app/`.
   *Sem ele o Android não recebe acionamentos com a tela bloqueada.*
2. **Expo (gratuito):** crie a conta em expo.dev e, na pasta `app/`:
   ```bash
   npm install
   npx eas-cli login
   npx eas-cli init          # grava o projectId no app.json
   ```
3. **Chave do push:** no Firebase → Configurações do projeto → Contas de
   serviço → **Gerar nova chave privada**. Envie esse arquivo ao Expo:
   `npx eas-cli credentials` → Android → *Google Service Account Key for FCM V1*.
4. Em `app.json`, ajuste `extra.servidorPadrao` para o endereço do servidor.

### 2.2 Gerar o APK (escolha uma forma, todas gratuitas)
- **GitHub Actions:** cadastre o conteúdo do `google-services.json` no segredo
  `GOOGLE_SERVICES_JSON` e rode **Actions → "App Android (APK)"**.
- **Expo (nuvem):** `npx eas-cli build -p android --profile preview`.
- **No próprio PC** (Android Studio instalado):
  ```bash
  npx expo prebuild --platform android
  cd android && ./gradlew assembleRelease
  ```

### 2.3 Instalar no celular do militar
1. Envie o link ou o arquivo do APK (WhatsApp, e-mail ou QR code) → **Instalar**.
   Se bloquear: **Permitir desta fonte**; se o Play Protect avisar:
   **Instalar mesmo assim**.
2. Abra o Bradou → número de bombeiro e 4 primeiros números do CPF → aceite as permissões:
   notificações, câmera (lanterna),
   **notificações em tela cheia**, **Não perturbe** e bateria **sem restrições**.
3. Samsung/Xiaomi/Motorola: tire o Bradou da economia de bateria.
4. **TESTAR ALARME** → toque em **FORA DE SERVIÇO** para ficar **EM SERVIÇO**.

---

## 3. Bradou iPhone (sem App Store)

Funciona com **Apple ID gratuito**. Limites impostos pela Apple:
- o app **vence a cada 7 dias** e precisa ser renovado (o SideStore renova sozinho);
- no máximo **3 apps** instalados assim por iPhone;
- **sem push**: o app fica **conectado à central o tempo todo** enquanto o
  militar estiver EM SERVIÇO.

### 3.1 Gerar o app (uma vez, num PC Linux ou Windows com WSL)
1. Instale: **Swift 6.4** (swift.org/install/linux), `usbmuxd`, o
   **xtool** (`xtool.AppImage` da página de releases do GitHub do xtool) e
   baixe o **Xcode 27.1 (.xip)** em developer.apple.com/download com seu Apple ID.
2. `xtool setup` → escolha **Password** (funciona com Apple ID gratuito) e
   informe o caminho do `Xcode.xip`.
3. Na pasta `ios-xtool/`:
   - **iPhone no cabo, instalação direta:** `xtool dev`
   - **Arquivo para distribuir:** `xtool dev build --ipa` → gera o `Bradou.ipa`
     (o caminho aparece no fim do comando, normalmente na pasta `xtool/`).

### 3.2 Instalar no iPhone do militar
**Forma recomendada para a tropa: SideStore** (renova sozinho a cada 7 dias):
1. Instale o SideStore seguindo o guia oficial (docs.sidestore.io). Precisa de
   um computador **uma vez**.
2. No SideStore, entre com o **Apple ID do próprio militar** (gratuito).
3. Abra o `Bradou.ipa` (enviado por WhatsApp, e-mail ou AirDrop) com o SideStore.

**Alternativa:** com o iPhone no cabo, `xtool dev` na pasta `ios-xtool/`
(precisa reinstalar a cada 7 dias).

Depois de instalar, no iPhone:
1. **Ajustes → Privacidade e Segurança → Modo de Desenvolvedor → ativar**
   (o iPhone reinicia).
2. **Ajustes → Geral → VPN e Gerenciamento de Dispositivo** → confiar no Apple ID.
3. Abra o Bradou → servidor, número de bombeiro e 4 primeiros números do CPF →
   permita **Notificações**. (Não há localização.)
4. **Ajustes → Foco** (Não Perturbe e Dormir) → **Apps permitidos** → Bradou.
5. **TESTAR ALARME**. O app fica ativo em 2º plano enquanto o militar está numa viatura.

### 3.3 Como ele se comporta
- Acionamento: **bip + natureza falada, alto, mesmo bloqueado e no
  silencioso**, repetindo até **A POSTOS** (no app ou no botão da notificação).
  A tela acende com uma notificação nova a cada ~30 s.
- Com o app aberto: tela piscando vermelho/branco e **lanterna piscando**.
  Com o iPhone bloqueado, a Apple não permite lanterna nem tela piscando.
- **NÃO feche o app** deslizando na lista de apps. Se ele parar, em até 2,5 min
  o iPhone mostra "⚠️ Bradou sem contato com a central", e o painel do COBOM
  mostra o militar como **📵 sem conexão — não recebe alarme**.
- Faltando 48 h para vencer, o app e o painel avisam: renovar no SideStore.
- Modo Economia de Energia pode derrubar o app: evite durante o plantão.

---

## Conferência final (faça um acionamento de teste)
1. No Bradou Central: **ACIONAR** → natureza "Teste" → toque na(s) viatura(s) →
   **ACIONAR** → **ACIONAR AGORA**.
2. Todos os celulares, **bloqueados**, devem tocar (bip + voz). Cada um toca em
   **A POSTOS** e todos veem **"✅ TODOS A POSTOS"**.
3. Em **EM ANDAMENTO**: **A POSTOS n/total** e nenhum **📵** → **Encerrar**.
4. Repita o teste **uma vez por plantão** nos primeiros dias (principalmente
   iPhones), até ter confiança.
