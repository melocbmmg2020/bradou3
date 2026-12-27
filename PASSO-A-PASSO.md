# Bradou 3.0 — Passo a passo completo (do zero, clique por clique)

App de **chamado** das guarnições, **sem rastreamento**: o CBU / Sub-CBU / oficial
cadastra os militares nas viaturas (à mão ou pelo **PDF do planejamento**) e
aciona uma ou várias viaturas; o celular de cada militar toca até ele dar **A POSTOS**.

Tudo é gratuito. Faça na ordem. Use o **PC do COBOM (Windows 10 ou 11)**.

| Parte | O que você faz | Tempo |
|---|---|---|
| A | Baixar os 2 arquivos que o Claude enviou | 5 min |
| B | Instalar o **Bradou Central** no PC do COBOM | 15 min |
| C | Endereço HTTPS para os celulares (**Tailscale**) | 10 min |
| D | Colocar o projeto no **GitHub** (ele gera os apps de graça) | 15 min |
| E | **Firebase** e **Expo** (o push do Android) | 20 min |
| F | Gerar e instalar o **app Android** | 20 min + 2 min por celular |
| G | Gerar e instalar o **app iPhone** | 30 min + 5 min por iPhone |
| H | Teste final | 10 min |

---

## PARTE A — Baixar os arquivos

Na conversa com o Claude há 2 arquivos. Toque/clique em cada um → **Baixar**.
Eles vão para a pasta **Downloads** do computador.

| Arquivo | Para que serve |
|---|---|
| `1-Projeto-Bradou.zip` (2,6 MB) | o projeto completo: vai para o GitHub (parte D) |
| `2-Bradou-Central-Windows-portatil.zip` (132 MB) | o programa do PC do COBOM (parte B) |

---

## PARTE B — Bradou Central (PC do SOU/COBOM)

**Arquivo:** `2-Bradou-Central-Windows-portatil.zip` · **Abrir com:** Explorador de Arquivos do Windows

1. Abra o **Explorador de Arquivos** (ícone de **pasta amarela** na barra de
   tarefas) → clique em **Downloads** à esquerda.
2. Clique com o **botão direito** em `2-Bradou-Central-Windows-portatil.zip` →
   **Extrair tudo...**
3. No campo "Os arquivos serão extraídos para esta pasta", apague o que estiver
   escrito e digite: `C:\Bradou Central` → **Extrair**.
4. Abre a pasta `C:\Bradou Central`. Dê **dois cliques** em **`Bradou Central`**
   (tipo "Aplicativo").
5. Se aparecer a tela azul **"O Windows protegeu o computador"**: clique em
   **Mais informações** → **Executar assim mesmo**.
6. Se aparecer **"Firewall do Windows Defender"**: marque **Redes privadas** e
   clique em **Permitir acesso**.
7. Abre a janela **CONFIGURAÇÃO**:
   - deixe marcado **"Este computador é o servidor"**;
   - **Porta:** `8080` (não mude);
   - **Endereço público:** deixe em branco por enquanto (parte C);
   - **Usuário do administrador:** deixe `admin`;
   - **Senha do administrador** e **Confirmar senha:** mínimo 8 caracteres.
     **ANOTE**: sem ela ninguém fecha o programa.
   - clique em **SALVAR E ABRIR**.
8. Abre a **CENTRAL do Bradou**. Entre com **Número de bombeiro:** `admin` e a
   senha que você acabou de criar.
9. Aba **MILITARES**:
   - **+ Novo militar**: número de bombeiro, posto/graduação, nome completo, nome de
     guerra, **4 primeiros números do CPF** (é a senha dele) e o **acesso**:
     **Militar** (só recebe o chamado) ou **CBU / Sub-CBU / Oficial** (aciona e
     cadastra) → **Salvar**.
   - Muitos de uma vez: **Cadastrar vários (planilha)** → cole do Excel, uma linha
     por militar: `número;nome completo;nome de guerra;posto;4 primeiros do CPF;acesso`
     (a última coluna: `admin` para administrador/oficial, `cbu` para Sub-CBU, vazio para militar).
     A lista `militares-5bbm-importar.txt` que o Claude enviou já está nesse formato.
   - Avise cada militar: **entra com o número de bombeiro e os 4 primeiros números do CPF.**
   - **Quem promove e rebaixa:** só o **Administrador** (no 5º BBM, todos os oficiais).
     CBU / Sub-CBU aciona e cadastra, mas não muda o acesso de ninguém. A importação
     da lista com oficiais como administradores tem de ser feita entrando como administrador.
