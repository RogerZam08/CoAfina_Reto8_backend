#!/usr/bin/env node
'use strict';

/**
 * Pipeline seguro de traducción hacia `objeto_traducciones` y `coleccion_traducciones`
 * usando una instancia explícita de LibreTranslate (por defecto http://127.0.0.1:5000).
 *
 * Seguridad y curaduría:
 *  - Solo permite URLs `http:` / `https:` (bloquea destinos no locales salvo `LIBRETRANSLATE_ALLOW_REMOTE=true`).
 *  - Calcula `source_hash` SHA-256 sobre los campos fuente para saltar fichas sin cambios.
 *  - Protege estrictamente filas con `estado = 'revisada'` tanto antes de traducir como en SQL
 *    (`WHERE estado IS DISTINCT FROM 'revisada'`).
 *  - Escribe directamente en las columnas relacionales de `objeto_traducciones` y `coleccion_traducciones`.
 */

const { createHash } = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');
const defaultDb = require('../config/db');
const { isPrivateIpAddress, readResponseWithLimit } = require('../lib/image-proxy');

const DEFAULT_TARGET_LANGUAGE = 'en';
const SUPPORTED_TARGET_LANGUAGES = ['en', 'es'];
const DEFAULT_LIBRETRANSLATE_URL = 'http://127.0.0.1:5000';
const PROVIDER = 'libretranslate-local';
const OBJECT_BATCH_SIZE = 20;
const MAX_TEXTS_PER_BATCH = 64;
const MAX_CHARS_PER_BATCH = 20_000;
const MAX_TEXT_LENGTH = 30_000;
const MAX_TRANSLATE_RESPONSE_BYTES = 1024 * 1024; // 1 MB
const MAX_RETRIES = 4;
const REQUEST_TIMEOUT_MS = 20_000;
const TRANSLATION_CONCURRENCY = 2;
const MIN_AUTO_DETECTION_CONFIDENCE = 50;
const REQUIRED_SOURCE_LANGUAGES = ['de', 'en', 'es', 'it'];
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const COLLECTION_LANGUAGE_HINTS = {
  'anne-marie-und-caspar-reinhart-collection-at-museum-rietberg-zurich': {
    default: 'de',
    fields: {
      tipo_objeto: 'es',
      material_tecnica: 'es',
    },
  },
  'cleveland-museum-of-art': {
    default: 'en',
  },
  'mayan-art-in-the-cleveland-museum-of-art': {
    default: 'en',
    fields: { tipo_objeto: 'es' },
  },
  'pre-columbian-art-in-the-birmingham-museum-of-art': {
    default: 'en',
  },
  'museo-chileno-de-arte-precolombino': {
    default: 'es',
  },
  'pre-columbian-metalwork-in-the-cleveland-museum-of-art': {
    default: 'it',
    fields: { material_tecnica: 'en' },
  },
  'pre-columbian-art-in-the-metropolitan-museum-of-art': {
    default: 'en',
  },
};

const SOURCE_FIELDS = [
  'titulo',
  'estilo_cultura',
  'lugar_origen',
  'tipo_objeto',
  'material_tecnica',
  'descripcion',
];
const COLLECTION_FIELDS = ['nombre', 'descripcion'];

const clampStr = (val, maxLen) => (typeof val === 'string' ? val.slice(0, maxLen) : null);

function parseArgs(argv = process.argv) {
  const args = {
    dryRun: false,
    limit: null,
    collection: null,
    target: DEFAULT_TARGET_LANGUAGE,
    help: false,
  };
  for (let index = 2; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--target') {
      args.target = argv[++index];
      if (!SUPPORTED_TARGET_LANGUAGES.includes(args.target)) {
        throw new Error(`--target debe ser uno de: ${SUPPORTED_TARGET_LANGUAGES.join(', ')}`);
      }
    } else if (token === '--limit') {
      const limit = Number(argv[++index]);
      if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new Error('--limit debe ser un entero positivo');
      }
      args.limit = limit;
    } else if (token === '--collection') {
      args.collection = argv[++index];
      if (!args.collection || !/^[a-z0-9-]+$/i.test(args.collection)) {
        throw new Error('--collection requiere un slug válido');
      }
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else {
      throw new Error(`Argumento desconocido: ${token}`);
    }
  }
  return args;
}

