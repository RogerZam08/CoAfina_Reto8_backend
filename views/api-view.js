'use strict';

const dns = require('dns').promises;
const net = require('net');
const db = require('../config/db');
const { getCountryFromRegion, getCoordinatesForRegion } = require('../lib/geography');
const { mapRowToArtwork, parseDateRange, resolveMuseum } = require('../lib/artwork-mapper');
const { repairWikimediaUrl } = require('../lib/wikimedia-url');
const {
  addMemoryContribution,
  getContributionsForArtwork,
  loadSnapshot,
} = require('../lib/snapshot-store');
const { buildCollectionsReadiness } = require('../lib/readiness');
const { askCuratorialGuide } = require('../lib/ai-guide');
const { buildOpenApiSpec, renderSwaggerHtml } = require('../lib/openapi');
const { getCollectionShortName, localizeArtwork, localizeCollection } = require('../lib/translator');

// ─── Caché LRU acotada y allowlist anti-SSRF para /api/proxy ──────────────────
const MAX_IMAGE_CACHE_SIZE = 200;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const CACHE_TTL_OK = 24 * 60 * 60 * 1000;
const CACHE_TTL_ERR = 10 * 60 * 1000;
const IMAGE_CACHE = new Map();

const ALLOWED_IMAGE_HOSTS = new Set([
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'thumb.wikimedia.org',
  'res.cloudinary.com',
  'openaccess-cdn.clevelandart.org',
]);

function setLruCache(key, entry) {
  if (IMAGE_CACHE.has(key)) IMAGE_CACHE.delete(key);
  IMAGE_CACHE.set(key, entry);
  while (IMAGE_CACHE.size > MAX_IMAGE_CACHE_SIZE) {
    const oldestKey = IMAGE_CACHE.keys().next().value;
    IMAGE_CACHE.delete(oldestKey);
  }
}

function getLruCache(key) {
  const entry = IMAGE_CACHE.get(key);
  if (!entry) return null;
  IMAGE_CACHE.delete(key);
  IMAGE_CACHE.set(key, entry);
  return entry;
}

function isPrivateIpAddress(ip) {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe80')) return true;
    return false;
  }
  return true;
}

async function validateProxyUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, status: 400, message: 'URL inválida' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, status: 403, message: 'Solo se permiten URLs HTTPS hacia repositorios autorizados' };
  }
  if (parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) {
    return { ok: false, status: 403, message: 'URL no permitida por política de seguridad' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || net.isIP(host)) {
    return { ok: false, status: 403, message: 'Acceso denegado a direcciones internas o IP directa' };
  }
  if (!ALLOWED_IMAGE_HOSTS.has(host)) {
    return { ok: false, status: 403, message: `Dominio no autorizado en proxy de imágenes: ${host}` };
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    if (!resolved.length || resolved.some((r) => isPrivateIpAddress(r.address))) {
      return { ok: false, status: 403, message: 'Destino resuelto a una red privada no permitida' };
    }
  } catch {
    return { ok: false, status: 502, message: 'No se pudo resolver el host remoto' };
  }

  return { ok: true, url: repairWikimediaUrl(parsed.toString()) };
}

function getFilenameFromWikimediaUrl(rawUrl) {
  try {
    const pathname = new URL(rawUrl).pathname;
    let name = pathname.split('/').pop();
    for (let i = 0; i < 3; i++) {
      const next = decodeURIComponent(name);
      if (next === name) break;
      name = next;
    }
    return name;
  } catch {
    return null;
  }
}

