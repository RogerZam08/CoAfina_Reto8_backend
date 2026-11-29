'use strict';

process.env.NODE_ENV = 'test';
delete process.env.DB_HOST;

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  MAX_TRANSLATE_RESPONSE_BYTES,
  PROVIDER,
  assertSafeLibreTranslateHost,
  checkLibreTranslate,
  chunkSegments,
  createTranslationJob,
  filterPendingJobs,
  hashSourceFields,
  isMetadataOrLinkLocalIp,
  parseArgs,
  run,
  saveJobs,
  translateTexts,
  validateLibreTranslateBaseUrl,
} = require('../scripts/translate-objects');

test('parseArgs valida parámetros CLI de translate-objects', () => {
  assert.deepEqual(parseArgs(['node', 's']), {
    dryRun: false,
    limit: null,
    collection: null,
    target: 'en',
    help: false,
  });
  assert.deepEqual(parseArgs(['node', 's', '--dry-run', '--target', 'es', '--limit', '10', '--collection', 'cleveland-museum-of-art']), {
    dryRun: true,
    limit: 10,
    collection: 'cleveland-museum-of-art',
    target: 'es',
    help: false,
  });
  assert.throws(() => parseArgs(['node', 's', '--target', 'fr']), /--target/);
  assert.throws(() => parseArgs(['node', 's', '--limit', '0']), /--limit/);
  assert.throws(() => parseArgs(['node', 's', '--collection', '../etc/passwd']), /--collection/);
});

test('validateLibreTranslateBaseUrl restringe esquema y hosts remotos sin opt-in explícito', () => {
  const prevAllow = process.env.LIBRETRANSLATE_ALLOW_REMOTE;
  try {
    delete process.env.LIBRETRANSLATE_ALLOW_REMOTE;
    assert.equal(validateLibreTranslateBaseUrl('http://127.0.0.1:5000'), 'http://127.0.0.1:5000/');
    assert.equal(validateLibreTranslateBaseUrl('http://localhost:5050/'), 'http://localhost:5050/');
    assert.throws(() => validateLibreTranslateBaseUrl('ftp://127.0.0.1:5000'), /esquema http: o https:/);
    assert.throws(() => validateLibreTranslateBaseUrl('http://user:pass@127.0.0.1:5000'), /credenciales/);
    assert.throws(() => validateLibreTranslateBaseUrl('https://translate.example.org'), /remota bloqueada/i);

    process.env.LIBRETRANSLATE_ALLOW_REMOTE = 'true';
    assert.equal(validateLibreTranslateBaseUrl('https://translate.example.org'), 'https://translate.example.org/');
  } finally {
    if (prevAllow === undefined) delete process.env.LIBRETRANSLATE_ALLOW_REMOTE;
    else process.env.LIBRETRANSLATE_ALLOW_REMOTE = prevAllow;
  }
});

test('hashSourceFields y filterPendingJobs protegen filas revisadas y omiten hashes sin cambios', () => {
  const unchangedRow = {
    id: 1,
    titulo: 'Vasija ceremonial',
    estilo_cultura: 'Maya',
    tipo_objeto: 'Vasija',
    collection_slug: 'cleveland-museum-of-art',
  };
  const baseJob = createTranslationJob(unchangedRow, 'objeto');
  unchangedRow.translated_source_hash = baseJob.sourceHash;

  const reviewedDirtyRow = {
    id: 2,
    titulo: 'Figura actualizada',
    estilo_cultura: 'Olmeca',
    translated_source_hash: 'outdated-hash',
    translation_estado: 'revisada',
  };

  const pendingRow = {
    id: 3,
    titulo: 'Figur',
    estilo_cultura: 'Cultura Valdivia',
    translated_source_hash: null,
    translation_estado: 'automatica',
  };

  const jobs = [
    createTranslationJob(unchangedRow, 'objeto'),
    createTranslationJob(reviewedDirtyRow, 'objeto'),
    createTranslationJob(pendingRow, 'objeto'),
  ];
  const pending = filterPendingJobs(jobs);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, 3);
  assert.equal(
    hashSourceFields({ titulo: 'A', tipo_objeto: 'B' }),
    hashSourceFields({ titulo: 'A', tipo_objeto: 'B' })
  );
});

test('chunkSegments respeta límites de batch y longitud máxima', () => {
  const batch = chunkSegments([
    { field: 'titulo', text: 'a'.repeat(12000) },
    { field: 'descripcion', text: 'b'.repeat(12000) },
  ]);
  assert.equal(batch.length, 2);
  assert.throws(() => chunkSegments([{ field: 'descripcion', text: 'x'.repeat(30001) }]), /supera el límite/);
});

