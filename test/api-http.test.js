'use strict';

process.env.NODE_ENV = 'test';
delete process.env.DB_HOST;

const assert = require('node:assert/strict');
const test = require('node:test');

const { createApp } = require('../lib/create-app');
const { resetSnapshotStore } = require('../lib/snapshot-store');
const { clearImageCache } = require('../lib/image-proxy');
const { _internals } = require('../views/api-view');

async function withServer(fn) {
  resetSnapshotStore();
  _internals.invalidateCatalogCache();
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('HTTP integration: health, artworks filtering/pagination, Kuba exclusion, readiness, export', async () => {
  await withServer(async (base) => {
    const healthResp = await fetch(`${base}/api/health`);
    assert.equal(healthResp.status, 200);
    const health = await healthResp.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.mode, 'snapshot');
    assert.equal(health.collections.length, 4);
    assert.deepEqual(health.collections.map((c) => c.slug).sort(), ['birmingham', 'cleveland', 'mchap', 'rietberg']);

    const listResp = await fetch(`${base}/api/artworks`);
    assert.equal(listResp.status, 200);
    assert.equal(listResp.headers.get('x-data-source'), 'snapshot');
    const artworks = await listResp.json();
    assert.ok(Array.isArray(artworks) && artworks.length >= 750);
    assert.equal(artworks.some((a) => a.inventory_number === '2025.336'), false);
    assert.equal(artworks.some((a) => a.museum.id === 'birmingham'), true);
    assert.equal(artworks.some((a) => a.museum.id === 'cleveland'), true);
    assert.equal(artworks.some((a) => a.museum.id === 'mchap'), true);
    assert.equal(artworks.some((a) => a.museum.id === 'rietberg'), true);

    const mchapResp = await fetch(`${base}/api/artworks?museum=mchap`);
    assert.equal(mchapResp.status, 200);
    const mchapList = await mchapResp.json();
    assert.equal(mchapList.length, 15);
    assert.equal(mchapList.every((a) => a.museum.country === 'Chile' && a.ingestion_channel === 'commons_only'), true);

    const sample = artworks[0];
    assert.ok('coordinates' in sample);
    assert.ok('ingestion_channel' in sample);
    assert.ok('completeness_score' in sample);

    const pagResp = await fetch(`${base}/api/artworks?paginated=true&page=1&limit=10&museum=birmingham`);
    assert.equal(pagResp.status, 200);
    const pag = await pagResp.json();
    assert.equal(pag.page, 1);
    assert.equal(pag.limit, 10);
    assert.equal(pag.items.length, 10);
    assert.ok(pag.total >= 12);

    const readyResp = await fetch(`${base}/api/collections/readiness`);
    assert.equal(readyResp.status, 200);
    const ready = await readyResp.json();
    assert.equal(ready.collections.length, 4);

    const themesEsResp = await fetch(`${base}/api/themes?lang=es`);
    assert.equal(themesEsResp.status, 200);
    const themesEs = await themesEsResp.json();
    assert.equal(themesEs.active_theme, 'arte-precolombino');
    assert.equal(themesEs.themes.length, 3);
    assert.equal(themesEs.themes[0].status, 'active');
    assert.equal(themesEs.themes[0].total_museums, 4);
    assert.ok(themesEs.themes[0].total_artworks >= 750);

    const themesEnResp = await fetch(`${base}/api/themes?lang=en`);
    assert.equal(themesEnResp.status, 200);
    const themesEn = await themesEnResp.json();
    assert.equal(themesEn.themes[0].title, 'Pre-Columbian Art');
    assert.equal(themesEn.themes[1].status, 'poc');

    const csvResp = await fetch(`${base}/api/export/csv?museum=birmingham`);
    assert.equal(csvResp.status, 200);
    assert.match(csvResp.headers.get('content-type'), /text\/csv/);

    const geoResp = await fetch(`${base}/api/export/geojson?museum=cleveland`);
    assert.equal(geoResp.status, 200);
    const geo = await geoResp.json();
    assert.equal(geo.type, 'FeatureCollection');
    assert.ok(geo.features.length > 0);
  });
});

