'use strict';

process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const test = require('node:test');

const { filterAndSortArtworks, loadCatalogData, invalidateCatalogCache, parseOptionalInt } = require('../lib/catalog-loader');
const { detectIntent } = require('../lib/ai-guide');
const { localizeArtwork } = require('../lib/translator');
const { buildCollectionsReadiness } = require('../lib/readiness');
const { buildThemesPayload } = require('../lib/themes');
const { addMemoryContribution, getContributionsForArtwork, resetSnapshotStore } = require('../lib/snapshot-store');
const { renderSwaggerHtml, buildOpenApiSpec } = require('../lib/openapi');
const { createApp } = require('../lib/create-app');
const {
  escapeCsvCell,
  getSafeBaseUrl,
  isPrivateIpAddress,
  persistContribution,
  safeTimingEqual,
} = require('../views/api-view')._internals;
const {
  clearImageCache,
  imageProxy,
  readResponseWithLimit,
  safeFetchImage,
  validateProxyUrl,
} = require('../lib/image-proxy');
const { getSslConfig } = require('../config/db');

test('loadCatalogData caches Postgres queries with single-flight deduplication and matches objeto_traducciones via db_id', async () => {
  let objQueries = 0;
  let colQueries = 0;
  let transQueries = 0;

  const mockDb = {
    isDbConfigured: () => true,
    async query(sql) {
      await new Promise((r) => setTimeout(r, 15));
      if (sql.includes('FROM objetos')) {
        objQueries += 1;
        return {
          rows: [
            {
              id: 42,
              coleccion_id: 2,
              titulo: 'Cup (Qero)',
              numero_inventario: null,
              commons_pageid: 16278302,
              imagen_url: 'https://upload.wikimedia.org/wikipedia/commons/a/ac/Cup_%28Qero%29.jpg',
              estilo_cultura: 'Inca',
              lugar_origen: 'Andes Centrales, Perú',
              fecha: '18th century',
              coleccion_slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
              coleccion_nombre: 'Birmingham Museum of Art',
            },
          ],
        };
      }
      if (sql.includes('FROM colecciones')) {
        colQueries += 1;
        return {
          rows: [
            {
              id: 2,
              nombre: 'Birmingham Museum of Art',
              slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
              ingestion_channel: 'commons_only',
            },
          ],
        };
      }
      if (sql.includes('objeto_traducciones')) {
        transQueries += 1;
        return {
          rows: [
            {
              objeto_id: 42,
              idioma: 'en',
              titulo: 'Ceremonial Inca Vessel (DB Translated Qero)',
              estilo_cultura: 'Inca Culture (DB)',
              lugar_origen: 'Central Andes, Peru',
              tipo_objeto: 'Ceremonial Cup',
              material_tecnica: 'Carved wood with mopa-mopa lacquer',
              descripcion: 'Translated directly from PostgreSQL objeto_traducciones.',
            },
          ],
        };
      }
      if (sql.includes('coleccion_traducciones')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  invalidateCatalogCache(mockDb);

  // Concurrent calls trigger only one round of SQL queries (single-flight)
  const [first, second] = await Promise.all([
    loadCatalogData({ dbClient: mockDb, ttlMs: 5000 }),
    loadCatalogData({ dbClient: mockDb, ttlMs: 5000 }),
  ]);
  // Subsequent call within TTL hits memory cache
  const third = await loadCatalogData({ dbClient: mockDb, ttlMs: 5000 });

  assert.equal(objQueries, 1);
  assert.equal(colQueries, 1);
  assert.equal(transQueries, 1);
  assert.equal(first.mode, 'postgres');
  assert.equal(second.artworks[0].id, 'birmingham-bma-qero-inca');
  assert.equal(third.artworks[0].db_id, 42);

  // Localization reads objeto_traducciones by numeric db_id
  const localized = localizeArtwork(third.artworks[0], 'en', third.translations.objectTranslations);
  assert.equal(localized.title_es, 'Ceremonial Inca Vessel (DB Translated Qero)');
  assert.equal(localized.culture, 'Inca Culture (DB)');
});

test('persistContribution binds exists.db_id directly as objeto_id even when numero_inventario is null', async () => {
  let capturedSql = '';
  let capturedParams = null;

  const mockDb = {
    async query(sql, params) {
      capturedSql = sql;
      capturedParams = params;
      return {
        rows: [
          {
            id: 99,
            objeto_id: params[1],
            artwork_external_id: params[0],
            autor_nombre: params[2],
            comunidad_o_rol: params[3],
            tipo: params[4],
            idioma: params[5],
            contenido: params[6],
            referencia_url: params[7],
            created_at: new Date().toISOString(),
          },
        ],
      };
    },
  };

  const inserted = await persistContribution({
    dbClient: mockDb,
    dbConnected: true,
    artworkId: 'birmingham-bma-1962-cocijo',
    exists: { db_id: 682, inventory_number: 'COMMONS-16278188' },
    autorNombre: 'Comunidad Zapoteca',
    comunidadORol: 'Investigación',
    tipo: 'nombre_originario',
    idioma: 'zap',
    contenido: 'Pitao Cocijo',
    refRaw: 'https://commons.wikimedia.org/wiki/File:Cocijo.jpg',
  });

  assert.equal(capturedSql.includes('VALUES ($2, $1'), true);
  assert.equal(capturedParams[1], 682);
  assert.equal(inserted.objeto_id, 682);
  assert.equal(inserted.artwork_external_id, 'birmingham-bma-1962-cocijo');
});

test('buildCollectionsReadiness does not mutate module DEFAULT_DATASET_METADATA across calls', () => {
  const baseline = buildCollectionsReadiness([], []);
  const beforeUrl = baseline.collections.find((c) => c.id === 'rietberg').dataset.url;
  const beforeDesc = baseline.collections.find((c) => c.id === 'birmingham').dataset.description;

  const res = buildCollectionsReadiness([], [
    {
      slug: 'anne-marie-und-caspar-reinhart-collection-at-museum-rietberg-zurich',
      dataset_url: 'https://example.org/mutated',
      license: 'CC0-MODIFIED',
    },
    {
      slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
      dataset_description: 'Temporary custom description',
    },
  ]);

  assert.equal(res.collections.find((c) => c.id === 'rietberg').dataset.url, 'https://example.org/mutated');

  const after = buildCollectionsReadiness([], []);
  assert.equal(after.collections.find((c) => c.id === 'rietberg').dataset.url, beforeUrl);
  assert.equal(after.collections.find((c) => c.id === 'birmingham').dataset.description, beforeDesc);
});

test('buildThemesPayload describes Rietberg 2025.336 accurately as Kuba wooden cup and not raffia textile', () => {
  const es = buildThemesPayload({ artworks: [], collections: [], lang: 'es' });
  const en = buildThemesPayload({ artworks: [], collections: [], lang: 'en' });
  assert.match(es.themes[0].exclusion_examples[0], /madera/i);
  assert.doesNotMatch(es.themes[0].exclusion_examples[0], /textil de rafia/i);
  assert.match(en.themes[0].exclusion_examples[0], /wooden cup/i);
  assert.doesNotMatch(es.themes[0].exclusion_examples[0], /raffia textile/i);
  assert.doesNotMatch(es.themes[1].curatorial_policy, /2025\.336/);
  assert.doesNotMatch(en.themes[1].curatorial_policy, /2025\.336/);
});

test('addMemoryContribution caps in-memory growth at 500 entries', () => {
  resetSnapshotStore();
  for (let i = 0; i < 530; i += 1) {
    addMemoryContribution('cleveland-1962-32', {
      autor_nombre: `User ${i}`,
      tipo: 'contexto_cultural',
      contenido: `Nota de prueba número ${i}`,
    });
  }
  const stored = getContributionsForArtwork('cleveland-1962-32');
  assert.ok(stored.length <= 500, `Expected <= 500 items, got ${stored.length}`);
  resetSnapshotStore();
});

test('security hardening: CSV formula injection, extended SSRF IPs, constant-time token, HTML escape, Host header, trust proxy, stream limit', async () => {
  // V3 CSV formula injection protection (while preserving valid negative years/coords)
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('=1+1'), "'=1+1");
  assert.equal(escapeCsvCell('+HYPERLINK("x")'), `"'${'+HYPERLINK(""x"")'}"`);
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell('-2300'), '-2300');
  assert.equal(escapeCsvCell(-77.04), '-77.04');

  // V7 Extended private/multicast IP checks
  assert.equal(isPrivateIpAddress('224.0.0.1'), true);
  assert.equal(isPrivateIpAddress('198.18.0.1'), true);
  assert.equal(isPrivateIpAddress('192.0.2.10'), true);
  assert.equal(isPrivateIpAddress('fe80::1'), true);
  assert.equal(isPrivateIpAddress('fec0::1'), true);
  assert.equal(isPrivateIpAddress('8.8.8.8'), false);

  // V1 Constant-time comparison
  assert.equal(safeTimingEqual('secret-token-123', 'secret-token-123'), true);
  assert.equal(safeTimingEqual('secret-token-123', 'secret-token-124'), false);
  assert.equal(safeTimingEqual('short', 'much-longer-secret'), false);
  assert.equal(safeTimingEqual('', 'secret'), false);

  // V6 HTML escaping in Swagger docs & spoofed Host sanitization
  const html = renderSwaggerHtml({
    ...buildOpenApiSpec('https://api.example.com'),
    info: { title: '<script>alert(1)</script>', version: '1.0"', description: '<img onerror=alert(1)>' },
  });
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);

  const prevAllowed = process.env.ALLOWED_HOSTS;
  delete process.env.ALLOWED_HOSTS;
  assert.equal(
    getSafeBaseUrl({ protocol: 'https', get: () => 'evil.com/path?x=1' }),
    'https://localhost:3001'
  );
  assert.equal(
    getSafeBaseUrl({ protocol: 'https', get: () => 'evil.com' }),
    'https://localhost:3001'
  );
  process.env.ALLOWED_HOSTS = 'api.amatohtli.org';
  assert.equal(
    getSafeBaseUrl({ protocol: 'https', get: () => 'api.amatohtli.org' }),
    'https://api.amatohtli.org'
  );
  if (prevAllowed === undefined) delete process.env.ALLOWED_HOSTS;
  else process.env.ALLOWED_HOSTS = prevAllowed;

  // #2 trust proxy defaults to false unless TRUST_PROXY is explicitly configured
  const prevEnv = process.env.NODE_ENV;
  const prevTrust = process.env.TRUST_PROXY;
  delete process.env.TRUST_PROXY;
  process.env.NODE_ENV = 'production';
  const prodApp = createApp();
  assert.equal(prodApp.get('trust proxy'), false);
  process.env.TRUST_PROXY = '1';
  assert.equal(createApp().get('trust proxy'), 1);
  if (prevTrust === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = prevTrust;
  process.env.NODE_ENV = prevEnv;

  // #5 streaming size abort before buffering oversized response
  let reads = 0;
  let cancelled = false;
  const fakeStream = new ReadableStream({
    pull(controller) {
      reads += 1;
      controller.enqueue(new Uint8Array(64));
      if (reads > 20) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const streamCtrl = new AbortController();
  const limitRes = await readResponseWithLimit({ body: fakeStream }, streamCtrl, 100);
  assert.equal(limitRes.errorStatus, 413);
  assert.equal(cancelled, true);
  assert.ok(reads <= 3, `Expected stream to abort early, read ${reads} chunks`);

  // V7 SVG blocked in safeFetchImage + #5 byte-budgeted imageProxy cache serves HIT without re-fetch
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  clearImageCache();
  globalThis.fetch = async (url) => {
    fetchCalls += 1;
    if (String(url).endsWith('.svg')) {
      return new Response('<svg onload="alert(1)"/>', {
        status: 200,
        headers: { 'content-type': 'image/svg+xml' },
      });
    }
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
      status: 200,
      headers: { 'content-type': 'image/jpeg', 'content-length': '4' },
    });
  };
  try {
    const svgBlocked = await safeFetchImage('https://upload.wikimedia.org/wikipedia/commons/test.svg');
    assert.equal(svgBlocked.errorStatus, 415);

    const makeMockRes = () => {
      const headers = {};
      return {
        headers,
        statusCode: 200,
        body: null,
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        status(code) { this.statusCode = code; return this; },
        json(v) { this.body = v; return this; },
        send(v) { this.body = v; return this; },
      };
    };

    const targetImg = 'https://openaccess-cdn.clevelandart.org/1962.32/1962.32_web.jpg';
    const beforeCalls = fetchCalls;
    const res1 = makeMockRes();
    await imageProxy({ query: { url: targetImg } }, res1);
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.headers['x-image-cache'], 'MISS');
    assert.equal(res1.headers['x-content-type-options'], 'nosniff');
    assert.match(res1.headers['content-security-policy'], /sandbox/);
    assert.equal(fetchCalls, beforeCalls + 1);

    const res2 = makeMockRes();
    await imageProxy({ query: { url: targetImg } }, res2);
    assert.equal(res2.statusCode, 200);
    assert.equal(res2.headers['x-image-cache'], 'HIT');
    assert.equal(res2.headers['x-content-type-options'], 'nosniff');
    assert.equal(fetchCalls, beforeCalls + 1, 'Cache hit must not trigger an upstream fetch');
  } finally {
    clearImageCache();
    globalThis.fetch = origFetch;
  }
});

test('query hardening & Phase 1 bugfixes: parseOptionalInt, scalar query params, translator EN types, and MCHAP comparison intent', () => {
  assert.equal(parseOptionalInt('   '), null);
  assert.equal(parseOptionalInt('1e5'), null);
  assert.equal(parseOptionalInt(['10']), null);
  assert.equal(parseOptionalInt({ x: 1 }), null);
  assert.equal(parseOptionalInt(' -2300 '), -2300);

  const sample = [{
    id: 'mchap-93192695',
    museum: { id: 'mchap', name: 'Museo Chileno de Arte Precolombino', city: 'Santiago', country: 'Chile' },
    title_es: 'Chemamüll de madera',
    title_original: 'Chemamüll de madera',
    culture: 'Mapuche',
    place_of_origin: 'Araucanía',
    region: 'Andes',
    material: 'Madera tallada',
    object_type: 'Escultura funeraria en madera',
    dimensions: 'No publicadas en ficha Commons',
    date_label: 'Fecha desconocida',
    date_start: null,
    date_end: null,
    era: 'Fecha desconocida',
    inventory_number: '',
    description_es: '[object Object]',
    is_precolumbian: true,
    ingestion_channel: 'commons_only',
  }];

  assert.equal(filterAndSortArtworks(sample, { q: { evil: 'x' }, museum: ['mchap'], year_min: '   ' }).length, 1);

  const en = localizeArtwork(sample[0], 'en');
  assert.equal(en.object_type, 'Carved wooden funerary sculpture');
  assert.equal(en.dimensions, 'Not published in Commons record');

  assert.equal(detectIntent('Diferencia entre Rietberg y MCHAP'), 'comparison');
  assert.equal(detectIntent('Rietberg y MCHAP'), 'comparison');
});

test('OWASP & Ponytail Phase 2: TLS verify default, 503 DB failure, Cloudinary scoping, query-cache stripping, and magic bytes', async () => {
  const prevSsl = process.env.DB_SSL;
  const prevReject = process.env.DB_SSL_REJECT_UNAUTHORIZED;
  process.env.DB_SSL = 'true';
  delete process.env.DB_SSL_REJECT_UNAUTHORIZED;
  assert.deepEqual(getSslConfig(), { rejectUnauthorized: true });
  process.env.DB_SSL_REJECT_UNAUTHORIZED = 'false';
  assert.deepEqual(getSslConfig(), { rejectUnauthorized: false });
  if (prevSsl === undefined) delete process.env.DB_SSL;
  else process.env.DB_SSL = prevSsl;
  if (prevReject === undefined) delete process.env.DB_SSL_REJECT_UNAUTHORIZED;
  else process.env.DB_SSL_REJECT_UNAUTHORIZED = prevReject;

  await assert.rejects(
    () =>
      persistContribution({
        dbClient: {
          async query() {
            throw new Error('relation missing');
          },
        },
        dbConnected: true,
        artworkId: 'cleveland-1962-32',
        exists: { db_id: 1, inventory_number: '1962.32' },
        autorNombre: 'Ana',
        comunidadORol: 'Curadora',
        tipo: 'contexto_cultural',
        idioma: 'es',
        contenido: 'Debe devolver 503 si falla Postgres.',
        refRaw: null,
      }),
    { status: 503 }
  );

  const evilCloud = await validateProxyUrl('https://res.cloudinary.com/other-tenant/image/upload/v1/evil.jpg');
  assert.equal(evilCloud.ok, false);
  assert.equal(evilCloud.status, 403);
  const okCloud = await validateProxyUrl('https://res.cloudinary.com/dknjjknco/image/upload/v1782266367/amatohtli/amatohtli_2025.1171.jpg?cb=999');
  assert.equal(okCloud.ok, true);
  assert.equal(okCloud.url.includes('cb='), false);

  const origFetch = globalThis.fetch;
  let upstreamCount = 0;
  clearImageCache();
  globalThis.fetch = async (url) => {
    upstreamCount += 1;
    if (String(url).includes('spoofed')) {
      return new Response('<html><script>alert(1)</script></html>', {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), {
      status: 200,
      headers: { 'content-type': 'image/jpeg', 'content-length': '6' },
    });
  };
  try {
    const spoofed = await safeFetchImage('https://upload.wikimedia.org/wikipedia/commons/1/18/spoofed.png');
    assert.equal(spoofed.errorStatus, 415);

    const makeRes = () => {
      const headers = {};
      return {
        headers,
        statusCode: 200,
        body: null,
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        status(code) { this.statusCode = code; return this; },
        json(v) { this.body = v; return this; },
        send(v) { this.body = v; return this; },
      };
    };
    const r1 = makeRes();
    await imageProxy({ query: { url: 'https://openaccess-cdn.clevelandart.org/1962.32/1962.32_web.jpg?cb=1' } }, r1);
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.headers['cross-origin-resource-policy'], 'cross-origin');
    assert.equal(r1.headers['x-image-cache'], 'MISS');

    const r2 = makeRes();
    await imageProxy({ query: { url: 'https://openaccess-cdn.clevelandart.org/1962.32/1962.32_web.jpg?cb=2' } }, r2);
    assert.equal(r2.statusCode, 200);
    assert.equal(r2.headers['x-image-cache'], 'HIT');
    assert.equal(upstreamCount, 2);
  } finally {
    clearImageCache();
    globalThis.fetch = origFetch;
  }
});
