'use strict';

process.env.NODE_ENV = 'test';
delete process.env.DB_HOST;

const assert = require('node:assert/strict');
const test = require('node:test');

const { askCuratorialGuide, detectIntent } = require('../lib/ai-guide');
const { buildCollectionsReadiness } = require('../lib/readiness');
const { loadSnapshot } = require('../lib/snapshot-store');
const { buildThemesPayload } = require('../lib/themes');

test('buildCollectionsReadiness reports all 4 museums, 3 ingestion channels, and recommendations', () => {
  const snap = loadSnapshot();
  const precol = snap.artworks.filter((a) => a.is_precolumbian !== false);
  const readiness = buildCollectionsReadiness(precol, snap.collections);

  assert.equal(readiness.overall.total_museums, 4);
  assert.deepEqual(readiness.overall.channels_covered.sort(), ['catalog_api', 'commons_only', 'wikidata_commons']);
  assert.equal(readiness.collections.length, 4);
  assert.ok(readiness.institutional_recommendations.length >= 5);

  const bma = readiness.collections.find((c) => c.id === 'birmingham');
  assert.ok(bma && bma.total_artworks >= 12);
  assert.equal(bma.dataset.license, 'CC BY 3.0');

  const mchap = readiness.collections.find((c) => c.id === 'mchap');
  assert.ok(mchap && mchap.total_artworks >= 15);
  assert.equal(mchap.country, 'Chile');
  assert.equal(mchap.ingestion_channel, 'commons_only');
});

test('buildThemesPayload returns arte-precolombino active and PoC themes in ES and EN', () => {
  const snap = loadSnapshot();
  const es = buildThemesPayload({ artworks: snap.artworks, collections: snap.collections, lang: 'es' });
  assert.equal(es.active_theme, 'arte-precolombino');
  assert.equal(es.themes.length, 3);
  const active = es.themes.find((t) => t.slug === 'arte-precolombino');
  assert.equal(active.status, 'active');
  assert.equal(active.total_museums, 4);
  assert.ok(active.total_artworks >= 700);
  const textiles = es.themes.find((t) => t.slug === 'textiles-etnograficos');
  assert.equal(textiles.status, 'poc');
  assert.equal(textiles.total_artworks, 0);

  const en = buildThemesPayload({ artworks: snap.artworks, collections: snap.collections, lang: 'en' });
  assert.equal(en.themes[0].title, 'Pre-Columbian Art');
  assert.equal(en.themes[2].slug, 'ceramica-tradicional-latam');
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
  assert.match(unknown.answer, /Museo Chileno de Arte Precolombino/);
  assert.equal(unknown.followUpQuestions.some((q) => /4 museos/i.test(q)), true);

  const unknownEn = await askCuratorialGuide({ question: 'tutankhamun sphinx pharaoh', lang: 'en' }, precol);
  assert.match(unknownEn.answer, /Museo Chileno de Arte Precolombino/);
  assert.equal(unknownEn.followUpQuestions.some((q) => /4 museums/i.test(q)), true);

  // Cobertura MCHAP / Chile / Mapuche en motor BM25
  const mchapGuide = await askCuratorialGuide({ question: '¿Qué escultura funeraria Chemamüll mapuche hay en Chile?' }, precol);
  assert.equal(mchapGuide.mode, 'verified-local');
  assert.ok(mchapGuide.citations.some((c) => c.id === 'mchap-93192695'));
  assert.equal(mchapGuide.followUpQuestions.some((q) => /4 museos/i.test(q)), true);
  assert.equal(mchapGuide.followUpQuestions.some((q) => /MCHAP/i.test(q)), true);
});
