'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { montarLocal, resolverLinkCurto } = require('../src/local');

test('localização: link do Google Maps, coordenadas e endereço viram links do Maps e do Waze', async () => {
  const a = montarLocal('https://www.google.com/maps/place/Pra%C3%A7a/@-18.9186,-48.2772,17z/data=!3m1');
  assert.equal(a.lat, -18.9186);
  assert.match(a.waze, /ll=-18\.9186,-48\.2772/);
  assert.match(a.maps, /query=-18\.9186,-48\.2772/);

  const b = montarLocal(' -18.91861, -48.27722 ');
  assert.equal(b.lng, -48.27722);

  const c = montarLocal('Rua Tal, 100, Centro', { cidade: 'Uberlândia - MG' });
  assert.equal(c.busca, 'Rua Tal, 100, Centro, Uberlândia - MG');
  assert.match(c.waze, /^https:\/\/waze\.com\/ul\?q=/);
  assert.equal(montarLocal('Av. X, 5, Uberlândia', { cidade: 'Uberlândia - MG' }).busca, 'Av. X, 5, Uberlândia');

  const d = montarLocal('https://maps.app.goo.gl/abc123');
  assert.equal(d.maps, 'https://maps.app.goo.gl/abc123');
  assert.equal(d.waze, null);
  const e = montarLocal('https://maps.app.goo.gl/abc123', { urlResolvida: 'https://www.google.com/maps/search/-18.9,+-48.2/@-18.90123,-48.20456,17z' });
  assert.match(e.waze, /ll=-18\.90123,-48\.20456/);

  assert.equal(montarLocal(''), null);
  assert.equal(montarLocal('https://exemplo.com/x'), null);

  const falso = async (url) => ({ headers: { get: () => (url.includes('goo.gl') ? 'https://www.google.com/maps/@-18.5,-48.5,15z' : null) } });
  assert.match(await resolverLinkCurto('https://maps.app.goo.gl/abc', { chamarHttp: falso }), /@-18\.5,-48\.5/);
});