10. Aba **VIATURAS** → **+ Nova viatura**: prefixo (ex.: `ABT-01`), descrição
    (ex.: Auto Bomba Tanque) e marque os militares da guarnição → **Salvar**.
    Todo dia, troque a guarnição à mão ou use **📄 Importar planejamento (PDF)**:
    1. escolha o PDF do planejamento da ala (o mesmo que vocês já fazem no Excel);
    2. **na primeira vez**, toque em **＋ Cadastrar as N viaturas que faltam** e em
       **＋ Cadastrar os N militares que faltam** (preencha número de bombeiro e os
       4 primeiros números do CPF de cada um). Nos outros dias já está tudo cadastrado;
    3. confira o período (**08h às 20h** vem marcado como AGORA): toque no **×** para
       tirar ou em **+ acrescentar…** para pôr alguém;
    4. deixe marcado **"Trocar sozinho às 20h…"** para a escala da noite entrar sozinha;
    5. **✔ Aplicar nas viaturas**.

Pronto: a partir de agora ele **abre sozinho quando o Windows liga** e **só
fecha com a senha de administrador**. Para mudar algo depois: clique no **X** →
senha → **CONFIGURAÇÕES…**.

> Deixe o PC sem suspender: **Iniciar → Configurações → Sistema → Energia →
> Tela e suspensão → "Nunca"**.

---

## PARTE C — Endereço HTTPS para os celulares (Tailscale)

Os celulares só conectam por um endereço **https://**. O Tailscale cria um
endereço gratuito apontando para o PC do COBOM.

1. No navegador do PC do COBOM, abra **tailscale.com/download** → **Windows** →
   **Download Tailscale for Windows**.
2. Na pasta **Downloads**, dê dois cliques em `tailscale-setup-...exe` →
   **Install** → **Sim**.
3. Clique no ícone do Tailscale (perto do relógio) → **Log in** → entre com uma
   conta **Google** ou **Microsoft** (pode ser uma conta criada para o COBOM).
4. Abra o **Prompt de Comando como administrador**: clique em **Iniciar**,
   digite `cmd`, clique com o botão direito em **Prompt de Comando** →
   **Executar como administrador** → **Sim**.
5. Digite exatamente e aperte **Enter**:
   ```
   tailscale funnel --bg 8080
   ```
6. Na primeira vez ele mostra um **link**: copie, abra no navegador e clique em
   **Enable** (ativar). Volte e rode o comando de novo.
7. Ele mostra um endereço como **`https://pc-cobom.tail1234.ts.net`**. Copie.
8. No Bradou Central: clique no **X** → usuário/senha de administrador →
   **CONFIGURAÇÕES…** → cole em **Endereço público** → **SALVAR E REINICIAR**.
9. Teste no celular: abra esse endereço no navegador. Deve aparecer o login do
   Bradou. **Este é o endereço que os militares vão digitar no app.**

---

## PARTE D — Colocar o projeto no GitHub

O GitHub gera os apps Android e iPhone **de graça** usando computadores dele.

### D1. Criar a conta
1. Abra **github.com** → **Sign up** → e-mail, senha, nome de usuário → confirme
   o código que chega no e-mail.

### D2. Instalar o GitHub Desktop
1. Abra **desktop.github.com** → **Download for Windows**.
2. Na pasta **Downloads**, dê dois cliques em `GitHubDesktopSetup-x64.exe`
   (instala sozinho).
3. Clique em **Sign in to GitHub.com** → autorize no navegador.

### D3. Extrair o projeto
**Arquivo:** `1-Projeto-Bradou.zip` · **Abrir com:** Explorador de Arquivos
1. Botão direito em `1-Projeto-Bradou.zip` → **Extrair tudo...** → digite
   `C:\Projetos` → **Extrair**. Fica a pasta `C:\Projetos\bradou3`.

### D4. Enviar ao GitHub
1. No GitHub Desktop: menu **File → Add local repository...** →
   **Choose...** → selecione `C:\Projetos\bradou3` → **Selecionar pasta**.