test('saveJobs escribe en columnas explícitas y protege estado = revisada en SQL', async () => {
  const executed = [];
  const fakeDb = {
    async connect() {
      return {
        async query(sql, values) {
          executed.push({ sql, values });
          return { rowCount: 1 };
        },
        release() {},
      };
    },
  };

  const jobs = [
    {
      entityType: 'objeto',
      id: 15,
      sourceHash: 'a'.repeat(64),
      translationEstado: 'automatica',
      translatedFields: {
        titulo: 'Ceremonial vessel '.repeat(40),
        estilo_cultura: 'Maya',
        lugar_origen: 'Guatemala',
        tipo_objeto: 'Vessel',
        material_tecnica: 'Ceramic',
        descripcion: 'Polychrome Maya vessel.',
      },
    },
    {
      entityType: 'objeto',
      id: 16,
      sourceHash: 'b'.repeat(64),
      translationEstado: 'revisada',
      translatedFields: { titulo: 'Should not execute' },
    },
    {
      entityType: 'coleccion',
      id: 2,
      title: 'Birmingham Museum of Art',
      sourceHash: 'c'.repeat(64),
      translationEstado: null,
      translatedFields: {
        nombre: 'Birmingham Museum of Art',
        descripcion: 'Open Wikimedia Commons collection.',
      },
    },
  ];

  await saveJobs(jobs, 'en', fakeDb);
  const objInsert = executed.find(c => c.sql.includes('INSERT INTO objeto_traducciones'));
  const colInsert = executed.find(c => c.sql.includes('INSERT INTO coleccion_traducciones'));

  assert.ok(objInsert);
  assert.match(objInsert.sql, /WHERE objeto_traducciones\.estado IS DISTINCT FROM 'revisada'/);
  assert.match(objInsert.sql, /COALESCE\(NULLIF\(EXCLUDED\.titulo, ''\), objeto_traducciones\.titulo\)/);
  assert.match(objInsert.sql, /COALESCE\(NULLIF\(EXCLUDED\.descripcion, ''\), objeto_traducciones\.descripcion\)/);
  assert.doesNotMatch(objInsert.sql, /\bcampos\b/);
  assert.equal(objInsert.values[0], 15);
  assert.equal(objInsert.values[1], 'en');
  assert.equal(objInsert.values[2].length, 512);
  assert.equal(objInsert.values[9], PROVIDER);

  assert.equal(executed.some(c => Array.isArray(c.values) && c.values[0] === 16), false);

  assert.ok(colInsert);
  assert.match(colInsert.sql, /WHERE coleccion_traducciones\.estado IS DISTINCT FROM 'revisada'/);
  assert.match(colInsert.sql, /COALESCE\(NULLIF\(EXCLUDED\.descripcion, ''\), coleccion_traducciones\.descripcion\)/);
  assert.equal(colInsert.values[0], 2);
});

