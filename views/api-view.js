'use strict';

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
const { localizeArtwork } = require('../lib/translator');
const {
  ALLOWED_IMAGE_HOSTS,
  IMAGE_CACHE,
  MAX_IMAGE_CACHE_SIZE,
  imageProxy,
  isPrivateIpAddress,
  validateProxyUrl,
} = require('../lib/image-proxy');
const {
  CAST_YEAR_NATIVO,
  asScalarQueryString,
  buildCollectionsSummary,
  filterAndSortArtworks,
  invalidateCatalogCache,
  loadCatalogData,
  mapArtworkToLegacyObject,
} = require('../lib/catalog-loader');
const { escapeCsvCell, toCsv, toGeoJson } = require('../lib/exporters');

function isPlainJsonObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function resolveLang(req, preferred) {
  const raw = preferred !== undefined ? asScalarQueryString(preferred) : asScalarQueryString(req.query?.lang);
  return raw.trim().toLowerCase() === 'en' ? 'en' : 'es';
}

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
  const rawHost = String(req?.get?.('host') || '').trim();
  const proto = req?.protocol === 'https' ? 'https' : 'http';
  const fallbackPort = Number(process.env.PORT) || 3001;
  const allowedHosts = (process.env.ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost)) {
    const lower = rawHost.toLowerCase();
    const hostname = lower.split(':')[0];
    const isExplicitlyAllowed = allowedHosts.includes(lower) || allowedHosts.includes(hostname);
    const isLocalDev = process.env.NODE_ENV !== 'production' && (hostname === 'localhost' || hostname === '127.0.0.1');
    if (isExplicitlyAllowed || isLocalDev) {
      return `${proto}://${rawHost}`;
    }
  }
  return `${proto}://localhost:${fallbackPort}`;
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
      console.error('[contributions] Error insert DB:', err.message);
      const dbErr = new Error('No se pudo persistir el aporte en la base de datos.');
      dbErr.status = 503;
      throw dbErr;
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
  const lang = resolveLang(req);
  const { artworks, collections, translations } = await loadCatalogData();
  const list = buildCollectionsSummary(collections, artworks, lang, translations?.collectionTranslations);
  return res.json({
    total: list.length,
    colecciones: list,
  });
};

exports.filters = async (req, res) => {
  const lang = resolveLang(req);
  const { artworks, collections, translations } = await loadCatalogData();

  const scoped = filterAndSortArtworks(
    artworks,
    {
      coleccion_id: asScalarQueryString(req.query.coleccion_id),
      museum: asScalarQueryString(req.query.museum),
    },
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

exports.artworks = async (req, res) => {
  const lang = resolveLang(req);
  const { mode, artworks, collections, translations } = await loadCatalogData();
  const filtered = filterAndSortArtworks(artworks, req.query, collections)
    .map((a) => localizeArtwork(a, lang, translations?.objectTranslations));

  res.setHeader('X-Total-Count', String(filtered.length));
  res.setHeader('X-Data-Source', mode);

  const explicitPaginated = asScalarQueryString(req.query.paginated).trim().toLowerCase();
  const wantsPagination = explicitPaginated === 'false'
    ? false
    : (explicitPaginated === 'true' || req.query.page !== undefined || req.query.limit !== undefined);

  if (wantsPagination) {
    const pageRaw = parseInt(asScalarQueryString(req.query.page || '1'), 10);
    const limitRaw = parseInt(asScalarQueryString(req.query.limit || '24'), 10);
    const page = Number.isNaN(pageRaw) || pageRaw < 1 ? 1 : pageRaw;
    const limit = Number.isNaN(limitRaw) || limitRaw < 1 ? 24 : Math.min(200, limitRaw);
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;
    return res.json({
      items: filtered.slice(offset, offset + limit),
      total,
      page: safePage,
      limit,
      totalPages,
      source: mode,
    });
  }

  return res.json(filtered);
};

exports.artworkById = async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!id) {
    return res.status(404).json({ error: 'Not Found', message: 'Obra no encontrada' });
  }
  const lang = resolveLang(req);
  const { artworks, translations } = await loadCatalogData();
  const found =
    artworks.find((a) => a.id === id) ||
    artworks.find((a) => Boolean(a.inventory_number) && a.inventory_number === id);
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
  const lang = resolveLang(req);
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

  const lang = resolveLang(req);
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
    license: 'CC0 1.0 / CC BY 3.0 / CC BY-SA 3.0 & 4.0 (ver campo license por obra)',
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
  const tipo = asScalarQueryString(req.query.tipo).trim().toLowerCase().slice(0, 40);
  const idioma = asScalarQueryString(req.query.idioma).trim().toLowerCase().slice(0, 40);
  const { dbConnected, artworks } = await loadCatalogData();
  const exists = artworkId ? artworks.find((a) => a.id === artworkId) : null;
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

const VALID_BCP47_REGEX = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/i;

exports.createContribution = async (req, res) => {
  if (String(process.env.CONTRIBUTIONS_WRITE || 'off').toLowerCase() !== 'on') {
    return res.status(403).json({
      error: 'Contributions Closed',
      message: 'Los aportes están en revisión durante la demostración pública. Gracias por tu interés: vuelve pronto.',
    });
  }
  const modToken = process.env.CONTRIBUTION_MODERATION_TOKEN;
  if (modToken) {
    const authHeader = req.get('authorization') || '';
    const bearerMod = /^Bearer\s+/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
    const providedMod = req.get('x-moderation-token') || bearerMod;
    if (!safeTimingEqual(providedMod, modToken)) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'CONTRIBUTION_MODERATION_TOKEN inválido o ausente.',
      });
    }
  }
  const artworkId = String(req.params.id || '').trim();
  const { dbConnected, artworks } = await loadCatalogData();
  const exists = artworkId ? artworks.find((a) => a.id === artworkId) : null;
  if (!exists) {
    return res.status(404).json({ error: 'Not Found', message: `Obra no encontrada: ${artworkId}` });
  }

  if (!isPlainJsonObject(req.body)) {
    return res.status(400).json({ error: 'Validation Error', message: 'El cuerpo JSON debe ser un objeto válido.' });
  }
  const body = req.body;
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
  if (!VALID_BCP47_REGEX.test(idioma)) {
    errors.push('idioma debe ser un código ISO 639 / BCP-47 válido (ej. es, en, nah, qu, zap, arn)');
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

  try {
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
  } catch (err) {
    if (err.status === 503) {
      return res.status(503).json({
        error: 'Service Unavailable',
        message: 'No se pudo persistir el aporte en PostgreSQL; intenta más tarde.',
      });
    }
    throw err;
  }
};