2. Aparece "This directory does not appear to be a Git repository": clique no
   link **create a repository** → **Create repository**.
3. Clique em **Publish repository** (barra de cima) → deixe marcado
   **Keep this code private** → **Publish repository**.
4. Abra **github.com** → seu repositório **bradou3** → aba **Actions** → se
   aparecer, clique em **I understand my workflows, go ahead and enable them**.

---

## PARTE E — Firebase e Expo (push do Android)

Sem isto o Android **não toca** com a tela bloqueada.

### E1. Firebase
1. Abra **console.firebase.google.com** → entre com uma conta Google.
2. **Criar um projeto** → nome `Bradou 5BBM` → **Continuar** → **desative** o
   Google Analytics → **Criar projeto** → **Continuar**.
3. Na tela do projeto, clique no ícone do **Android** (robô verde) →
   **Nome do pacote:** `br.mg.cbmmg.bbm5.bradou` → **Registrar app**.
4. Clique em **Baixar google-services.json** → salve. Clique em **Próximo** até
   **Continuar no console**.
5. Clique na **engrenagem ⚙** (ao lado de "Visão geral do projeto") →
   **Configurações do projeto** → aba **Contas de serviço** →
   **Gerar nova chave privada** → **Gerar chave**. Baixa um arquivo
   `bradou-5bbm-firebase-adminsdk-....json`. **É secreto: não envie para ninguém.**

### E2. Expo
1. Abra **expo.dev** → **Sign up** → crie a conta.
2. **Create a project** (ou **Projects → Create project**) → nome e slug:
   `bradou-5bbm` → **Create**.
3. Na página do projeto aparece o **ID** (ex.: `1a2b3c4d-....`). Copie.
4. Menu do projeto → **Credentials** → **Android** → **Add Application
   Identifier** → `br.mg.cbmmg.bbm5.bradou` → **Save**.
5. Nele, em **FCM V1 service account key** → **Add a service account key** →
   **Upload** → escolha o arquivo `...firebase-adminsdk-....json` do passo E1.5
   → **Save**.

### E3. Colocar as informações no GitHub
1. **ID do Expo:** no github.com → **bradou3** → pasta **app** → arquivo
   **app.json** → clique no **lápis ✎** (Edit) → procure
   `COLOQUE-AQUI-O-PROJECT-ID-DO-EAS` e troque pelo ID copiado (mantenha as
   aspas). Na mesma tela, troque `https://bradou.seu-dominio.mg.gov.br` pelo
   endereço da **parte C** → **Commit changes...** → **Commit changes**.
2. **google-services.json:** abra-o com o **Bloco de Notas** (botão direito →
   **Abrir com** → **Bloco de Notas**) → **Ctrl+A**, **Ctrl+C**.
   No GitHub: **bradou3** → **Settings** → **Secrets and variables** →
   **Actions** → **New repository secret** → **Name:** `GOOGLE_SERVICES_JSON` →
   **Secret:** **Ctrl+V** → **Add secret**.

---

## PARTE F — App Android

### F1. Gerar o APK
1. github.com → **bradou3** → aba **Actions** → à esquerda
   **App Android (APK)** → botão **Run workflow** → **Run workflow** (verde).
2. Espere ficar com **✓ verde** (15 a 25 min; atualize a página).
3. Clique nessa execução → no fim da página, em **Artifacts**, clique em
   **bradou-android** → baixa `bradou-android.zip`.
4. Botão direito → **Extrair tudo...** → dentro está **`bradou.apk`**.

### F2. Instalar em cada celular Android
**Arquivo:** `bradou.apk` · **Abrir com:** o próprio Android (instalador de pacotes)
1. Envie o `bradou.apk` para o celular: pelo **WhatsApp como Documento**, por
   e-mail ou cabo USB.
2. No celular, toque no arquivo → **Instalar**.
   - "Por segurança, seu telefone não tem permissão…": **Configurações** →
     ative **Permitir desta fonte** → volte → **Instalar**.
   - Play Protect avisando: **Mais detalhes** → **Instalar mesmo assim**.
3. **Abrir** → confira o endereço do servidor (toque em "Configurar servidor") →
   **número de bombeiro** e **4 primeiros números do CPF** → **ENTRAR**.
