# Bradou — iPhone (xtool / SideStore, sem App Store)

App da guarnição em Swift/SwiftUI para instalar com **Apple ID gratuito**.

- `Package.swift` / `xtool.yml` / `Info.plist`: projeto xtool.
- `Sources/Bradou/`
  - `Sessao.swift`: login, conexão permanente com a central (espera longa
    em `/api/me/estado?espera=25`), decide quando tocar o alarme (sem GPS).
  - `Alarme.swift`: bip + natureza falada (pt-BR) em loop até A POSTOS.
  - `Servicos.swift`: manter vivo em 2º plano (áudio silencioso),
    notificações locais com botão A POSTOS, "vigia", lanterna, volume.
  - `Telas.swift`: login, início, tela de alarme.
- `Recursos/`: bipe do Bradou 2.0, ícone e distintivo.

```bash
xtool dev                 # compila e instala no iPhone ligado no cabo
xtool dev build --ipa     # gera o .ipa para instalar pelo SideStore
```

Passo a passo completo: [`../docs/instalacao.md`](../docs/instalacao.md), parte 3.

Este código **não foi compilado** no ambiente onde foi escrito (sem
compilador Swift para iOS). A primeira compilação no xtool pode pedir ajustes.