function sourceFieldsFor(row, fields = SOURCE_FIELDS) {
  return Object.fromEntries(
    fields
      .map(field => [field, typeof row[field] === 'string' ? row[field].trim() : ''])
      .filter(([, value]) => value.length > 0)
  );
}

function hashSourceFields(fields) {
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

function createTranslationJob(row, entityType = 'objeto') {
  const fields = sourceFieldsFor(row, entityType === 'coleccion' ? COLLECTION_FIELDS : SOURCE_FIELDS);
  return {
    entityType,
    id: row.id,
    collectionSlug: row.collection_slug,
    title: row.titulo || row.nombre || `${entityType} ${row.id}`,
    fields,
    sourceHash: hashSourceFields(fields),
    previousSourceHash: row.translated_source_hash || null,
    translationEstado: row.translation_estado || null,
    translatedFields: {},
  };
}

function filterPendingJobs(jobs) {
  return jobs.filter(job => (
    job.translationEstado !== 'revisada'
    && job.sourceHash !== job.previousSourceHash
    && Object.keys(job.fields).length > 0
  ));
}

function chunkSegments(segments) {
  const chunks = [];
  let chunk = [];
  let chars = 0;
  for (const segment of segments) {
    if (segment.text.length > MAX_TEXT_LENGTH) {
      throw new Error(`El texto del campo ${segment.field} supera el límite de ${MAX_TEXT_LENGTH} caracteres`);
    }
    if (chunk.length && (
      chunk.length >= MAX_TEXTS_PER_BATCH
      || chars + segment.text.length > MAX_CHARS_PER_BATCH
    )) {
      chunks.push(chunk);
      chunk = [];
      chars = 0;
    }
    chunk.push(segment);
    chars += segment.text.length;
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

function normalizeIpForCheck(rawIp) {
  const bare = String(rawIp || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const v4HexMatch = bare.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4HexMatch) {
    const hi = parseInt(v4HexMatch[1], 16);
    const lo = parseInt(v4HexMatch[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }
  return bare.replace(/^::ffff:/, '');
}

function isMetadataOrLinkLocalIp(rawIp) {
  const ip = normalizeIpForCheck(rawIp);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 169 && b === 254;
  }
  if (net.isIPv6(ip)) {
    return /^fe[89ab]/i.test(ip);
  }
  return false;
}

function isTruthyFlag(val) {
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1';
}

function assertAllowedIpAddress(ip, { allowPrivate = isTruthyFlag(process.env.LIBRETRANSLATE_ALLOW_PRIVATE) } = {}) {
  const normalized = normalizeIpForCheck(ip);
  if (isMetadataOrLinkLocalIp(normalized)) {
    throw new Error(`LIBRETRANSLATE_URL bloqueada: dirección link-local o metadatos no permitida (${normalized})`);
  }
  if (isPrivateIpAddress(normalized) && !allowPrivate) {
    throw new Error(
      `LIBRETRANSLATE_URL privada bloqueada por defecto (${normalized}). ` +
      'Usa http://127.0.0.1:5000 o habilita LIBRETRANSLATE_ALLOW_PRIVATE=true explícitamente.'
    );
  }
}

function validateLibreTranslateBaseUrl(baseUrl = process.env.LIBRETRANSLATE_URL || DEFAULT_LIBRETRANSLATE_URL) {
  let parsed;
  try {
    parsed = new URL(String(baseUrl || '').trim());
  } catch {
    throw new Error(`LIBRETRANSLATE_URL inválida: ${baseUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`LIBRETRANSLATE_URL debe usar esquema http: o https: (recibido ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('LIBRETRANSLATE_URL no debe incluir credenciales embebidas en la URL');
  }
  const bareHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopback = LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) || LOOPBACK_HOSTS.has(bareHost);
  if (!isLoopback) {
    if (!isTruthyFlag(process.env.LIBRETRANSLATE_ALLOW_REMOTE)) {
      throw new Error(
        `LIBRETRANSLATE_URL remota bloqueada por defecto (${parsed.hostname}). ` +
        'Usa http://127.0.0.1:5000 o habilita LIBRETRANSLATE_ALLOW_REMOTE=true explícitamente.'
      );
    }
    const normalizedLiteral = normalizeIpForCheck(bareHost);
    if (net.isIP(normalizedLiteral) || net.isIP(bareHost)) {
      assertAllowedIpAddress(bareHost);
    }
  }
  const raw = parsed.toString();
  return raw.endsWith('/') ? raw : `${raw}/`;
}

async function assertSafeLibreTranslateHost(baseUrl, dnsLookup = dns.lookup) {
  const safeBase = validateLibreTranslateBaseUrl(baseUrl);
  const parsed = new URL(safeBase);
  const bareHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) || LOOPBACK_HOSTS.has(bareHost)) {
    return safeBase;
  }
  if (net.isIP(normalizeIpForCheck(bareHost)) || net.isIP(bareHost)) {
    assertAllowedIpAddress(bareHost);
    return safeBase;
  }
  let records;
  try {
    records = await dnsLookup(bareHost, { all: true });
  } catch (err) {
    throw new Error(`No se pudo resolver LIBRETRANSLATE_URL (${bareHost}): ${err.message}`);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`Sin registros DNS válidos para LIBRETRANSLATE_URL (${bareHost})`);
  }
  for (const record of records) {
    assertAllowedIpAddress(record.address);
  }
  return safeBase;
}

function getLibreTranslateUrl(path, baseUrl) {
  const normalizedBaseUrl = validateLibreTranslateBaseUrl(baseUrl);
  return new URL(path, normalizedBaseUrl);
}

function sourceLanguageHint(collectionSlug, field, entityType) {
  const collectionHints = COLLECTION_LANGUAGE_HINTS[collectionSlug];
  if (!collectionHints) return undefined;
  return entityType === 'coleccion'
    ? collectionHints.default
    : collectionHints.fields?.[field] || collectionHints.default;
}

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function readTextWithCap(response, controller) {
  if (response.status >= 300 && response.status < 400) {
    throw new Error(`LibreTranslate devolvió una redirección no permitida (HTTP ${response.status})`);
  }
  const result = await readResponseWithLimit(response, controller, MAX_TRANSLATE_RESPONSE_BYTES);
  if (!result.ok) {
    throw new Error(`La respuesta de LibreTranslate supera el límite de ${MAX_TRANSLATE_RESPONSE_BYTES} bytes`);
  }
  return result.buffer.toString('utf8');
}

async function checkLibreTranslate(baseUrl, targetLanguage = DEFAULT_TARGET_LANGUAGE, fetchImpl = fetch, dnsLookup = dns.lookup) {
  await assertSafeLibreTranslateHost(baseUrl, dnsLookup);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  let responseText;
  try {
    response = await fetchImpl(getLibreTranslateUrl('languages', baseUrl), {
      signal: controller.signal,
      redirect: 'manual',
    });
    if (response.status >= 300 && response.status < 400) {
      throw new Error(`LibreTranslate devolvió una redirección no permitida (HTTP ${response.status})`);
    }
    if (!response.ok) {
      throw new Error(`LibreTranslate rechazó la comprobación de idiomas: HTTP ${response.status}`);
    }
    responseText = await readTextWithCap(response, controller);
  } catch (error) {
    if (/redirección|supera el límite|rechazó la comprobación/.test(error.message)) {
      throw error;
    }
    throw new Error(
      `No se pudo conectar con LibreTranslate en ${baseUrl}. Inicia el servicio local y vuelve a intentar: ${error.message}`
    );
  } finally {
    clearTimeout(timer);
  }
  let languages;
  try {
    languages = JSON.parse(responseText);
  } catch {
    throw new Error('LibreTranslate devolvió una lista de idiomas JSON inválida');
  }
  if (!Array.isArray(languages)) {
    throw new Error('LibreTranslate devolvió una lista de idiomas inválida');
  }
  const availableLanguages = new Map(languages.map(language => [language?.code, language]));
  const missingLanguages = REQUIRED_SOURCE_LANGUAGES.filter(language => (
    language !== targetLanguage
    && !availableLanguages.get(language)?.targets?.includes(targetLanguage)
  ));
  if (missingLanguages.length) {
    throw new Error(
      `LibreTranslate no tiene modelos hacia ${targetLanguage} para: ${missingLanguages.join(', ')}`
    );
  }
}

async function requestTranslation(text, source, { baseUrl, apiKey, targetLanguage, fetchImpl = fetch }) {
  const url = getLibreTranslateUrl('translate', baseUrl);

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const body = { q: text, source, target: targetLanguage, format: 'text' };
      if (apiKey) body.api_key = apiKey;
      const response = await fetchImpl(url, {
        method: 'POST',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const responseText = await readTextWithCap(response, controller);
      if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES) {
        await sleep(250 * (attempt + 1));
        continue;
      }

      let payload;
      try {
        payload = JSON.parse(responseText);
      } catch {
        throw new Error(`LibreTranslate devolvió una respuesta JSON inválida (HTTP ${response.status})`);
      }
      if (!response.ok) {
        const message = typeof payload?.error === 'string'
          ? payload.error
          : payload?.error?.message || `HTTP ${response.status}`;
        throw new Error(`LibreTranslate rechazó la solicitud: ${message}`);
      }
      return payload;
    } catch (error) {
      if (attempt < MAX_RETRIES && (error.name === 'AbortError' || error instanceof TypeError)) {
        await sleep(250 * (attempt + 1));
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('LibreTranslate agotó los reintentos');
}

async function translateOne(text, settings) {
  const { sourceHint, targetLanguage } = settings;
  const payload = await requestTranslation(text, 'auto', settings);
  const detectedLanguage = payload?.detectedLanguage;
  const confidence = Number(detectedLanguage?.confidence);
  if (
    detectedLanguage?.language === targetLanguage
    && Number.isFinite(confidence)
    && confidence >= MIN_AUTO_DETECTION_CONFIDENCE
  ) {
    return text;
  }
  if (sourceHint && Number.isFinite(confidence) && confidence < MIN_AUTO_DETECTION_CONFIDENCE) {
    if (sourceHint === targetLanguage) return text;
    const hintedPayload = await requestTranslation(text, sourceHint, settings);
    if (typeof hintedPayload?.translatedText !== 'string') {
      throw new Error('LibreTranslate devolvió un texto de traducción inválido');
    }
    return hintedPayload.translatedText;
  }
  if (typeof payload?.translatedText !== 'string') {
    throw new Error('LibreTranslate devolvió un texto de traducción inválido');
  }
  return payload.translatedText;
}

async function translateTexts(texts, options = {}, sourceHints = []) {
  const baseUrl = await assertSafeLibreTranslateHost(
    options.baseUrl || process.env.LIBRETRANSLATE_URL || DEFAULT_LIBRETRANSLATE_URL,
    options.dnsLookup || dns.lookup
  );
  const settings = {
    baseUrl,
    apiKey: options.apiKey || process.env.LIBRETRANSLATE_API_KEY,
    targetLanguage: options.targetLanguage || DEFAULT_TARGET_LANGUAGE,
    fetchImpl: options.fetchImpl || fetch,
  };
  const translations = new Array(texts.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(TRANSLATION_CONCURRENCY, texts.length) },
    async () => {
      while (nextIndex < texts.length) {
        const index = nextIndex;
        nextIndex += 1;
        translations[index] = await translateOne(texts[index], {
          ...settings,
          sourceHint: sourceHints[index],
        });
      }
    }
  );
  await Promise.all(workers);
  return translations;
}

async function loadRows(collection, targetLanguage, dbClient = defaultDb) {
  const values = [targetLanguage];
  let condition = '';
  if (collection) {
    values.push(collection);
    condition = 'WHERE c.slug = $2';
  }
  const { rows } = await dbClient.query(
    `SELECT o.id,
            COALESCE(NULLIF(o.titulo_es, ''), o.titulo) AS titulo,
            o.estilo_cultura,
            o.lugar_origen,
            o.tipo_objeto,
            o.material_tecnica,
            COALESCE(NULLIF(o.descripcion, ''), o.otras_denominaciones) AS descripcion,
            c.slug AS collection_slug,
            t.source_hash AS translated_source_hash,
            t.estado AS translation_estado
       FROM objetos o
       LEFT JOIN colecciones c ON c.id = o.coleccion_id
       LEFT JOIN objeto_traducciones t
         ON t.objeto_id = o.id AND t.idioma = $1
       ${condition}
       ORDER BY o.id ASC`,
    values
  );
  return rows;
}

async function loadCollectionRows(collection, targetLanguage, dbClient = defaultDb) {
  const values = [targetLanguage];
  let condition = '';
  if (collection) {
    values.push(collection);
    condition = 'WHERE c.slug = $2';
  }
  const { rows } = await dbClient.query(
    `SELECT c.id,
            c.slug AS collection_slug,
            c.nombre,
            c.dataset_description AS descripcion,
            t.source_hash AS translated_source_hash,
            t.estado AS translation_estado
       FROM colecciones c
       LEFT JOIN coleccion_traducciones t
         ON t.coleccion_id = c.id AND t.idioma = $1
       ${condition}
       ORDER BY c.id ASC`,
    values
  );
  return rows;
}

async function translateJobBatch(jobs, options) {
  const byId = new Map(jobs.map(job => [`${job.entityType}:${job.id}`, job]));
  const segments = jobs.flatMap(job => Object.entries(job.fields)
    .map(([field, text]) => ({
      entityType: job.entityType,
      id: job.id,
      collectionSlug: job.collectionSlug,
      field,
      text,
    })));

  for (const segmentBatch of chunkSegments(segments)) {
    const translations = await translateTexts(
      segmentBatch.map(segment => segment.text),
      options,
      segmentBatch.map(segment => sourceLanguageHint(
        segment.collectionSlug,
        segment.field,
        segment.entityType
      ))
    );
    segmentBatch.forEach((segment, index) => {
      byId.get(`${segment.entityType}:${segment.id}`).translatedFields[segment.field] = translations[index];
    });
  }
}

async function saveJobs(jobs, targetLanguage, dbClient = defaultDb) {
  if (!jobs.length) return;
  const client = await dbClient.connect();
  let inTransaction = false;
  try {
    await client.query('BEGIN');
    inTransaction = true;
    for (const job of jobs) {
      if (job.translationEstado === 'revisada') continue;
      if (job.entityType === 'coleccion') {
        await client.query(
          `INSERT INTO coleccion_traducciones
             (coleccion_id, idioma, nombre, descripcion, source_hash, proveedor, estado, actualizado_en)
           VALUES ($1, $2, $3, $4, $5, $6, 'automatica', now())
           ON CONFLICT (coleccion_id, idioma) DO UPDATE SET
             nombre         = COALESCE(NULLIF(EXCLUDED.nombre, ''), coleccion_traducciones.nombre),
             descripcion    = COALESCE(NULLIF(EXCLUDED.descripcion, ''), coleccion_traducciones.descripcion),
             source_hash    = EXCLUDED.source_hash,
             proveedor      = EXCLUDED.proveedor,
             estado         = 'automatica',
             actualizado_en = now()
           WHERE coleccion_traducciones.estado IS DISTINCT FROM 'revisada'`,
          [
            job.id,
            targetLanguage,
            job.translatedFields.nombre || job.title,
            job.translatedFields.descripcion ?? null,
            job.sourceHash,
            PROVIDER,
          ]
        );
      } else {
        const tf = job.translatedFields || {};
        await client.query(
          `INSERT INTO objeto_traducciones
             (objeto_id, idioma, titulo, estilo_cultura, lugar_origen, tipo_objeto,
              material_tecnica, descripcion, source_hash, proveedor, estado, actualizado_en)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'automatica', now())
           ON CONFLICT (objeto_id, idioma) DO UPDATE SET
             titulo           = COALESCE(NULLIF(EXCLUDED.titulo, ''), objeto_traducciones.titulo),
             estilo_cultura   = COALESCE(NULLIF(EXCLUDED.estilo_cultura, ''), objeto_traducciones.estilo_cultura),
             lugar_origen     = COALESCE(NULLIF(EXCLUDED.lugar_origen, ''), objeto_traducciones.lugar_origen),
             tipo_objeto      = COALESCE(NULLIF(EXCLUDED.tipo_objeto, ''), objeto_traducciones.tipo_objeto),
             material_tecnica = COALESCE(NULLIF(EXCLUDED.material_tecnica, ''), objeto_traducciones.material_tecnica),
             descripcion      = COALESCE(NULLIF(EXCLUDED.descripcion, ''), objeto_traducciones.descripcion),
             source_hash      = EXCLUDED.source_hash,
             proveedor        = EXCLUDED.proveedor,
             estado           = 'automatica',
             actualizado_en   = now()
           WHERE objeto_traducciones.estado IS DISTINCT FROM 'revisada'`,
          [
            job.id,
            targetLanguage,
            clampStr(tf.titulo, 512),
            clampStr(tf.estilo_cultura, 255),
            clampStr(tf.lugar_origen, 255),
            clampStr(tf.tipo_objeto, 255),
            tf.material_tecnica ?? null,
            tf.descripcion ?? null,
            job.sourceHash,
            PROVIDER,
          ]
        );
      }
    }
    await client.query('COMMIT');
    inTransaction = false;
  } catch (error) {
    if (inTransaction) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    throw error;
  } finally {
    client.release();
  }
}

async function run(argv = process.argv, deps = {}) {
  const dbClient = deps.dbClient || defaultDb;
  const fetchImpl = deps.fetchImpl || fetch;
  const args = parseArgs(argv);
  if (args.help) {
    console.log(
      'Uso: bun run scripts/translate-objects.js [--target en|es] [--dry-run] [--limit N] [--collection SLUG]'
    );
    return { help: true, translated: 0, skipped: 0, total: 0 };
  }

  if (typeof dbClient.isDbConfigured === 'function' && !dbClient.isDbConfigured()) {
    throw new Error('Base de datos no configurada (define DB_HOST/DB_USER/DB_NAME antes de ejecutar)');
  }

  const [rows, collectionRows] = await Promise.all([
    loadRows(args.collection, args.target, dbClient),
    loadCollectionRows(args.collection, args.target, dbClient),
  ]);
  const objectJobs = filterPendingJobs(rows.map(row => createTranslationJob(row, 'objeto')));
  const collectionJobs = filterPendingJobs(collectionRows.map(row => createTranslationJob(row, 'coleccion')));
  const allJobs = [...objectJobs, ...collectionJobs];
  const jobs = allJobs.slice(0, args.limit || allJobs.length);
  const unchangedOrReviewed = rows.length + collectionRows.length - allJobs.length;

  console.log(`Obras consultadas: ${rows.length}; colecciones consultadas: ${collectionRows.length}`);
  console.log(`Traducciones pendientes hacia ${args.target}: ${jobs.length}`);
  console.log(`Omitidas (sin cambios o revisadas): ${unchangedOrReviewed}`);

  if (args.dryRun || jobs.length === 0) {
    if (args.dryRun) console.log('Dry-run: no se llamó a LibreTranslate ni se modificó la base.');
    return { translated: 0, skipped: unchangedOrReviewed, pending: jobs.length, total: rows.length + collectionRows.length };
  }

  const baseUrl = await assertSafeLibreTranslateHost(
    deps.baseUrl || process.env.LIBRETRANSLATE_URL || DEFAULT_LIBRETRANSLATE_URL,
    deps.dnsLookup || dns.lookup
  );
  await checkLibreTranslate(baseUrl, args.target, fetchImpl, deps.dnsLookup || dns.lookup);
  const options = {
    baseUrl,
    apiKey: deps.apiKey || process.env.LIBRETRANSLATE_API_KEY,
    targetLanguage: args.target,
    fetchImpl,
  };

  let translatedCount = 0;
  for (let index = 0; index < jobs.length; index += OBJECT_BATCH_SIZE) {
    const batch = jobs.slice(index, index + OBJECT_BATCH_SIZE);
    await translateJobBatch(batch, options);
    await saveJobs(batch, args.target, dbClient);
    translatedCount += batch.length;
    console.log(`Traducidas y guardadas: ${translatedCount}/${jobs.length}`);
  }
  return { translated: translatedCount, skipped: unchangedOrReviewed, total: rows.length + collectionRows.length };
}

if (require.main === module) {
  run()
    .catch(error => {
      console.error(`\nError de traducción: ${error.message}`);
      process.exitCode = 1;
    })
    .finally(() => defaultDb.endPool());
}

module.exports = {
  COLLECTION_FIELDS,
  MAX_TRANSLATE_RESPONSE_BYTES,
  PROVIDER,
  SOURCE_FIELDS,
  assertSafeLibreTranslateHost,
  checkLibreTranslate,
  chunkSegments,
  createTranslationJob,
  filterPendingJobs,
  getLibreTranslateUrl,
  hashSourceFields,
  isMetadataOrLinkLocalIp,
  loadCollectionRows,
  loadRows,
  parseArgs,
  run,
  saveJobs,
  sourceFieldsFor,
  translateTexts,
  validateLibreTranslateBaseUrl,
};
