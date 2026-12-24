// Completa o app.json na hora do build.
// google-services.json (Firebase, gratuito) é OBRIGATÓRIO para o Android
// receber o push de acionamento. Ver docs/instalacao.md → "Firebase".
const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ config }) => {
  const arquivo = path.join(__dirname, 'google-services.json');
  if (fs.existsSync(arquivo)) {
    config.android = { ...config.android, googleServicesFile: './google-services.json' };
  } else {
    console.warn('\n⚠  google-services.json não encontrado: o app Android NÃO vai receber acionamentos por push.\n   Crie o projeto no Firebase (gratuito) e coloque o arquivo em app/. Ver docs/instalacao.md\n');
  }
  return config;
};
