'use strict';
/**
 * Localização da OCORRÊNCIA (não do militar: o Bradou não rastreia ninguém).
 *
 * A central cola um link do Google Maps, coordenadas ou digita o endereço, e o
 * Bradou monta os links "abrir no Google Maps" e "abrir no Waze" para o app,
 * a tela de alarme e o Telegram.
 */

const NUM = '(-?\\d{1,3}\\.\\d{3,})';
const PADROES_COORD = [
  new RegExp(`@${NUM},${NUM}`), // .../@-18.91,-48.27,17z
  new RegExp(`!3d${NUM}!4d${NUM}`), // ...!3d-18.91!4d-48.27
  new RegExp(`[?&](?:q|query|ll|daddr|destination)=(?:loc:)?${NUM}(?:,|%2C)\\s*${NUM}`, 'i'),
  new RegExp(`^\\s*${NUM}\\s*[,;\\s]\\s*${NUM}\\s*$`), // -18.91, -48.27
];

function coordValida(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

function extrairCoord(texto) {
  for (const re of PADROES_COORD) {
    const m = String(texto).match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (coordValida(lat, lng)) return { lat, lng };
    }
  }
  return null;
}

const ehUrl = (t) => /^https?:\/\//i.test(String(t).trim());
const ehLinkCurto = (t) => /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\//i.test(String(t).trim());

/** Links curtos do Maps (maps.app.goo.gl/...) não trazem as coordenadas: segue o redirecionamento. */
async function resolverLinkCurto(url, { chamarHttp = fetch, tempoMs = 4000 } = {}) {
  let atual = url;
  for (let i = 0; i < 4; i++) {
    const r = await chamarHttp(atual, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(tempoMs) });
    const prox = r.headers?.get?.('location');
    if (!prox) break;
    atual = new URL(prox, atual).toString();
    if (extrairCoord(atual)) return atual;
  }
  return atual;
}

/**
 * Monta a localização a partir do texto da central.
 * @returns {null | {texto, lat?, lng?, maps, waze}}
 */
function montarLocal(texto, { cidade = '', urlResolvida = '' } = {}) {
  texto = String(texto || '').trim().slice(0, 600);
  if (!texto) return null;
  const coord = extrairCoord(texto) || (urlResolvida ? extrairCoord(urlResolvida) : null);
  if (coord) {
    const ll = `${coord.lat},${coord.lng}`;
    return {
      texto,
      lat: coord.lat,
      lng: coord.lng,
      maps: `https://www.google.com/maps/search/?api=1&query=${ll}`,
      waze: `https://waze.com/ul?ll=${ll}&navigate=yes`,
    };
  }
  if (ehUrl(texto)) {
    // link sem coordenadas (ex.: link curto que não deu para abrir): o Maps abre o próprio link
    const maps = /google\.|goo\.gl|g\.co/i.test(texto) ? texto : null;
    const waze = /waze\.com/i.test(texto) ? texto : null;
    return maps || waze ? { texto, maps, waze } : null;
  }
  // endereço digitado: acrescenta a cidade padrão se ela não foi escrita
  const c = String(cidade || '').trim();
  const nomeCidade = c.split(/[-,/]/)[0].trim().toLowerCase();
  const busca = c && nomeCidade && !texto.toLowerCase().includes(nomeCidade) ? `${texto}, ${c}` : texto;
  const q = encodeURIComponent(busca);
  return {
    texto,
    busca,
    maps: `https://www.google.com/maps/search/?api=1&query=${q}`,
    waze: `https://waze.com/ul?q=${q}&navigate=yes`,
  };
}

module.exports = { montarLocal, extrairCoord, resolverLinkCurto, ehLinkCurto };
