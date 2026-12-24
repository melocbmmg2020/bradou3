# Pedido de *Critical Alerts* à Apple

O *Critical Alerts* deixa a notificação do Bradou tocar **no volume máximo mesmo
com o iPhone no silencioso ou no Não perturbe**. A Apple só concede o direito a
apps de saúde, segurança pública e emergência, depois de analisar um pedido.

## Como pedir

1. Entre com a conta **Apple Developer** da instituição (de preferência a conta
   da organização CBMMG, não a de uma pessoa: pesa a favor).
2. Abra o formulário: <https://developer.apple.com/contact/request/notifications-critical-alerts-entitlement/>
3. Preencha com o texto abaixo (o formulário é em inglês). Ajuste o que estiver
   entre colchetes.
4. Prazo típico: de alguns dias a algumas semanas. A Apple pode pedir mais
   detalhes ou negar o pedido.
5. Se for aprovado:
   - gere o build com `eas build -p ios --profile ios-critical` (ele inclui o
     entitlement `com.apple.developer.usernotifications.critical-alerts`);
   - defina `IOS_CRITICAL=1` no servidor;
   - na primeira abertura do app, cada militar deve permitir **Alertas Críticos**.

> Não ative `IOS_CRITICAL=1` nem o perfil `ios-critical` antes da aprovação: o
> build é recusado na assinatura.

## Texto para o formulário (inglês)

**App name:** Bradou — 5º BBM

**Bundle ID:** br.mg.cbmmg.bbm5.bradou

**Organization:** Corpo de Bombeiros Militar de Minas Gerais (CBMMG), a public
state fire and rescue service in Brazil — 5th Military Fire Battalion (5º BBM).

**Describe your app and how it will use Critical Alerts:**

> Bradou is the internal dispatch app of the Minas Gerais Military Fire
> Department (CBMMG), 5th Battalion, a government fire, rescue and emergency
> medical service. It is used only by on-duty firefighters and is distributed
> privately to them; it is not a consumer app.
>
> When the dispatch center (COBOM/SOU) assigns an emergency (fire, vehicle
> rescue, drowning, cardiac arrest, collapse, etc.) to a crew, the app sends a
> notification to each crew member's phone with the type of emergency and its
> address, read aloud. Crew members often rest between calls during 24-hour
> shifts, and their personal iPhones may be in silent or Do Not Disturb mode.
> A missed dispatch delays the response to a life-threatening emergency.
>
> We will use Critical Alerts only for these dispatch notifications sent by the
> dispatch center to the crew assigned to an emergency, and only while the
> firefighter has marked himself or herself as on duty in the app. Each alert
> is repeated until the crew member confirms "A POSTOS" (ready), and stops for
> everyone once confirmed. No marketing, informational or routine message uses
> Critical Alerts; those are sent as normal notifications.
>
> Users must explicitly allow Critical Alerts in the app, and can disable them
> in Settings at any time.

**Estimated number of users:** [ex.: 150 militares do 5º BBM]

**Contact:** [nome, posto/graduação, função, e-mail institucional e telefone]

## Resumo em português (para o processo interno)

O Bradou é o app de acionamento das guarnições do 5º BBM/CBMMG, usado só por
militares em serviço e não distribuído ao público. Quando o COBOM/SOU aciona uma
guarnição, cada membro recebe a natureza e o endereço falados. Nos plantões de
24 h os militares descansam entre ocorrências, e o iPhone pode estar no
silencioso; um acionamento perdido atrasa o socorro. O *Critical Alerts* será
usado **somente** para acionamentos à guarnição empenhada, enquanto o militar
estiver "em serviço" no app, repetindo até ele confirmar **A POSTOS**. Avisos
comuns usam notificação normal.
