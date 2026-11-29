'use strict';

process.env.NODE_ENV = 'test';
delete process.env.DB_HOST;

const assert = require('node:assert/strict');
const test = require('node:test');

const { askCuratorialGuide, detectIntent } = require('../lib/ai-guide');
const { buildCollectionsReadiness } = require('../lib/readiness');
const { loadSnapshot } = require('../lib/snapshot-store');

test('buildCollectionsReadiness reports all 3 museums, 3 ingestion channels, and recommendations', () => {
  const snap = loadSnapshot();
  const precol = snap.artworks.filter((a) => a.is_precolumbian !== false);
  const readiness = buildCollectionsReadiness(precol, snap.collections);

  assert.equal(readiness.overall.total_museums, 3);
  assert.deepEqual(readiness.overall.channels_covered.sort(), ['catalog_api', 'commons_only', 'wikidata_commons']);
  assert.equal(readiness.collections.length, 3);
  assert.ok(readiness.institutional_recommendations.length >= 5);

  const bma = readiness.collections.find((c) => c.id === 'birmingham');
  assert.ok(bma && bma.total_artworks >= 12);
  assert.equal(bma.dataset.license, 'CC BY 3.0');
});

test('askCuratorialGuide operates 100% deterministically with BM25, ES/EN/DE synonyms, and intents', async () => {
  const snap = loadSnapshot();
  const precol = snap.artworks.filter((a) => a.is_precolumbian !== false);

  const cocijo = await askCuratorialGuide({ question: '¿Qué urna zapoteca de Cocijo hay en Birmingham?' }, precol);
  assert.equal(cocijo.mode, 'verified-local');
  assert.equal(cocijo.intent, 'catalog_search');
  assert.ok(cocijo.citations.some((c) => c.id === 'birmingham-bma-1962-cocijo'));

  // Sinónimo alemán/inglés -> español
  const gefass = await askCuratorialGuide({ question: 'Gefäss Chimu ceramic', lang: 'en' }, precol);
  assert.equal(gefass.mode, 'verified-local');
  assert.ok(gefass.citations.length >= 1);
  assert.match(gefass.answer, /Found|Verified record/i);

  // Intención de comparación entre museos
  assert.equal(detectIntent('Compara Rietberg vs Cleveland y Birmingham'), 'comparison');
  const cmp = await askCuratorialGuide({ question: 'Compara Rietberg vs Cleveland y Birmingham' }, precol);
  assert.equal(cmp.mode, 'verified-local');
  assert.equal(cmp.intent, 'comparison');
  assert.match(cmp.answer, /Cleveland Museum of Art/);
  assert.match(cmp.answer, /Birmingham Museum of Art/);

  // Intención de estadísticas / licencias / Amazonía
  assert.equal(detectIntent('¿Cuántas obras y licencias hay por región incluyendo Amazonía?'), 'stats');
  const stats = await askCuratorialGuide({ question: '¿Cuántas obras y licencias hay por región incluyendo Amazonía?' }, precol);
  assert.equal(stats.intent, 'stats');
  assert.match(stats.answer, /Amazonía/);

  // Intención cronológica
  assert.equal(detectIntent('¿Cuáles son las piezas más antiguas?'), 'chronology');
  const chrono = await askCuratorialGuide({ question: '¿Cuáles son las piezas más antiguas?' }, precol);
  assert.equal(chrono.intent, 'chronology');
  assert.ok(chrono.citations.length >= 1);

  const unknown = await askCuratorialGuide({ question: 'estatua egipcia de tutankamon' }, precol);
  assert.equal(unknown.mode, 'verified-local');
  assert.match(unknown.answer, /No consta en el registro verificado/i);
});
