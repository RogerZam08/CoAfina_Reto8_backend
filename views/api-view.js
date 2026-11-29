'use strict';

const { mapRowToArtwork } = require('../lib/artwork-mapper');
const crypto = require('crypto');
const db = require('../config/db');
const {
  addMemoryContribution,
  getContributionsForArtwork,
} = require('../lib/snapshot-store');
const { buildCollectionsReadiness } = require('../lib/readiness');
const { buildThemesPayload } = require('../lib/themes');
const { askCuratorialGuide } = require('../lib/ai-guide');
const { buildOpenApiSpec, renderSwaggerHtml } = require('../lib/openapi');
const { localizeArtwork, toPublicArtwork } = require('../lib/translator');
const {
  ALLOWED_IMAGE_HOSTS,
  IMAGE_CACHE,
  MAX_IMAGE_CACHE_SIZE,
  imageProxy,
  isPrivateIpAddress,
  validateProxyUrl,
} = require('../lib/image-proxy');
const {
  ARTWORK_SELECT,
  CAST_YEAR_NATIVO,
  buildCollectionsSummary,
  filterAndSortArtworks,
  invalidateCatalogCache,
  loadCatalogData,
  mapArtworkToLegacyObject,
} = require('../lib/catalog-loader');
const { escapeCsvCell, toCsv, toGeoJson } = require('../lib/exporters');

function safeTimingEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getSafeBaseUrl(req) {
  const envUrl = process.env.PUBLIC_BASE_URL;
  if (envUrl && /^https?:\/\//i.test(envUrl.trim())) {
    return envUrl.trim().replace(/\/$/, '');
  }
  const rawHost = String(req.get('host') || '').trim();
  const safeHost = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost:3001';
  const proto = req.protocol === 'https' ? 'https' : 'http';
  return `${proto}://${safeHost}`;
}

async function persistContribution({
  dbClient = db,
  dbConnected,
  artworkId,
  exists,
  autorNombre,
  comunidadORol,
  tipo,
  idioma,
  contenido,
  refRaw,
}) {
  if (dbConnected) {
    try {
      const dbObjId = exists?.db_id != null && Number.isFinite(Number(exists.db_id))
        ? Number(exists.db_id)
        : null;
      const { rows } = dbObjId !== null
        ? await dbClient.query(
            `INSERT INTO aportes_comunitarios (
               objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
             )
             VALUES ($2, $1, $3, $4, $5, $6, $7, $8)
             RETURNING id, objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol,
                       tipo, idioma, contenido, referencia_url, created_at`,
            [artworkId, dbObjId, autorNombre, comunidadORol, tipo, idioma, contenido, refRaw]
          )
        : await dbClient.query(
            `INSERT INTO aportes_comunitarios (
               objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
             )
             VALUES (
               (SELECT id FROM objetos WHERE numero_inventario = $2 LIMIT 1),
               $1, $3, $4, $5, $6, $7, $8
             )
             RETURNING id, objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol,
                       tipo, idioma, contenido, referencia_url, created_at`,
            [artworkId, exists?.inventory_number ?? null, autorNombre, comunidadORol, tipo, idioma, contenido, refRaw]
          );
      return rows[0];
    } catch (err) {
      console.warn('[contributions] Error insert DB, guardando en memoria:', err.message);
    }
  }

  return addMemoryContribution(artworkId, {
    autor_nombre: autorNombre,
    comunidad_o_rol: comunidadORol,
    tipo,
    idioma,
    contenido,
    referencia_url: refRaw,
  });
}

// ─── Endpoints principales ────────────────────────────────────────────────────

exports.inicio = async (req, res) => {
  const { mode, dbConnected } = await loadCatalogData();
  res.json({
    mensaje: 'API Amatohtli funcionando',
    mode,
    dbConnected,
    docs: '/api/docs',
  });
};

exports.health = async (req, res) => {
  const { mode, dbConnected, artworks } = await loadCatalogData();
  const active = artworks.filter((a) => a.is_precolumbian !== false);
  const byMuseum = new Map();
  for (const art of active) {
    const id = art.museum?.id || 'rietberg';
    const existing = byMuseum.get(id);
    if (existing) {
      existing.count += 1;
    } else {
      byMuseum.set(id, {
        slug: id,
        name: art.museum?.name || id,
        count: 1,
        ingestion_channel: art.ingestion_channel,
      });
    }
  }

  res.json({
    status: 'ok',
    mode,
    dbConnected,
    totalArtworks: active.length,
    collections: [...byMuseum.values()],
    timestamp: new Date().toISOString(),
  });
};