async function queryCommonsApiUrl(filename) {
  if (!filename) return null;
  const apiUrl =
    'https://commons.wikimedia.org/w/api.php?' +
    new URLSearchParams({
      action: 'query',
      format: 'json',
      prop: 'imageinfo',
      iiprop: 'url',
      titles: `File:${filename}`,
      origin: '*',
    });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const resp = await fetch(apiUrl, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'AMATOHTLI-bot/2.0 (coafina2026)' },
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const pages = data?.query?.pages;
    if (!pages) return null;
    const page = Object.values(pages)[0];
    return page?.imageinfo?.[0]?.url ? repairWikimediaUrl(page.imageinfo[0].url) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function safeFetchImage(startUrl, maxRedirects = 3) {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validation = await validateProxyUrl(currentUrl);
    if (!validation.ok) return { errorStatus: validation.status, errorMessage: validation.message };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const resp = await fetch(validation.url, {
        signal: ctrl.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'AMATOHTLI-proxy/2.0 (coafina2026)',
          Accept: 'image/webp,image/apng,image/*,*/*;q=0.8',
          Referer: 'https://commons.wikimedia.org/',
        },
      });
      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const loc = resp.headers.get('location');
        if (!loc) return { errorStatus: 502, errorMessage: 'Redirección sin destino' };
        currentUrl = new URL(loc, validation.url).toString();
        continue;
      }
      if (!resp.ok) return { errorStatus: resp.status, errorMessage: `HTTP ${resp.status}` };

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/')) {
        return { errorStatus: 415, errorMessage: 'El recurso remoto no es una imagen válida' };
      }

      const contentLength = Number(resp.headers.get('content-length') || '0');
      if (contentLength > MAX_IMAGE_BYTES) {
        return { errorStatus: 413, errorMessage: 'La imagen supera el tamaño máximo permitido (10 MB)' };
      }

      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > MAX_IMAGE_BYTES) {
        return { errorStatus: 413, errorMessage: 'La imagen descargada supera 10 MB' };
      }

      return { ok: true, contentType, buffer: buf, resolvedUrl: validation.url };
    } catch (err) {
      return { errorStatus: 502, errorMessage: err.message };
    } finally {
      clearTimeout(timer);
    }
  }
  return { errorStatus: 502, errorMessage: 'Demasiadas redirecciones' };
}

const PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
  <rect width="400" height="300" fill="#f0ece2"/>
  <rect x="150" y="90" width="100" height="80" rx="8" fill="#d9d0bc" opacity="0.6"/>
  <circle cx="175" cy="115" r="12" fill="#a09080" opacity="0.5"/>
  <polygon points="150,170 200,120 250,170" fill="#a09080" opacity="0.4"/>
  <text x="200" y="215" text-anchor="middle" font-family="serif" font-size="13" fill="#7a6e5f">Imagen no disponible</text>
  <text x="200" y="235" text-anchor="middle" font-family="serif" font-size="10" fill="#a09080">Amatohtli · Archivo Abierto</text>