test('HTTP integration: upstream colecciones, filters, year_min/year_max, sin_fecha, lang=en', async () => {
  await withServer(async (base) => {
    const colResp = await fetch(`${base}/api/colecciones?lang=en`);
    assert.equal(colResp.status, 200);
    const colData = await colResp.json();
    assert.equal(colData.total, 4);
    assert.ok(colData.colecciones.every((c) => c.short_name && typeof c.total_objetos === 'number'));

    const fltResp = await fetch(`${base}/api/filters?lang=en`);
    assert.equal(fltResp.status, 200);
    const flt = await fltResp.json();
    assert.ok(Array.isArray(flt.regiones) && flt.regiones.includes('Mesoamerica'));
    assert.ok(typeof flt.year_min === 'number' && typeof flt.year_max === 'number');
    assert.ok(typeof flt.total_sin_fecha === 'number' && flt.total_sin_fecha > 0);

    const sinFechaResp = await fetch(`${base}/api/artworks?sin_fecha=true`);
    assert.equal(sinFechaResp.status, 200);
    const sinFecha = await sinFechaResp.json();
    assert.ok(sinFecha.length > 0);
    assert.equal(sinFecha.every((a) => a.date_start === null && a.date_end === null), true);

    const rangeResp = await fetch(`${base}/api/artworks?year_min=-1000&year_max=500&lang=en`);
    assert.equal(rangeResp.status, 200);
    const ranged = await rangeResp.json();
    assert.ok(ranged.length > 0);
    assert.equal(ranged.every((a) => a.date_start !== null && a.date_end >= -1000 && a.date_start <= 500), true);
    assert.equal(ranged.some((a) => a.region === 'Mesoamerica' || a.region === 'Andes'), true);

    const byColResp = await fetch(`${base}/api/objects?coleccion_id=2`);
    assert.equal(byColResp.status, 200);
    const byCol = await byColResp.json();
    assert.equal(byCol.total, 12);
  });
});

