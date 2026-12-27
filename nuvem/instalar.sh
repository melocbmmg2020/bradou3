#!/usr/bin/env bash
# Instala o servidor do Bradou numa máquina Ubuntu (Oracle Cloud "Always Free").
# Uso (na máquina da nuvem, dentro da pasta extraída do pacote):
#   bash instalar.sh
# Se existir um db.json nesta pasta (cópia dos dados do PC do COBOM), ele é usado.
set -euo pipefail
PASTA="$(cd "$(dirname "$0")" && pwd)"
DESTINO=/opt/bradou
DADOS=/var/lib/bradou

echo "== 1/6 Sistema e memória extra (swap)"
sudo apt-get update -y
sudo apt-get install -y curl ca-certificates unzip
if ! swapon --show | grep -q swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi
sudo timedatectl set-timezone America/Sao_Paulo || true

echo "== 2/6 Node.js 22"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v

echo "== 3/6 Programa do Bradou"
id bradou >/dev/null 2>&1 || sudo useradd --system --home "$DADOS" --shell /usr/sbin/nologin bradou
sudo mkdir -p "$DESTINO" "$DADOS/backups"
sudo cp -r "$PASTA/servidor/." "$DESTINO/"
(cd "$DESTINO" && sudo npm ci --omit=dev --no-audit --no-fund)
if [ -f "$PASTA/db.json" ]; then
  if [ -f "$DADOS/db.json" ]; then sudo cp "$DADOS/db.json" "$DADOS/backups/antes-da-importacao-$(date +%F-%H%M).json"; fi
  sudo cp "$PASTA/db.json" "$DADOS/db.json"
  echo "   dados do PC do COBOM importados"
fi
sudo chown -R bradou:bradou "$DADOS"

echo "== 4/6 Serviço (liga sozinho e reinicia se cair)"
sudo tee /etc/systemd/system/bradou.service >/dev/null <<UNIT
[Unit]
Description=Bradou - servidor de acionamento
After=network-online.target
Wants=network-online.target

[Service]
User=bradou
WorkingDirectory=$DESTINO
Environment=NODE_ENV=production
Environment=PORT=8080
Environment=HOST=127.0.0.1
Environment=CONFIAR_PROXY=1
Environment=TZ=America/Sao_Paulo
Environment=DATA=$DADOS/db.json
EnvironmentFile=-/etc/bradou.env
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now bradou
sleep 3
sudo systemctl --no-pager --lines=15 status bradou || true

echo "== 5/6 Cópia de segurança diária dos dados (guarda 30 dias)"
sudo tee /etc/cron.daily/bradou-backup >/dev/null <<'CRON'
#!/bin/sh
cp /var/lib/bradou/db.json "/var/lib/bradou/backups/db-$(date +%F).json" 2>/dev/null
find /var/lib/bradou/backups -name 'db-*.json' -mtime +30 -delete
CRON
sudo chmod +x /etc/cron.daily/bradou-backup

echo "== 6/6 Tailscale (endereço HTTPS público)"
command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
echo
echo "Pronto o Bradou. Agora ligue esta máquina ao seu Tailscale:"
echo "   sudo tailscale up --hostname=desktop-vlbgjik"
echo "(abra o link que aparecer e entre com a MESMA conta do Tailscale do PC do COBOM)"
echo "Depois:"
echo "   sudo tailscale funnel --bg 8080"