4. Aceite **tudo** que ele pedir, nesta ordem:
   notificações **Permitir** · câmera **Permitir** (só para o flash piscar) ·
   **Notificações em tela cheia** → ativar Bradou · **Não perturbe** → permitir
   Bradou · bateria → **Sem restrições**. (O app **não pede localização**.)
5. Samsung: **Configurações → Bateria → Limites de uso em segundo plano** →
   tire o Bradou de "Apps em suspensão". Xiaomi: **Início automático** ligado.
6. Toque em **TESTAR ALARME** (deve falar e piscar a lanterna) → **ENCERRAR TESTE**.
7. Quem é **CBU / Sub-CBU / oficial** vê o botão laranja **🚨 CENTRAL**: é a
   mesma central do PC, dentro do app (acionar, cadastrar, importar o PDF).

---

## PARTE G — App iPhone

### G1. Gerar o Bradou.ipa
1. github.com → **bradou3** → **Actions** → **App iPhone (IPA)** →
   **Run workflow** → **Run workflow**.
2. Espere o **✓ verde** (20 a 40 min) → clique na execução → **Artifacts** →
   **bradou-iphone** → extraia → **`Bradou.ipa`**.
3. Se ficar com **✗ vermelho**: clique na execução, depois no passo que falhou,
   copie o texto do erro e mande para o Claude corrigir (este é o primeiro
   teste dessa compilação).

### G2. Instalar no iPhone com o Sideloadly (pelo PC do COBOM)
**Arquivo:** `Bradou.ipa` · **Abrir com:** Sideloadly

Uma vez no PC:
1. Instale o **iTunes** pelo site da Apple: **apple.com/br/itunes** → baixe a
   versão para Windows **do site** (não a da Microsoft Store) → instale.
2. Baixe o **Sideloadly** em **sideloadly.io** → **Download for Windows** →
   instale (Next, Next, Install).

Para cada iPhone:
1. Ligue o iPhone no PC pelo **cabo** → no iPhone toque em **Confiar** e digite
   o código do iPhone.
2. Abra o **Sideloadly**. Ele mostra o iPhone no campo **iDevice**.
3. Arraste o **`Bradou.ipa`** para dentro da janela do Sideloadly (no ícone de IPA).
4. **Apple account:** e-mail do **Apple ID do próprio militar** (gratuito) →
   **Start** → digite a senha do Apple ID e o código de 2 fatores que chegar.
5. Espere **"Done"**.
6. No iPhone:
   1. **Ajustes → Privacidade e Segurança → Modo de Desenvolvedor → ativar** →
      **Reiniciar** → depois de reiniciar, **Ativar**.
   2. **Ajustes → Geral → VPN e Gerenciamento de Dispositivo** → toque no
      Apple ID → **Confiar**.
   3. Abra o **Bradou** → servidor (endereço da parte C), **número de bombeiro**,
      **4 primeiros números do CPF** → **Permitir** notificações.
   4. **Ajustes → Foco → Não Perturbe → Apps → Adicionar** → Bradou
      (repita em **Dormir**).
   5. **TESTAR ALARME**. Enquanto o militar estiver escalado numa viatura, o app
      fica ativo em 2º plano esperando o chamado (sem rastreamento).

**Renovação a cada 7 dias (regra da Apple para Apple ID gratuito):**
- No Sideloadly, ative a **renovação automática** (auto-refresh) do app, se a
  sua versão oferecer: com o PC do COBOM ligado e o iPhone **no mesmo Wi-Fi**
  do quartel, ele renova sozinho.
- Se vencer, o app não abre: ligue no cabo e repita o passo 3–5 (os dados ficam).
- O app e o painel avisam **48 h antes** de vencer.

**Regras para quem usa iPhone:**
- **Nunca feche o Bradou** deslizando para cima na lista de apps.
- Deixe o **volume alto**. A chave de silencioso **não** impede o alarme.
- Se aparecer "⚠️ Bradou sem contato com a central", abra o app.

---

## PARTE H — Teste final

1. No Bradou Central, aba **ACIONAR**: natureza `Teste de acionamento` → toque
   na(s) viatura(s) → **ACIONAR** → **ACIONAR AGORA**.