test('HTTP integration: contributions, ai guide, SSRF rejection, 404 JSON, OpenAPI', async () => {
  await withServer(async (base) => {
    const getContrib = await fetch(`${base}/api/artworks/cleveland-1962-32/contributions`);
    assert.equal(getContrib.status, 200);
    const contribData = await getContrib.json();
    assert.ok(contribData.total >= 1);

    const arnContrib = await fetch(`${base}/api/artworks/mchap-93192695/contributions?tipo=nombre_originario&idioma=arn`);
    assert.equal(arnContrib.status, 200);
    const arnJson = await arnContrib.json();
    assert.equal(arnJson.total, 1);
    assert.equal(arnJson.items[0].idioma, 'arn');
    assert.match(arnJson.items[0].contenido, /Chemamüll/);

    const emptyFilter = await fetch(`${base}/api/artworks/mchap-93192695/contributions?idioma=es`);
    assert.equal(emptyFilter.status, 200);
    const emptyFilterJson = await emptyFilter.json();
    assert.equal(emptyFilterJson.total, 0);

    for (const [id, code] of [
      ['birmingham-bma-1962-cocijo', 'zap'],
      ['birmingham-bma-qero-inca', 'qu'],
      ['birmingham-bma-huehueteotl', 'nah'],
    ]) {
      const r = await fetch(`${base}/api/artworks/${id}/contributions?tipo=nombre_originario&idioma=${code}`);
      assert.equal(r.status, 200);
      const j = await r.json();
      assert.equal(j.total, 1);
      assert.equal(j.items[0].idioma, code);
    }

    const prevWrite = process.env.CONTRIBUTIONS_WRITE;
    const prevModToken = process.env.CONTRIBUTION_MODERATION_TOKEN;
    try {
      delete process.env.CONTRIBUTIONS_WRITE;
      const closedContrib = await fetch(`${base}/api/artworks/cleveland-1962-32/contributions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autor_nombre: 'Investigación Comunitaria',
          tipo: 'contexto_cultural',
          contenido: 'Aporte bloqueado por defecto.',
        }),
      });
      assert.equal(closedContrib.status, 403);

      process.env.CONTRIBUTIONS_WRITE = 'on';
      const badContrib = await fetch(`${base}/api/artworks/cleveland-1962-32/contributions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autor_nombre: '', tipo: 'otro', contenido: '' }),
      });
      assert.equal(badContrib.status, 400);

      const badLangContrib = await fetch(`${base}/api/artworks/cleveland-1962-32/contributions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autor_nombre: 'Investigación Comunitaria',
          tipo: 'contexto_cultural',
          idioma: 'invalid_lang!',
          contenido: 'Registro con idioma inválido.',
        }),
      });
      assert.equal(badLangContrib.status, 400);

      const okContrib = await fetch(`${base}/api/artworks/cleveland-1962-32/contributions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autor_nombre: 'Investigación Comunitaria',
          comunidad_o_rol: 'Archivo Epigráfico',
          tipo: 'contexto_cultural',
          contenido: 'Registro verificado durante prueba de integración.',
        }),
      });
      assert.equal(okContrib.status, 201);

      process.env.CONTRIBUTION_MODERATION_TOKEN = 'mod-secret-phase2-token';
      const unauthMod = await fetch(`${base}/api/artworks/cleveland-1962-32/contributions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autor_nombre: 'Investigación Comunitaria',
          tipo: 'nombre_originario',
          idioma: 'arn',
          contenido: 'Chemamüll — registro moderado',
        }),
      });
      assert.equal(unauthMod.status, 401);

      const okMod = await fetch(`${base}/api/artworks/cleveland-1962-32/contributions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-moderation-token': 'mod-secret-phase2-token',
        },
        body: JSON.stringify({
          autor_nombre: 'Investigación Comunitaria',
          tipo: 'nombre_originario',
          idioma: 'arn',
          contenido: 'Chemamüll — registro moderado',
        }),
      });
      assert.equal(okMod.status, 201);
    } finally {
      if (prevWrite === undefined) delete process.env.CONTRIBUTIONS_WRITE;
      else process.env.CONTRIBUTIONS_WRITE = prevWrite;
      if (prevModToken === undefined) delete process.env.CONTRIBUTION_MODERATION_TOKEN;
      else process.env.CONTRIBUTION_MODERATION_TOKEN = prevModToken;
    }

    const aiResp = await fetch(`${base}/api/ai/guide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '¿Qué obras de oro Nasca tiene Cleveland?' }),
    });
    assert.equal(aiResp.status, 200);
    const ai = await aiResp.json();
    assert.equal(ai.mode, 'verified-local');
    assert.equal(ai.intent, 'catalog_search');
    assert.ok(ai.citations.length >= 1);

    assert.equal(_internals.ALLOWED_IMAGE_HOSTS.has('thumb.wikimedia.org'), true);

    const ssrf1 = await fetch(`${base}/api/proxy?url=${encodeURIComponent(`${base}/api/health`)}`);
    assert.equal(ssrf1.status, 403);
    const ssrf2 = await fetch(`${base}/api/proxy?url=${encodeURIComponent('https://169.254.169.254/latest/meta-data/')}`);
    assert.equal(ssrf2.status, 403);

    const adminDenied = await fetch(`${base}/api/check-urls`);
    assert.equal(adminDenied.status, 403);

    const notFound = await fetch(`${base}/api/no-existe`);
    assert.equal(notFound.status, 404);
    const notFoundJson = await notFound.json();
    assert.equal(notFoundJson.error, 'Not Found');

    const badJson = await fetch(`${base}/api/ai/guide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    const oapi = await fetch(`${base}/api/openapi.json`);
    assert.equal(oapi.status, 200);
    const spec = await oapi.json();
    assert.equal(spec.openapi, '3.1.0');
    assert.ok(spec.paths['/api/colecciones']);
    assert.ok(spec.paths['/api/filters']);
    assert.ok(spec.paths['/api/themes']);

    const docs = await fetch(`${base}/api/docs`);
    assert.equal(docs.status, 200);
    assert.match(docs.headers.get('content-type'), /text\/html/);

    const legacyBc = await fetch(`${base}/api/objects/anio/-2300`);
    assert.equal(legacyBc.status, 200);
    const legacyBcJson = await legacyBc.json();
    assert.ok(legacyBcJson.total >= 2);

    const badArrayGuide = await fetch(`${base}/api/ai/guide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '[]',
    });
    assert.equal(badArrayGuide.status, 400);

    const blankArtwork = await fetch(`${base}/api/artworks/%20`);
    assert.equal(blankArtwork.status, 404);

    const blankYear = await fetch(`${base}/api/objects/anio/%20`);
    assert.equal(blankYear.status, 400);

    const unpaginatedExplicit = await fetch(`${base}/api/artworks?paginated=false&museum=mchap&limit=5`);
    assert.equal(unpaginatedExplicit.status, 200);
    const unpaginatedList = await unpaginatedExplicit.json();
    assert.equal(Array.isArray(unpaginatedList), true);
    assert.equal(unpaginatedList.length, 15);

    const legacySearch = await fetch(`${base}/api/objects/buscar?q=chancay`);
    assert.equal(legacySearch.status, 200);
    const legacySearchJson = await legacySearch.json();
    assert.ok(legacySearchJson.total >= 1);
  });
});

test('HTTP integration: Phase 2 OWASP headers, proxy CORP, and check-urls hardening + rate limit', async () => {
  await withServer(async (base) => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAdminToken = process.env.ADMIN_TOKEN;
    const prevFetch = globalThis.fetch;
    try {
      const healthResp = await prevFetch(`${base}/api/health`);
      assert.equal(healthResp.status, 200);
      assert.equal(healthResp.headers.get('x-frame-options'), 'DENY');
      assert.equal(healthResp.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.equal(healthResp.headers.get('x-content-type-options'), 'nosniff');
      const permPolicy = healthResp.headers.get('permissions-policy') || '';
      assert.match(permPolicy, /camera=\(\)/);
      assert.match(permPolicy, /geolocation=\(\)/);
      assert.match(permPolicy, /microphone=\(\)/);
      const apiCsp = healthResp.headers.get('content-security-policy') || '';
      assert.match(apiCsp, /default-src 'none'/);
      assert.match(apiCsp, /frame-ancestors 'none'/);
      assert.doesNotMatch(apiCsp, /unsafe-inline/);

      const docsResp = await prevFetch(`${base}/api/docs`);
      assert.equal(docsResp.status, 200);
      const docsCsp = docsResp.headers.get('content-security-policy') || '';
      assert.match(docsCsp, /sha256-/);
      assert.match(docsCsp, /frame-ancestors 'none'/);
      assert.doesNotMatch(docsCsp, /unsafe-inline/);

      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      globalThis.fetch = async (url, init) => {
        const target = String(url);
        if (target.startsWith(base)) return prevFetch(url, init);
        if (init && init.method === 'HEAD') {
          return new Response(null, {
            status: 301,
            headers: { location: 'https://upload.wikimedia.org/redirected.jpg' },
          });
        }
        return new Response(pngBytes, {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': String(pngBytes.length) },
        });
      };

      const proxyResp = await prevFetch(
        `${base}/api/proxy?url=${encodeURIComponent('https://res.cloudinary.com/dknjjknco/image/upload/v1/test-corp.png')}`
      );
      assert.equal(proxyResp.status, 200);
      assert.equal(proxyResp.headers.get('cross-origin-resource-policy'), 'cross-origin');
      assert.equal(proxyResp.headers.get('x-content-type-options'), 'nosniff');

      process.env.NODE_ENV = 'production';
      process.env.ADMIN_TOKEN = 'too-short-token';
      const shortTokenResp = await prevFetch(`${base}/api/check-urls`);
      assert.equal(shortTokenResp.status, 403);
      process.env.NODE_ENV = prevNodeEnv;

      const strongToken = 'a'.repeat(32);
      process.env.ADMIN_TOKEN = strongToken;
      const checkResp = await prevFetch(`${base}/api/check-urls?limit=1`, {
        headers: { Authorization: `Bearer ${strongToken}` },
      });
      assert.equal(checkResp.status, 200);
      const checkJson = await checkResp.json();
      assert.equal(checkJson.total, 1);
      assert.equal(checkJson.valid, 1);
      assert.equal(checkJson.invalid, 0);

      let hit429 = false;
      for (let i = 0; i < 12; i += 1) {
        const r = await prevFetch(`${base}/api/check-urls`, {
          headers: { 'x-admin-token': 'invalid-token' },
        });
        if (r.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.equal(hit429, true);
    } finally {
      globalThis.fetch = prevFetch;
      clearImageCache();
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevAdminToken === undefined) delete process.env.ADMIN_TOKEN;
      else process.env.ADMIN_TOKEN = prevAdminToken;
    }
  });
});