test('run ejecuta ciclo completo con mock LibreTranslate + mock DB sin llamar red real', async () => {
  const queries = [];
  const fakeDb = {
    isDbConfigured: () => true,
    async query(sql, values) {
      queries.push({ sql, values });
      if (sql.includes('FROM objetos')) {
        return {
          rows: [
            {
              id: 7,
              titulo: 'Figur aus Ton',
              estilo_cultura: 'Cultura Valdivia',
              lugar_origen: 'Ecuador',
              tipo_objeto: 'Figura',
              material_tecnica: 'Cerámica',
              descripcion: 'Figurilla ceremonial',
              collection_slug: 'anne-marie-und-caspar-reinhart-collection-at-museum-rietberg-zurich',
              translated_source_hash: null,
              translation_estado: null,
            },
            {
              id: 8,
              titulo: 'Revisada manual',
              estilo_cultura: 'Maya',
              collection_slug: 'cleveland-museum-of-art',
              translated_source_hash: 'old-hash',
              translation_estado: 'revisada',
            },
          ],
        };
      }
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql, values) {
          queries.push({ sql, values });
          return { rowCount: 1 };
        },
        release() {},
      };
    },
  };

  const requests = [];
  const fakeFetch = async (url, init = {}) => {
    const target = String(url);
    requests.push(target);
    if (target.endsWith('/languages')) {
      return new Response(
        JSON.stringify([
          { code: 'de', targets: ['en', 'es'] },
          { code: 'en', targets: ['es'] },
          { code: 'es', targets: ['en'] },
          { code: 'it', targets: ['en'] },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    const body = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        translatedText: `EN:${body.q}`,
        detectedLanguage: { language: body.source === 'auto' ? 'de' : body.source, confidence: 95 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const drySummary = await run(['node', 's', '--dry-run'], { dbClient: fakeDb, fetchImpl: fakeFetch });
  assert.equal(drySummary.pending, 1);
  assert.equal(drySummary.skipped, 1);
  assert.equal(requests.length, 0);

  const summary = await run(['node', 's', '--target', 'en'], { dbClient: fakeDb, fetchImpl: fakeFetch });
  assert.equal(summary.translated, 1);
  assert.equal(summary.skipped, 1);
  assert.ok(requests.some(u => u.endsWith('/languages')));
  assert.ok(requests.some(u => u.endsWith('/translate')));

  const insert = queries.find(q => q.sql.includes('INSERT INTO objeto_traducciones'));
  assert.ok(insert);
  assert.equal(insert.values[0], 7);
  assert.equal(insert.values[2], 'EN:Figur aus Ton');

  await assert.rejects(
    run(['node', 's', '--target', 'en'], {
      dbClient: fakeDb,
      fetchImpl: async () => new Response(JSON.stringify([{ code: 'es', targets: ['en'] }]), { status: 200 }),
    }),
    /no tiene modelos hacia en/
  );
});

test('SSRF, redirecciones 3xx y límite 1 MB en checkLibreTranslate y translateTexts', async () => {
  const prevAllowRemote = process.env.LIBRETRANSLATE_ALLOW_REMOTE;
  const prevAllowPrivate = process.env.LIBRETRANSLATE_ALLOW_PRIVATE;
  try {
    process.env.LIBRETRANSLATE_ALLOW_REMOTE = 'true';
    delete process.env.LIBRETRANSLATE_ALLOW_PRIVATE;

    assert.equal(isMetadataOrLinkLocalIp('169.254.169.254'), true);
    assert.equal(isMetadataOrLinkLocalIp('::ffff:a9fe:a9fe'), true);
    assert.equal(isMetadataOrLinkLocalIp('fe80::1'), true);

    assert.throws(() => validateLibreTranslateBaseUrl('http://169.254.169.254'), /link-local|metadatos/);
    assert.throws(() => validateLibreTranslateBaseUrl('http://[::ffff:169.254.169.254]'), /link-local|metadatos/);
    assert.throws(() => validateLibreTranslateBaseUrl('http://[fe80::1]'), /link-local|metadatos/);
    assert.throws(() => validateLibreTranslateBaseUrl('http://10.0.0.5:5000'), /privada bloqueada/i);

    await assert.rejects(
      assertSafeLibreTranslateHost('https://translate.internal', async () => [{ address: '10.0.0.5', family: 4 }]),
      /privada bloqueada/i
    );

    process.env.LIBRETRANSLATE_ALLOW_PRIVATE = 'true';
    assert.equal(
      await assertSafeLibreTranslateHost('https://translate.internal', async () => [{ address: '10.0.0.5', family: 4 }]),
      'https://translate.internal/'
    );
    await assert.rejects(
      assertSafeLibreTranslateHost('https://metadata.internal', async () => [{ address: '169.254.169.254', family: 4 }]),
      /link-local|metadatos/
    );
    await assert.rejects(
      assertSafeLibreTranslateHost('https://metadata6.internal', async () => [{ address: '::ffff:169.254.169.254', family: 6 }]),
      /link-local|metadatos/
    );

    let redirectInit = null;
    await assert.rejects(
      checkLibreTranslate('http://127.0.0.1:5000', 'en', async (_url, init) => {
        redirectInit = init;
        return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } });
      }),
      /redirección no permitida/i
    );
    assert.equal(redirectInit.redirect, 'manual');

    let postCalls = 0;
    await assert.rejects(
      translateTexts(['Hola'], {
        baseUrl: 'http://127.0.0.1:5000',
        apiKey: 'secret-lt-key',
        targetLanguage: 'en',
        fetchImpl: async (_url, init) => {
          postCalls += 1;
          assert.equal(init.redirect, 'manual');
          return new Response(null, { status: 307, headers: { location: 'http://169.254.169.254/' } });
        },
      }),
      /redirección no permitida/i
    );
    assert.equal(postCalls, 1);

    const oversized = 'x'.repeat(MAX_TRANSLATE_RESPONSE_BYTES + 128);
    await assert.rejects(
      checkLibreTranslate('http://127.0.0.1:5000', 'en', async () => new Response(oversized, { status: 200 })),
      /supera el límite/i
    );
    await assert.rejects(
      translateTexts(['Hola'], {
        baseUrl: 'http://127.0.0.1:5000',
        targetLanguage: 'en',
        fetchImpl: async () => new Response(oversized, { status: 200 }),
      }),
      /supera el límite/i
    );
  } finally {
    if (prevAllowRemote === undefined) delete process.env.LIBRETRANSLATE_ALLOW_REMOTE;
    else process.env.LIBRETRANSLATE_ALLOW_REMOTE = prevAllowRemote;
    if (prevAllowPrivate === undefined) delete process.env.LIBRETRANSLATE_ALLOW_PRIVATE;
    else process.env.LIBRETRANSLATE_ALLOW_PRIVATE = prevAllowPrivate;
  }
});