exports.aiGuide = async (req, res) => {
  if (!isPlainJsonObject(req.body)) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'El cuerpo JSON debe ser un objeto válido.',
    });
  }
  const body = req.body;
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (question.length < 2 || question.length > 500) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'El campo question es obligatorio (2 a 500 caracteres).',
    });
  }

  const lang = resolveLang(req, body.lang !== undefined ? body.lang : req.query.lang);
  const { artworks, translations } = await loadCatalogData();
  const precolumbian = artworks
    .filter((a) => a.is_precolumbian !== false)
    .map((a) => localizeArtwork(a, lang, translations?.objectTranslations));
  const result = await askCuratorialGuide(
    {
      question,
      artworkId: asScalarQueryString(body.artworkId) || undefined,
      museum: asScalarQueryString(body.museum) || undefined,
      region: asScalarQueryString(body.region) || undefined,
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
  const lang = resolveLang(req);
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
  const rawYear = String(req.params.year || '').trim();
  const year = /^-?\d+$/.test(rawYear) ? Number(rawYear) : NaN;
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
  const q = asScalarQueryString(req.query.q).trim().slice(0, 120);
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
  if (process.env.NODE_ENV === 'production' && expectedToken.length < 32) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'ADMIN_TOKEN debe tener al menos 32 caracteres en producción.',
    });
  }
  const authHeader = req.get('authorization') || '';
  const bearer = /^Bearer\s+/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
  const provided = req.get('x-admin-token') || bearer;
  if (!safeTimingEqual(provided, expectedToken)) {
    return res.status(401).json({ error: 'Unauthorized', message: 'ADMIN_TOKEN inválido o ausente.' });
  }

  const { artworks } = await loadCatalogData();
  const activeArtworks = artworks.filter((a) => a.is_precolumbian !== false);
  const offset = Math.max(0, parseInt(asScalarQueryString(req.query.offset), 10) || 0);
  const reqLimit = parseInt(asScalarQueryString(req.query.limit), 10);
  const limit = Number.isFinite(reqLimit) && reqLimit > 0
    ? Math.min(activeArtworks.length, reqLimit)
    : activeArtworks.length;
  const sample = activeArtworks.slice(offset, offset + limit);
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
        const isRedirect = [301, 302, 303, 307, 308].includes(resp.status) && Boolean(resp.headers.get('location'));
        const ok = (resp.status >= 200 && resp.status < 300) || isRedirect;
        results.push({ id: art.id, url: validation.url, status: resp.status, ok, ...(isRedirect ? { redirected: true } : {}) });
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
    total_catalog: activeArtworks.length,
    offset,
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
