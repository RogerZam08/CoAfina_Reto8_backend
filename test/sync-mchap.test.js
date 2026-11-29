'use strict';

process.env.NODE_ENV = 'test';
delete process.env.DB_HOST;

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  buildFallbackMchap,
  fetchMchapArtworks,
  isPreColumbianMchapFile,
  mapMchapPage,
} = require('../scripts/sync-mchap');

test('isPreColumbianMchapFile excludes non-artifact or replica Commons files and accepts curated works', () => {
  assert.equal(
    isPreColumbianMchapFile('File:Defense.gov News Photo 100514-D-1988C-001.jpg', 'Visit of Secretary'),
    false
  );
  assert.equal(
    isPreColumbianMchapFile('File:Interior del Museo Chileno de Arte Precolombino.jpg', 'Interior hall'),
    false
  );
  assert.equal(
    isPreColumbianMchapFile('File:Diaguita bowl.jpg', 'Modern replica of Diaguita bowl'),
    false
  );
  assert.equal(
    isPreColumbianMchapFile('File:Santiago museo de arte precolombino chemamull mapuche.jpg', 'Chemamüll'),
    true
  );
});

test('mapMchapPage maps Commons imageinfo with cleaned URLs, Santiago fallback coords, and CC BY-SA license', () => {
  const mapped = mapMchapPage({
    pageid: 93192695,
    title: 'File:Santiago museo de arte precolombino chemamull mapuche.jpg',
    imageinfo: [
      {
        url: 'https://upload.wikimedia.org/wikipedia/commons/7/71/Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg?utm_source=commons.wikimedia.org',
        thumburl:
          'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/71/Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg/800px-Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg?utm_source=commons.wikimedia.org',
        width: 1978,
        height: 2816,
        mime: 'image/jpeg',
        descriptionurl: 'https://commons.wikimedia.org/wiki/File:Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg',
        extmetadata: {
          Artist: { value: '<span>Velvet</span>' },
          LicenseShortName: { value: 'CC BY-SA 4.0' },
          ImageDescription: { value: 'Chemamüll, statues de bois de culture Mapuche' },
        },
      },
    ],
  });

  assert.equal(mapped.external_id, 'mchap-93192695');
  assert.equal(mapped.numero_inventario, '93192695');
  assert.equal(mapped.estilo_cultura, 'Mapuche');
  assert.equal(mapped.lat, -33.4389);
  assert.equal(mapped.lon, -70.6524);
  assert.equal(mapped.ingestion_channel, 'commons_only');
  assert.equal(mapped.imagen_url.includes('utm_source'), false);
  assert.equal(mapped.thumb_url.includes('utm_source'), false);
});

test('fetchMchapArtworks uses mocked Wikimedia Commons API without touching live DB', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(
        JSON.stringify({
          query: {
            categorymembers: [
              { title: 'File:Defense.gov News Photo 100514-D-1988C-001.jpg' },
              { title: 'File:Jarro pato.jpg' },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        query: {
          pages: [
            {
              pageid: 79242034,
              title: 'File:Jarro pato.jpg',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/wikipedia/commons/c/c7/Jarro_pato.jpg',
                  width: 3246,
                  height: 2434,
                  mime: 'image/jpeg',
                  extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' } },
                },
              ],
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const items = await fetchMchapArtworks({ limit: 5, fetchImpl: mockFetch });
  assert.equal(items.length, 1);
  assert.equal(items[0].external_id, 'mchap-79242034');
  assert.equal(items[0].estilo_cultura, 'Diaguita');
});

test('buildFallbackMchap builds 15 valid Chilean/Latin American ArtworkObjects', () => {
  const list = buildFallbackMchap();
  assert.equal(list.length, 15);
  assert.equal(list.every((a) => a.museum.id === 'mchap' && Boolean(a.image_thumb_400)), true);
});