exports.colecciones = async (req, res) => {
  const lang = String(req.query.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const { artworks, collections, translations } = await loadCatalogData();
  const list = buildCollectionsSummary(collections, artworks, lang, translations?.collectionTranslations);
  return res.json({
    total: list.length,
    colecciones: list,
  });
};

exports.filters = async (req, res) => {
  const lang = String(req.query.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const { artworks, collections, translations } = await loadCatalogData();

  const scoped = filterAndSortArtworks(
    artworks,
    { coleccion_id: req.query.coleccion_id, museum: req.query.museum },
    collections
  ).map((a) => localizeArtwork(a, lang, translations?.objectTranslations));

  const regiones = new Set();
  const culturas = new Set();
  const materiales = new Set();
  const tipos = new Set();
  const channels = new Set();
  let yearMin = null;
  let yearMax = null;
  let totalSinFecha = 0;

  for (const a of scoped) {
    if (a.region) regiones.add(a.region);
    if (a.culture && a.culture !== 'Cultura sin atribución') culturas.add(a.culture);
    if (a.material && a.material !== 'Material no especificado' && a.material !== 'Material not specified') {
      materiales.add(a.material);
    }
    if (a.object_type) tipos.add(a.object_type);
    if (a.ingestion_channel) channels.add(a.ingestion_channel);
    if (a.date_start === null || a.date_end === null) {
      totalSinFecha += 1;
    } else {
      if (yearMin === null || a.date_start < yearMin) yearMin = a.date_start;
      if (yearMax === null || a.date_end > yearMax) yearMax = a.date_end;
    }
  }

  const locale = lang === 'en' ? 'en' : 'es';
  const sortSet = (s) => [...s].sort((a, b) => a.localeCompare(b, locale));

  return res.json({
    colecciones: buildCollectionsSummary(collections, artworks, lang, translations?.collectionTranslations),
    regiones: sortSet(regiones),
    culturas: sortSet(culturas),
    materiales: sortSet(materiales),
    tipos: sortSet(tipos),
    channels: [...channels].sort(),
    year_min: yearMin,
    year_max: yearMax,
    total_sin_fecha: totalSinFecha,
  });
};

function artworkCard({ id, museum, title_es, culture, region, date_label, image_thumb_400, dominant_tone, license }) {
  return { id, museum, title_es, culture, region, date_label, image_thumb_400, dominant_tone, license };
}

let fullCatalogCache;

exports.artworks = async (req, res) => {
  const lang = String(req.query.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = parseInt(req.query.limit, 10) > 0 ? Math.min(200, parseInt(req.query.limit, 10)) : 24;
  const paginated = req.query.paginated === 'true' || 'page' in req.query || 'limit' in req.query;
  const project = req.query.view === 'card' ? artworkCard : (a) => a;
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=3600, stale-while-revalidate=86400');
  const unfiltered = Object.keys(req.query).length === 0 && db.isDbConfigured();
  if (unfiltered && fullCatalogCache?.expires > Date.now()) {
    res.setHeader('X-Total-Count', String(fullCatalogCache.total));
    res.setHeader('X-Data-Source', 'postgres');
    return res.type('json').send(fullCatalogCache.body);
  }

  // Filtered or translated queries retain the complete legacy search semantics.
  if (paginated && lang === 'es' && db.isDbConfigured() &&
      Object.keys(req.query).every(key => ['page', 'limit', 'paginated', 'view', 'lang'].includes(key))) {
    try {
      const eligible = `WHERE o.is_precolumbian AND o.numero_inventario IS DISTINCT FROM '2025.336'
        AND concat_ws(' ',o.lugar_origen,o.estilo_cultura) !~* '\\m(kuba|congo)\\M'
        AND COALESCE(NULLIF(o.imagen_url,''), NULLIF(o.thumb_url,''), NULLIF(o.imagen_local,'')) IS NOT NULL
        AND COALESCE(NULLIF(o.thumb_url,''), NULLIF(o.imagen_url,''), NULLIF(o.thumbnail_local,'')) IS NOT NULL`;
      const count = await db.query(`SELECT count(*)::int AS total FROM objetos o ${eligible}`);
      const total = count.rows[0].total;
      if (total) {
        const totalPages = Math.ceil(total / limit);
        const safePage = Math.min(page, totalPages);
        const { rows } = await db.query(`${ARTWORK_SELECT} ${eligible}
          ORDER BY CASE WHEN c.slug IS NOT NULL AND c.slug NOT LIKE '%rietberg%' THEN 0 ELSE 1 END, o.id
          LIMIT $1 OFFSET $2`, [limit, (safePage - 1) * limit]);
        res.setHeader('X-Total-Count', String(total));
        res.setHeader('X-Data-Source', 'postgres');
        return res.json({ items: rows.map(mapRowToArtwork).filter(Boolean).map(toPublicArtwork).map(project),
          total, page: safePage, limit, totalPages, source: 'postgres' });
      }
    } catch (err) {

      console.warn('[catalog] Página SQL no disponible:', err.message);
    }
  }
  const { mode, artworks, collections, translations } = await loadCatalogData();
  const filtered = filterAndSortArtworks(artworks, req.query, collections)
    .map((a) => localizeArtwork(a, lang, translations?.objectTranslations));

  res.setHeader('X-Total-Count', String(filtered.length));
  res.setHeader('X-Data-Source', mode);

  if (paginated) {
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;
    return res.json({
      items: filtered.slice(offset, offset + limit).map(project),
      total,
      page: safePage,
      limit,
      totalPages,
      source: mode,
    });
  }

  if (unfiltered && mode === 'postgres') {
    fullCatalogCache = { body: JSON.stringify(filtered), total: filtered.length, expires: Date.now() + 60000 };
    return res.type('json').send(fullCatalogCache.body);
  }
  return res.json(filtered.map(project));
};

exports.artworkById = async (req, res) => {
  const id = String(req.params.id || '').trim();
  const lang = String(req.query.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const { artworks, translations } = await loadCatalogData();
  const found = artworks.find((a) => a.id === id) || artworks.find((a) => a.inventory_number === id);
  if (!found) {
    return res.status(404).json({ error: 'Not Found', message: `Obra no encontrada: ${id}` });
  }
  return res.json(localizeArtwork(found, lang, translations?.objectTranslations));
};

exports.collectionsReadiness = async (req, res) => {
  const { artworks, collections } = await loadCatalogData();
  const precolumbian = artworks.filter((a) => a.is_precolumbian !== false);
  return res.json(buildCollectionsReadiness(precolumbian, collections));
};

exports.themes = async (req, res) => {
  const lang = String(req.query.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const { artworks, collections } = await loadCatalogData();
  return res.json(buildThemesPayload({ artworks, collections, lang }));
};

exports.exportDataset = async (req, res) => {
  const format = String(req.params.format || '').toLowerCase();
  if (!['json', 'csv', 'geojson'].includes(format)) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Formato no soportado. Usa json, csv o geojson.',
    });
  }

  const lang = String(req.query.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const { mode, artworks, collections, translations } = await loadCatalogData();
  const filtered = filterAndSortArtworks(artworks, req.query, collections)
    .map((a) => localizeArtwork(a, lang, translations?.objectTranslations));
  res.setHeader('X-Total-Count', String(filtered.length));
  res.setHeader('X-Data-Source', mode);

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="amatohtli-artworks.csv"');
    return res.send(toCsv(filtered));
  }

  if (format === 'geojson') {
    res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="amatohtli-artworks.geojson"');
    return res.json(toGeoJson(filtered));
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="amatohtli-artworks.json"');
  return res.json({
    generated_at: new Date().toISOString(),
    source: mode,
    license: 'CC0 1.0 / CC BY 3.0 (ver campo license por obra)',
    total: filtered.length,
    items: filtered,
  });
};

const VALID_CONTRIBUTION_TYPES = new Set([
  'contexto_cultural',
  'nombre_originario',
  'correccion_ficha',
  'memoria_oral',
]);

exports.listContributions = async (req, res) => {
  const artworkId = String(req.params.id || '').trim();
  const tipo = typeof req.query.tipo === 'string' ? req.query.tipo.trim().toLowerCase() : '';
  const idioma = typeof req.query.idioma === 'string' ? req.query.idioma.trim().toLowerCase() : '';
  const { dbConnected, artworks } = await loadCatalogData();
  const exists = artworks.find((a) => a.id === artworkId);
  if (!exists) {
    return res.status(404).json({ error: 'Not Found', message: `Obra no encontrada: ${artworkId}` });
  }

  if (dbConnected) {
    try {
      const whereClauses = ['artwork_external_id = $1'];
      const params = [artworkId];
      if (tipo) {
        params.push(tipo);
        whereClauses.push(`LOWER(tipo) = $${params.length}`);
      }
      if (idioma) {
        params.push(idioma);
        whereClauses.push(`LOWER(idioma) = $${params.length}`);
      }
      const { rows } = await db.query(
        `SELECT id, objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol,
                tipo, idioma, contenido, referencia_url, created_at
         FROM aportes_comunitarios
         WHERE ${whereClauses.join(' AND ')}
         ORDER BY created_at DESC`,
        params
      );
      return res.json({ artworkId, total: rows.length, items: rows });
    } catch (err) {
      console.warn('[contributions] Error DB, usando fallback en memoria:', err.message);
    }
  }

  const items = getContributionsForArtwork(artworkId, { tipo, idioma });
  return res.json({ artworkId, total: items.length, items });
};

exports.createContribution = async (req, res) => {
  const artworkId = String(req.params.id || '').trim();
  const { dbConnected, artworks } = await loadCatalogData();
  const exists = artworks.find((a) => a.id === artworkId);
  if (!exists) {
    return res.status(404).json({ error: 'Not Found', message: `Obra no encontrada: ${artworkId}` });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const autorNombre = String(body.autor_nombre || '').trim();
  const tipo = String(body.tipo || '').trim();
  const contenido = String(body.contenido || '').trim();
  const comunidadORol = body.comunidad_o_rol ? String(body.comunidad_o_rol).trim().slice(0, 150) : null;
  const idioma = body.idioma ? String(body.idioma).trim().slice(0, 32) : 'es';
  const refRaw = body.referencia_url ? String(body.referencia_url).trim() : null;

  const errors = [];
  if (autorNombre.length < 2 || autorNombre.length > 120) {
    errors.push('autor_nombre es obligatorio (2 a 120 caracteres)');
  }
  if (!VALID_CONTRIBUTION_TYPES.has(tipo)) {
    errors.push('tipo debe ser contexto_cultural, nombre_originario, correccion_ficha o memoria_oral');
  }
  if (contenido.length < 5 || contenido.length > 2000) {
    errors.push('contenido es obligatorio (5 a 2000 caracteres)');
  }
  if (refRaw) {
    if (refRaw.length > 500) {
      errors.push('referencia_url supera el máximo permitido (500 caracteres)');
    } else {
      try {
        const u = new URL(refRaw);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          errors.push('referencia_url debe usar http o https');
        }
      } catch {
        errors.push('referencia_url no es una URL válida');
      }
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ error: 'Validation Error', message: errors.join('; '), errors });
  }

  const item = await persistContribution({
    dbConnected,
    artworkId,
    exists,
    autorNombre,
    comunidadORol,
    tipo,
    idioma,
    contenido,
    refRaw,
  });
  return res.status(201).json({ item });
};

exports.aiGuide = async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const question = String(body.question || '').trim();
  if (question.length < 2 || question.length > 500) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'El campo question es obligatorio (2 a 500 caracteres).',
    });
  }

  const lang = String(body.lang || req.query.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const { artworks, translations } = await loadCatalogData();
  const precolumbian = artworks
    .filter((a) => a.is_precolumbian !== false)
    .map((a) => localizeArtwork(a, lang, translations?.objectTranslations));
  const result = await askCuratorialGuide(
    {
      question,
      artworkId: body.artworkId,
      museum: body.museum,
      region: body.region,
      lang,
    },
    precolumbian
  );
  return res.json(result);
};