2. Todos os celulares **bloqueados** devem tocar (bip + natureza falada, volume
   máximo, tela e lanterna piscando no Android). Cada militar toca em **A POSTOS**.
   Todos devem ver **"✅ TODOS A POSTOS"**.
3. Na aba **EM ANDAMENTO**: **A POSTOS 3/3**, nenhum **📵** → **Encerrar**.
4. Aba **ACESSOS**: confira que as entradas de cada militar aparecem.
5. Repita **uma vez por plantão** na primeira semana.

---

### Se algo der errado
- Painel não abre: veja se o Bradou Central está aberto e o Tailscale conectado.
- Celular não toca: na aba **MILITARES**, veja se o militar aparece **📱** (app
  instalado) ou **⚪** (ainda não entrou no app) e se está numa viatura.
- "Acesso bloqueado": o militar errou a senha 5 vezes. Espere 15 min ou, na aba
  **MILITARES**, abra o militar e digite de novo os 4 primeiros números do CPF → **Salvar**.
- PDF não leu ninguém: o PDF pode ser escaneado (foto). Use o PDF salvo direto do
  Excel ou cole o texto.
- Militar do PDF aparece como "sem cadastro" mas já está cadastrado: confira se o
  **nome de guerra** no cadastro está igual ao do planejamento (ex.: `FELIPE CASTRO`).
- Mande para o Claude o texto do erro ou um print da tela.

---

## iPhone pelo Telegram (grátis)

### Uma vez, o administrador cria o robô
1. No Telegram, abra **@BotFather** → **Iniciar** → mande `/newbot`.
2. Nome: `Bradou 5º BBM`. Usuário: um nome terminado em `bot` (ex.: `bradou5bbm_bot`).
3. Copie a **chave** que ele mandar (números:letras). Não mande para ninguém.
4. Na central: **ACESSOS** → **Ajustes** → cole em **Telegram (iPhone)** → **Salvar robô do Telegram**.

### Cada militar com iPhone
1. Instale o **Telegram** (App Store) e abra o robô (ex.: `@bradou5bbm_bot`) → **Iniciar**.
2. Mande o **número BM**; depois a **senha** (4 primeiros números do CPF). A mensagem da senha é apagada.
3. Siga as 4 instruções que o robô manda (som de alarme, Foco, chave do silencioso).
4. Na central, em **MILITARES**, ele aparece com ✈️. Use **✈️ Testar Telegram** com o iPhone bloqueado.

No acionamento chega a mensagem com a natureza, o complemento e o botão **✅ A POSTOS**, reenviada até ele tocar. Na central aparece **✅ … · ✈️ Telegram**.

---

## Unidades, frações e níveis de acesso

**Acessos** (MILITARES → ficha → Acesso; só o administrador geral muda):

| Acesso | Pode |
|---|---|
| Militar | só recebe o acionamento |
| Sentinela (todos os cabos e soldados) | aciona as viaturas da **própria unidade** |
| CBU / Sub-CBU | aciona e monta as guarnições da **própria unidade** (inclusive importar o planejamento para elas) |
| COBOM | aciona **qualquer** unidade e viatura; **expande o sistema**: cria unidades, cadastra viaturas e monta guarnições |
| Administrador geral (oficiais) | tudo: aciona qualquer unidade, cadastra, promove, rebaixa e **transfere** militares e viaturas |

**Primeira configuração (administrador geral):**
1. VIATURAS → **🏢 Unidades e frações**: confira Sede, Pelotão Industrial, Pelotão Oeste e Pelotão São Jorge (renomear, adicionar, ordenar).
2. Em cada viatura → **Editar guarnição** → **Unidade / fração**.
3. MILITARES → **Definir lotação pelas guarnições** (dá a lotação a quem está numa viatura), e para os outros: filtre, marque as caixinhas e **Transferir selecionados**.
4. Sentinela ou CBU **sem lotação** não aciona nada até receber a unidade.

**Expandir (COBOM ou administrador geral):** VIATURAS → **🏢 Unidades e frações** → digite a nova unidade → **+ Adicionar** → na linha dela, **+ viatura** (prefixo, descrição e guarnição) → **Salvar**. A unidade já aparece na aba ACIONAR.

**Acionar:** na aba ACIONAR as viaturas aparecem por unidade. Toque no nome para abrir e escolher viaturas, ou em **🚨 Acionar toda a unidade**.