</svg>`;

function sendPlaceholder(res) {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('X-Image-Source', 'placeholder');
  return res.send(PLACEHOLDER_SVG);
}

// ─── Carga unificada con fallback automático PostgreSQL → Snapshot ────────────

async function loadOptionalTranslationMaps() {
  const objectTranslations = new Map();
  const collectionTranslations = new Map();
  try {
    const { rows } = await db.query(
      'SELECT objeto_id, idioma, titulo, estilo_cultura, lugar_origen, tipo_objeto, material_tecnica, descripcion FROM objeto_traducciones'
    );
    for (const r of rows) {
      objectTranslations.set(`${r.objeto_id}:${r.idioma}`, r);
    }
  } catch {
    // Tabla opcional aún no poblada o migrada
  }
  try {
    const { rows } = await db.query(
      'SELECT coleccion_id, idioma, nombre, descripcion FROM coleccion_traducciones'
    );
    for (const r of rows) {
      collectionTranslations.set(`${r.coleccion_id}:${r.idioma}`, r);
    }
  } catch {
    // Tabla opcional aún no poblada o migrada
  }
  return { objectTranslations, collectionTranslations };
}

const ARTWORK_SELECT = `SELECT o.commons_url, o.image_fallback, o.external_id, o.date_start, o.date_end, o.featured, o.id, o.coleccion_id, o.url_objeto, o.titulo, o.titulo_es, o.autor, o.lugar_origen, o.estilo_cultura,
                 o.fecha, o.tipo_objeto, o.material_tecnica, o.numero_inventario,
                 o.dimensiones, o.creditos, o.otras_denominaciones, o.imagen_url,
                 o.imagen_local, o.thumbnail_local, o.thumb_url, o.commons_title,
                 o.commons_pageid, o.lat, o.lon, o.wikidata_qid, o.license, o.is_precolumbian,
                 c.slug AS coleccion_slug, c.nombre AS coleccion_nombre,
                 c.ingestion_channel, c.theme_slug, c.city AS coleccion_city, c.country AS coleccion_country
          FROM objetos o
          LEFT JOIN colecciones c ON o.coleccion_id = c.id`;

async function loadCatalogData(skipDb = false) {
  if (!skipDb && db.isDbConfigured()) {
    try {
      const [{ rows: objRows }, { rows: colRows }, translations] = await Promise.all([
        db.query(`
          ${ARTWORK_SELECT}
          ORDER BY
            CASE WHEN c.slug IS NOT NULL AND c.slug NOT LIKE '%rietberg%' THEN 0 ELSE 1 END,
            o.id ASC
        `),
        db.query(`
          SELECT id, nombre, slug, categoria_commons, ingestion_channel, theme_slug, city, country,
                 dataset_url, dataset_format, dataset_size_approx, dataset_description, license
          FROM colecciones
          ORDER BY id ASC
        `),
        loadOptionalTranslationMaps(),
      ]);

      const artworks = objRows.map(mapRowToArtwork).filter(Boolean);
      if (artworks.length > 0) {
        return {
          mode: 'postgres',
          dbConnected: true,
          rawRows: objRows,
          collections: colRows,
          artworks,
          translations,
        };
      }
    } catch (err) {
      console.warn('[catalog] PostgreSQL no disponible, activando modo snapshot:', err.message);
    }
  }

  const snap = loadSnapshot();
  const snapColIds = new Map([
    ['rietberg', 1],
    ['birmingham', 2],
    ['cleveland', 3],
  ]);
  const enrichedArtworks = snap.artworks.map((a) => ({
    ...a,
    coleccion_id: a.coleccion_id ?? snapColIds.get(a.museum?.id) ?? 1,
  }));
  const enrichedCollections = snap.collections.map((c, idx) => {
    const mid = resolveMuseum({ coleccion_slug: c.slug, coleccion_nombre: c.nombre }).id;
    return {
      id: c.id ?? snapColIds.get(mid) ?? idx + 1,
      categoria_commons:
        mid === 'rietberg'
          ? 'Category:Anne-Marie und Caspar Reinhart Collection at Museum Rietberg, Zürich'
          : mid === 'birmingham'
            ? 'Category:Pre-Columbian art in the Birmingham Museum of Art'
            : null,
      ...c,
    };
  });

  return {
    mode: 'snapshot',
    dbConnected: false,
    rawRows: null,
    collections: enrichedCollections,
    artworks: enrichedArtworks,
    translations: { objectTranslations: new Map(), collectionTranslations: new Map() },
  };
}

// ─── Normalización, filtros y utilidades de API ──────────────────────────────

function normalizeStr(val) {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getEraBucketId(artwork) {
  if (artwork.date_start === null || artwork.date_end === null) return 'fecha-desconocida';
  if (artwork.date_end <= -1200 || artwork.date_start <= -1500) return 'formativo-temprano';
  const e = normalizeStr(artwork.era);
  if (e.includes('intermedio temprano')) return 'intermedio-temprano';
  if (e.includes('preclasico')) return 'preclasico-tardio';
  if (e.includes('clasico') && !e.includes('posclasico')) return 'clasico';
  if (e.includes('posclasico') || e.includes('horizonte tardio')) return 'posclasico-tardio';
  if (artwork.date_start < -200) return 'preclasico-tardio';
  if (artwork.date_start < 250) return 'intermedio-temprano';
  if (artwork.date_start < 800) return 'clasico';
  return 'posclasico-tardio';
}

function parseOptionalInt(val) {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isInteger(num) ? num : null;
}

function filterAndSortArtworks(artworks, query = {}, collections = []) {
  const includeNonPre = String(query.includeNonPrecolumbian || '').toLowerCase() === 'true';
  const museum = query.museum ? normalizeStr(query.museum) : null;
  const region = query.region ? normalizeStr(query.region) : null;
  const culture = query.culture ? normalizeStr(query.culture) : null;
  const era = query.era ? normalizeStr(query.era) : null;
  const channel = query.channel ? normalizeStr(query.channel) : null;
  const q = query.q ? normalizeStr(query.q).slice(0, 120) : null;
  const sort = query.sort ? normalizeStr(query.sort) : null;
  const yearMin = parseOptionalInt(query.year_min);
  const yearMax = parseOptionalInt(query.year_max);
  const sinFechaRaw = query.sin_fecha !== undefined ? String(query.sin_fecha).toLowerCase() : null;
  const sinFechaOnly = sinFechaRaw === 'true' || sinFechaRaw === '1';
  const datedOnly = sinFechaRaw === 'false' || sinFechaRaw === '0';

  const colIdFilterRaw = query.coleccion_id ? String(query.coleccion_id).trim() : null;
  let colMuseumIdFilter = null;
  let colNumericIdFilter = null;
  if (colIdFilterRaw) {
    if (/^\d+$/.test(colIdFilterRaw)) {
      colNumericIdFilter = Number(colIdFilterRaw);
      const colMatch = collections.find((c) => Number(c.id) === colNumericIdFilter);
      if (colMatch) {
        colMuseumIdFilter = resolveMuseum({ coleccion_slug: colMatch.slug, coleccion_nombre: colMatch.nombre }).id;
      }
    } else {
      colMuseumIdFilter = normalizeStr(colIdFilterRaw);
    }
  }

  let result = artworks.filter((art) => {
    if (!includeNonPre && art.is_precolumbian === false) return false;
    if (colNumericIdFilter !== null) {
      const matchesColId = art.coleccion_id === colNumericIdFilter ||
        (colMuseumIdFilter && normalizeStr(art.museum?.id) === normalizeStr(colMuseumIdFilter));
      if (!matchesColId) return false;
    } else if (colMuseumIdFilter && !normalizeStr(art.museum?.id).includes(colMuseumIdFilter)) {
      return false;
    }
    if (museum && normalizeStr(art.museum?.id) !== museum) return false;
    if (region && normalizeStr(art.region) !== region) return false;
    if (culture && !normalizeStr(art.culture).includes(culture)) return false;
    if (channel && normalizeStr(art.ingestion_channel) !== channel) return false;
    if (era) {
      const bucket = getEraBucketId(art);
      if (bucket !== era && !normalizeStr(art.era).includes(era)) return false;
    }
    if (sinFechaOnly && art.date_start !== null && art.date_end !== null) return false;
    if (datedOnly && (art.date_start === null || art.date_end === null)) return false;
    if (yearMin !== null || yearMax !== null) {
      if (art.date_start === null || art.date_end === null) return false;
      if (yearMin !== null && art.date_end < yearMin) return false;
      if (yearMax !== null && art.date_start > yearMax) return false;
    }
    if (q) {
      const haystack = normalizeStr(
        [
          art.title_es,
          art.title_original,
          art.culture,
          art.place_of_origin,
          art.region,
          art.material,
          art.object_type,
          art.inventory_number,
          art.description_es,
          art.museum?.name,
          art.wikidata_qid,
        ].join(' ')
      );
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  if (sort === 'date_asc') {
    result = [...result].sort((a, b) => {
      if (a.date_start === null && b.date_start === null) return 0;
      if (a.date_start === null) return 1;
      if (b.date_start === null) return -1;
      return a.date_start - b.date_start;
    });
  } else if (sort === 'date_desc') {
    result = [...result].sort((a, b) => {
      if (a.date_end === null && b.date_end === null) return 0;
      if (a.date_end === null) return 1;
      if (b.date_end === null) return -1;
      return b.date_end - a.date_end;
    });
  } else if (sort === 'title') {
    result = [...result].sort((a, b) => a.title_es.localeCompare(b.title_es, 'es'));
  } else if (sort === 'completeness') {
    result = [...result].sort((a, b) => (b.completeness_score || 0) - (a.completeness_score || 0));
  }

  return result;
}

function CAST_YEAR_NATIVO(fechaStr) {
  const [start, end] = parseDateRange(fechaStr);
  if (start === null || end === null) return null;
  return Math.round((start + end) / 2);
}

function mapArtworkToLegacyObject(art) {
  const country = getCountryFromRegion(art.place_of_origin, art.culture);
  const parsedYear = art.date_start !== null && art.date_end !== null
    ? Math.round((art.date_start + art.date_end) / 2)
    : null;
  const coordinates = art.coordinates
    ? [art.coordinates.lon, art.coordinates.lat]
    : getCoordinatesForRegion(art.place_of_origin, art.culture);

  return {
    id: art.id,
    coleccion_id: art.coleccion_id,
    titulo: art.title_es,
    wikiTitle: art.inventory_number || '',
    url: art.image_fallback || art.image_full,
    localImage: art.image_full || null,
    thumbnail: art.image_thumb_400 || null,
    year: parsedYear,
    yearRaw: art.date_label,
    region: art.place_of_origin
      ? (country && country !== 'Desconocido' ? `${art.place_of_origin}, ${country}` : art.place_of_origin)
      : (country || 'Desconocido'),
    descripcion: art.description_es,
    coordinates,
    autor: 'Desconocido',
    lugar_origen: art.place_of_origin,
    pais: country,
    estilo_cultura: art.culture,
    fecha: art.date_label,
    tipo_objeto: art.object_type,
    material_tecnica: art.material,
    numero_inventario: art.inventory_number,
    dimensiones: art.dimensions,
    creditos: art.credits,
  };
}

function escapeCsvCell(value) {
  const str = value == null ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(artworks) {
  const headers = [
    'id', 'title_es', 'title_original', 'museum_id', 'museum_name', 'ingestion_channel',
    'culture', 'region', 'place_of_origin', 'date_label', 'date_start', 'date_end', 'era',
    'object_type', 'material', 'dimensions', 'inventory_number', 'license',
    'wikidata_qid', 'source_url', 'image_thumb_400', 'image_full', 'lat', 'lon', 'completeness_score',
  ];
  const lines = [headers.join(',')];
  for (const a of artworks) {
    const row = [
      a.id, a.title_es, a.title_original, a.museum?.id, a.museum?.name, a.ingestion_channel,
      a.culture, a.region, a.place_of_origin, a.date_label, a.date_start, a.date_end, a.era,
      a.object_type, a.material, a.dimensions, a.inventory_number, a.license,
      a.wikidata_qid || '', a.source_url, a.image_thumb_400, a.image_full,
      a.coordinates?.lat ?? '', a.coordinates?.lon ?? '', a.completeness_score ?? '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

function toGeoJson(artworks) {
  return {
    type: 'FeatureCollection',
    metadata: {
      generator: 'Amatohtli API v2.1 (CoAfina 2026)',
      generated_at: new Date().toISOString(),
      license: 'CC0 1.0 / CC BY 3.0 (ver propiedad license en cada Feature)',
      total: artworks.length,
    },
    features: artworks.map((a) => ({
      type: 'Feature',
      id: a.id,
      geometry: a.coordinates
        ? { type: 'Point', coordinates: [a.coordinates.lon, a.coordinates.lat] }
        : null,
      properties: {
        id: a.id,
        title_es: a.title_es,
        museum: a.museum?.name,
        museum_id: a.museum?.id,
        ingestion_channel: a.ingestion_channel,
        culture: a.culture,
        region: a.region,
        place_of_origin: a.place_of_origin,
        date_label: a.date_label,
        date_start: a.date_start,
        date_end: a.date_end,
        era: a.era,
        inventory_number: a.inventory_number,
        license: a.license,
        wikidata_qid: a.wikidata_qid,
        source_url: a.source_url,
        image_thumb_400: a.image_thumb_400,
        completeness_score: a.completeness_score,
      },
    })),
  };
}

function buildCollectionsSummary(collections, artworks, lang = 'es', dbColTranslations = null) {
  const countsByMuseum = new Map();
  for (const a of artworks) {
    if (a.is_precolumbian === false) continue;
    const mid = a.museum?.id || 'rietberg';
    countsByMuseum.set(mid, (countsByMuseum.get(mid) || 0) + 1);
  }

  return collections.map((c) => {
    const resolved = resolveMuseum({ coleccion_slug: c.slug, coleccion_nombre: c.nombre });
    const localized = localizeCollection({ ...c, museum_id: resolved.id }, lang, dbColTranslations);
    return {
      id: c.id,
      slug: c.slug,
      museum_id: resolved.id,
      nombre: localized.nombre,
      short_name: localized.short_name || getCollectionShortName(resolved.id, localized.nombre, lang),
      categoria_commons: c.categoria_commons || null,
      ingestion_channel: c.ingestion_channel || 'wikidata_commons',
      total_objetos: countsByMuseum.get(resolved.id) || 0,
    };
  });
}

// ─── Endpoints nuevos y armonizados (#11 + #29) ───────────────────────────────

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
  let dbUnavailable = false;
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
        return res.json({ items: rows.map(mapRowToArtwork).filter(Boolean).map(project),
          total, page: safePage, limit, totalPages, source: 'postgres' });
      }
    } catch (err) {
      dbUnavailable = true;
      console.warn('[catalog] Página SQL no disponible:', err.message);
    }
  }
  const { mode, artworks, collections, translations } = await loadCatalogData(dbUnavailable);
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
  const { dbConnected, artworks } = await loadCatalogData();
  const exists = artworks.find((a) => a.id === artworkId);
  if (!exists) {
    return res.status(404).json({ error: 'Not Found', message: `Obra no encontrada: ${artworkId}` });
  }

  if (dbConnected) {
    try {
      const { rows } = await db.query(
        `SELECT id, objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol,
                tipo, idioma, contenido, referencia_url, created_at
         FROM aportes_comunitarios
         WHERE artwork_external_id = $1
         ORDER BY created_at DESC`,
        [artworkId]
      );
      return res.json({ artworkId, total: rows.length, items: rows });
    } catch (err) {
      console.warn('[contributions] Error DB, usando fallback en memoria:', err.message);
    }
  }

  const items = getContributionsForArtwork(artworkId);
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
    try {
      const u = new URL(refRaw);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        errors.push('referencia_url debe usar http o https');
      }
    } catch {
      errors.push('referencia_url no es una URL válida');
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ error: 'Validation Error', message: errors.join('; '), errors });
  }

  if (dbConnected) {
    try {
      const { rows } = await db.query(
        `INSERT INTO aportes_comunitarios (
           objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
         )
         VALUES (
           (SELECT id FROM objetos WHERE numero_inventario = $2 LIMIT 1),
           $1, $3, $4, $5, $6, $7, $8
         )
         RETURNING id, objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol,
                   tipo, idioma, contenido, referencia_url, created_at`,
        [artworkId, exists.inventory_number, autorNombre, comunidadORol, tipo, idioma, contenido, refRaw]
      );
      return res.status(201).json({ item: rows[0] });
    } catch (err) {
      console.warn('[contributions] Error insert DB, guardando en memoria:', err.message);
    }
  }

  const item = addMemoryContribution(artworkId, {
    autor_nombre: autorNombre,
    comunidad_o_rol: comunidadORol,
    tipo,
    idioma,
    contenido,
    referencia_url: refRaw,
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
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json(buildOpenApiSpec(baseUrl));
};

exports.docsHtml = (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.type('text/html; charset=utf-8').send(renderSwaggerHtml(buildOpenApiSpec(baseUrl)));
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
  if (!Number.isInteger(year) || year < -5000 || year > 2026) {
    return res.status(400).json({ message: 'Año inválido (debe ser entero entre -5000 y 2026)' });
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

exports.imageProxy = async (req, res) => {
  const rawUrl = req.query.url;
  if (!rawUrl || typeof rawUrl !== 'string') {
    return res.status(400).json({ error: 'Bad Request', message: 'Parámetro url requerido' });
  }

  const initialValidation = await validateProxyUrl(rawUrl);
  if (!initialValidation.ok) {
    return res.status(initialValidation.status).json({
      error: initialValidation.status === 403 ? 'Forbidden' : 'Bad Request',
      message: initialValidation.message,
    });
  }

  const cacheKey = initialValidation.url;
  const cached = getLruCache(cacheKey);
  if (cached) {
    const age = Date.now() - cached.ts;
    const ttl = cached.ok ? CACHE_TTL_OK : CACHE_TTL_ERR;
    if (age < ttl) {
      if (!cached.ok) return sendPlaceholder(res);
      const fetched = await safeFetchImage(cached.resolvedUrl);
      if (fetched.ok) {
        res.setHeader('Content-Type', fetched.contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('X-Image-Source', fetched.resolvedUrl);
        return res.send(fetched.buffer);
      }
      IMAGE_CACHE.delete(cacheKey);
    }
  }

  let fetched = await safeFetchImage(initialValidation.url);
  if (fetched.errorStatus === 403 || fetched.errorStatus === 400 || fetched.errorStatus === 413 || fetched.errorStatus === 415) {
    return res.status(fetched.errorStatus).json({ error: 'Proxy Rejected', message: fetched.errorMessage });
  }

  let resolvedUrl = fetched.resolvedUrl || initialValidation.url;
  if (!fetched.ok) {
    const filename = getFilenameFromWikimediaUrl(initialValidation.url);
    if (filename) {
      const commonsUrl = await queryCommonsApiUrl(filename);
      if (commonsUrl && commonsUrl !== initialValidation.url) {
        const retry = await safeFetchImage(commonsUrl);
        if (retry.ok) {
          fetched = retry;
          resolvedUrl = retry.resolvedUrl;
        }
      }
    }
  }

  if (fetched.ok) {
    setLruCache(cacheKey, { ok: true, resolvedUrl, ts: Date.now() });
    res.setHeader('Content-Type', fetched.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Image-Source', resolvedUrl);
    return res.send(fetched.buffer);
  }

  setLruCache(cacheKey, { ok: false, resolvedUrl: null, ts: Date.now() });
  return sendPlaceholder(res);
};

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
  if (!provided || provided !== expectedToken) {
    return res.status(401).json({ error: 'Unauthorized', message: 'ADMIN_TOKEN inválido o ausente.' });
  }

  const { artworks } = await loadCatalogData();
  const sample = artworks.slice(0, 100);
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < sample.length) {
      const art = sample[idx++];
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8_000);
      try {
        const resp = await fetch(art.image_full, { method: 'HEAD', signal: ctrl.signal });
        results.push({ id: art.id, url: art.image_full, status: resp.status, ok: resp.ok });
      } catch (err) {
        results.push({ id: art.id, url: art.image_full, status: 'ERROR', ok: false, error: err.message });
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
  filterAndSortArtworks,
  isPrivateIpAddress,
  loadCatalogData,
  toCsv,
  toGeoJson,
  validateProxyUrl,
};