exports.openapiJson = (req, res) => {
  res.json(buildOpenApiSpec(getSafeBaseUrl(req)));
};

exports.docsHtml = (req, res) => {
  res.type('text/html; charset=utf-8').send(renderSwaggerHtml(buildOpenApiSpec(getSafeBaseUrl(req))));
};

// ─── Endpoints heredados endurecidos y con fallback ──────────────────────────

exports.obtenerTodos = async (req, res) => {
  const lang = String(req.query.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const { artworks, collections, translations } = await loadCatalogData();
  const filtered = filterAndSortArtworks(artworks, req.query, collections)
    .map((a) => localizeArtwork(a, lang, translations?.objectTranslations));
  const archivos = filtered.map(mapArtworkToLegacyObject);
  res.json({
    categoria: 'Anne-Marie und Caspar Reinhart Collection at Museum Rietberg, Zürich',
    total: archivos.length,
    archivos,
  });
};

exports.obtenerPorAnio = async (req, res) => {
  const year = Number(req.params.year);
  const maxYear = new Date().getFullYear();
  if (!Number.isInteger(year) || year < -5000 || year > maxYear) {
    return res.status(400).json({ message: `Año inválido (debe ser entero entre -5000 y ${maxYear})` });
  }
  const sigloFin = year + 99;
  const { artworks } = await loadCatalogData();
  const filtrados = artworks.filter((a) => {
    if (a.is_precolumbian === false) return false;
    if (a.date_start === null || a.date_end === null) return false;
    const mid = Math.round((a.date_start + a.date_end) / 2);
    return (mid >= year && mid <= sigloFin) || (a.date_start <= sigloFin && a.date_end >= year);
  });
  const archivos = filtrados.map(mapArtworkToLegacyObject);
  return res.json({ year, total: archivos.length, archivos });
};

exports.obtenerDesconocidos = async (req, res) => {
  const { artworks } = await loadCatalogData();
  const archivos = artworks
    .filter((a) => a.is_precolumbian !== false && a.date_start === null)
    .map(mapArtworkToLegacyObject);
  res.json({ total: archivos.length, archivos });
};

exports.buscar = async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 120);
  if (!q) return res.json({ total: 0, archivos: [] });
  const { artworks, collections } = await loadCatalogData();
  const filtrados = filterAndSortArtworks(artworks, { ...req.query, q }, collections);
  const archivos = filtrados.map(mapArtworkToLegacyObject);
  return res.json({ query: q, total: archivos.length, archivos });
};

