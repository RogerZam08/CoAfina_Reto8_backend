'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  fetchClevelandArtworks,
  isPreColumbianCleveland,
  mapClevelandArtwork,
} = require('../scripts/sync-cleveland');

test('isPreColumbianCleveland filters out post-colonial artworks while keeping pre-Columbian pieces', () => {
  const pre = {
    accession_number: '1962.32',
    title: 'Panel with Royal Woman',
    culture: ['Guatemala or Mexico, Usumacinta River region, Maya style'],
    creation_date_earliest: 750,
    creation_date_latest: 850,
    images: { web: { url: 'https://openaccess-cdn.clevelandart.org/1962.32/1962.32_web.jpg' } },
  };
  const modern = {
    accession_number: '2001.10',
    title: 'Landscape',
    culture: ['United States, 19th century'],
    creation_date_earliest: 1850,
    creation_date_latest: 1875,
    images: { web: { url: 'https://openaccess-cdn.clevelandart.org/2001.10/2001.10_web.jpg' } },
  };
  assert.equal(isPreColumbianCleveland(pre), true);
  assert.equal(isPreColumbianCleveland(modern), false);
});

test('mapClevelandArtwork maps catalog_api metadata and CC0 license', () => {
  const mapped = mapClevelandArtwork({
    accession_number: '1940.509',
    title: 'Forehead Ornament',
    culture: ['Peru, South Coast, Nasca'],
    creation_date: '100 BCE–700 CE',
    creation_date_earliest: -100,
    creation_date_latest: 700,
    type: 'Metalwork',
    technique: 'hammered gold alloy',
    measurements: 'Overall: 27.4 x 9.3 cm',
    creditline: 'The Norweb Collection',
    url: 'https://clevelandart.org/art/1940.509',
    images: {
      web: { url: 'https://openaccess-cdn.clevelandart.org/1940.509/1940.509_web.jpg', width: 900, height: 420 },
      print: { url: 'https://openaccess-cdn.clevelandart.org/1940.509/1940.509_print.jpg' },
    },
  });
  assert.equal(mapped.ingestion_channel, 'catalog_api');
  assert.equal(mapped.license, 'CC0 1.0');
  assert.equal(mapped.date_start, -100);
  assert.equal(mapped.date_end, 700);
  assert.ok(typeof mapped.lat === 'number' && typeof mapped.lon === 'number');
});

test('fetchClevelandArtworks parses API payload with injected fetch', async () => {
  const items = await fetchClevelandArtworks({
    limit: 5,
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          data: [
            {
              accession_number: '1954.588',
              title: 'Nose Ornament',
              culture: ['Colombia, Sinú River region, Sinú style'],
              creation_date_earliest: 400,
              creation_date_latest: 1000,
              images: { web: { url: 'https://openaccess-cdn.clevelandart.org/1954.588/1954.588_web.jpg' } },
            },
          ],
        };
      },
    }),
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].numero_inventario, '1954.588');
});