exports.wiki = async (req, res) => {
  const title = String(req.params.title || '').trim();
  if (!title) return res.status(400).json({ message: 'Se requiere identificador/inventario' });

  const { artworks } = await loadCatalogData();
  const found = artworks.find((a) => a.inventory_number === title || a.title_es === title || a.id === title);
  if (!found) {
    return res.status(404).json({ message: 'Imagen no encontrada con el inventario provisto' });
  }
  return res.json({
    url: found.image_fallback || found.image_full,
    image: found.image_full,
    localImage: found.image_full,
    thumbnail: found.image_thumb_400,
  });
};

exports.regions = async (req, res) => {
  const { artworks } = await loadCatalogData();
  const set = new Set(
    artworks
      .filter((a) => a.is_precolumbian !== false && a.place_of_origin && a.place_of_origin !== 'Origen sin especificar')
      .map((a) => a.place_of_origin)
  );
  res.json({ regions: [...set].sort((a, b) => a.localeCompare(b, 'es')) });
};

exports.imageProxy = imageProxy;

exports.checkUrls = async (req, res) => {
  const expectedToken = process.env.ADMIN_TOKEN;
  if (!expectedToken) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Endpoint administrativo deshabilitado hasta configurar ADMIN_TOKEN.',
    });
  }
  const provided =
    req.get('x-admin-token') ||
    (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!safeTimingEqual(provided, expectedToken)) {
    return res.status(401).json({ error: 'Unauthorized', message: 'ADMIN_TOKEN inválido o ausente.' });
  }

  const { artworks } = await loadCatalogData();
  const sample = artworks.slice(0, 100);
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < sample.length) {
      const art = sample[idx++];
      const validation = await validateProxyUrl(art.image_full);
      if (!validation.ok) {
        results.push({ id: art.id, url: art.image_full, status: validation.status, ok: false, error: validation.message });
        continue;
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8_000);
      try {
        const resp = await fetch(validation.url, { method: 'HEAD', redirect: 'manual', signal: ctrl.signal });
        results.push({ id: art.id, url: validation.url, status: resp.status, ok: resp.ok });
      } catch (err) {
        results.push({ id: art.id, url: validation.url, status: 'ERROR', ok: false, error: err.message });
      } finally {
        clearTimeout(timer);
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, () => worker()));
  const valid = results.filter((r) => r.ok);
  const invalid = results.filter((r) => !r.ok);
  return res.json({
    generated: new Date().toISOString(),
    total: results.length,
    valid: valid.length,
    invalid: invalid.length,
    invalid_urls: invalid,
  });
};

exports._internals = {
  ALLOWED_IMAGE_HOSTS,
  CAST_YEAR_NATIVO,
  IMAGE_CACHE,
  MAX_IMAGE_CACHE_SIZE,
  escapeCsvCell,
  filterAndSortArtworks,
  getSafeBaseUrl,
  invalidateCatalogCache,
  isPrivateIpAddress,
  loadCatalogData,
  persistContribution,
  safeTimingEqual,
  toCsv,
  toGeoJson,
  validateProxyUrl,
};
