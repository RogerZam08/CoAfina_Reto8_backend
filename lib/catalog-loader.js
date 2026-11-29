'use strict';

const defaultDb = require('../config/db');
const { getCountryFromRegion, getCoordinatesForRegion } = require('./geography');
const { mapRowToArtwork, parseDateRange, resolveMuseum } = require('./artwork-mapper');
const { loadSnapshot } = require('./snapshot-store');
const { getCollectionShortName, localizeCollection } = require('./translator');

const DEFAULT_CATALOG_TTL_MS = Number(process.env.CATALOG_CACHE_TTL_MS) || 60_000;
const cacheByDbClient = new WeakMap();

function getCacheSlot(dbClient) {
  let slot = cacheByDbClient.get(dbClient);
  if (!slot) {
    slot = { entry: null, inFlight: null };
    cacheByDbClient.set(dbClient, slot);
  }
  return slot;
}

function invalidateCatalogCache(dbClient = defaultDb) {
  cacheByDbClient.delete(dbClient);
}

async function loadOptionalTranslationMaps(dbClient = defaultDb) {
  const objectTranslations = new Map();
  const collectionTranslations = new Map();
  try {
    const { rows } = await dbClient.query(
      'SELECT objeto_id, idioma, titulo, estilo_cultura, lugar_origen, tipo_objeto, material_tecnica, descripcion FROM objeto_traducciones'
    );
    for (const r of rows) {
      objectTranslations.set(`${r.objeto_id}:${r.idioma}`, r);
    }
  } catch {
    // Tabla opcional aún no poblada o migrada
  }
  try {
    const { rows } = await dbClient.query(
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

async function fetchCatalogUncached(dbClient = defaultDb) {
  if (dbClient && dbClient.isDbConfigured()) {
    try {
      const [{ rows: objRows }, { rows: colRows }, translations] = await Promise.all([
        dbClient.query(`
          SELECT o.id, o.coleccion_id, o.url_objeto, o.titulo, o.titulo_es, o.autor, o.lugar_origen, o.estilo_cultura,
                 o.fecha, o.tipo_objeto, o.material_tecnica, o.numero_inventario,
                 o.dimensiones, o.creditos, o.otras_denominaciones, o.imagen_url,
                 o.imagen_local, o.thumbnail_local, o.thumb_url, o.commons_title,
                 o.commons_pageid, o.lat, o.lon, o.wikidata_qid, o.license, o.is_precolumbian,
                 c.slug AS coleccion_slug, c.nombre AS coleccion_nombre,
                 c.ingestion_channel, c.theme_slug, c.city AS coleccion_city, c.country AS coleccion_country
          FROM objetos o
          LEFT JOIN colecciones c ON o.coleccion_id = c.id
          ORDER BY
            CASE WHEN c.slug IS NOT NULL AND c.slug NOT LIKE '%rietberg%' THEN 0 ELSE 1 END,
            o.id ASC
        `),
        dbClient.query(`
          SELECT id, nombre, slug, categoria_commons, ingestion_channel, theme_slug, city, country,
                 dataset_url, dataset_format, dataset_size_approx, dataset_description, license
          FROM colecciones
          ORDER BY id ASC
        `),
        loadOptionalTranslationMaps(dbClient),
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
    ['mchap', 4],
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
            : mid === 'mchap'
              ? 'Category:Museo_Chileno_de_Arte_Precolombino'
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

/**
 * Loads the normalized catalog with a bounded TTL memory cache and single-flight
 * deduplication so concurrent requests do not hammer Supabase with full table scans.
 */
async function loadCatalogData(options = {}) {
  const {
    forceRefresh = false,
    dbClient = defaultDb,
    ttlMs = DEFAULT_CATALOG_TTL_MS,
  } = options;

  const isConfigured = Boolean(dbClient && dbClient.isDbConfigured());
  const slot = getCacheSlot(dbClient);
  const now = Date.now();

  if (
    !forceRefresh &&
    slot.entry &&
    slot.entry.isConfigured === isConfigured &&
    now < slot.entry.expiresAt
  ) {
    return slot.entry.data;
  }

  if (slot.inFlight && slot.inFlight.isConfigured === isConfigured && !forceRefresh) {
    return slot.inFlight.promise;
  }

  const promise = fetchCatalogUncached(dbClient)
    .then((data) => {
      slot.entry = {
        data,
        isConfigured,
        expiresAt: Date.now() + ttlMs,
      };
      return data;
    })
    .finally(() => {
      if (slot.inFlight && slot.inFlight.promise === promise) {
        slot.inFlight = null;
      }
    });

  slot.inFlight = { isConfigured, promise };
  return promise;
}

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

function asScalarQueryString(val) {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return '';
}

function parseOptionalInt(val) {
  if (typeof val === 'number') return Number.isInteger(val) ? val : null;
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) ? num : null;
}

function filterAndSortArtworks(artworks, query = {}, collections = []) {
  const qObj = query && typeof query === 'object' ? query : {};
  const includeNonPre = asScalarQueryString(qObj.includeNonPrecolumbian).toLowerCase() === 'true';
  const museum = asScalarQueryString(qObj.museum) ? normalizeStr(asScalarQueryString(qObj.museum)) : null;
  const region = asScalarQueryString(qObj.region) ? normalizeStr(asScalarQueryString(qObj.region)) : null;
  const culture = asScalarQueryString(qObj.culture) ? normalizeStr(asScalarQueryString(qObj.culture)) : null;
  const era = asScalarQueryString(qObj.era) ? normalizeStr(asScalarQueryString(qObj.era)) : null;
  const channel = asScalarQueryString(qObj.channel) ? normalizeStr(asScalarQueryString(qObj.channel)) : null;
  const q = asScalarQueryString(qObj.q) ? normalizeStr(asScalarQueryString(qObj.q)).slice(0, 120) : null;
  const sort = asScalarQueryString(qObj.sort) ? normalizeStr(asScalarQueryString(qObj.sort)) : null;
  const yearMin = parseOptionalInt(qObj.year_min);
  const yearMax = parseOptionalInt(qObj.year_max);
  const sinFechaRaw = qObj.sin_fecha !== undefined ? asScalarQueryString(qObj.sin_fecha).toLowerCase() : null;
  const sinFechaOnly = sinFechaRaw === 'true' || sinFechaRaw === '1';
  const datedOnly = sinFechaRaw === 'false' || sinFechaRaw === '0';

  const colIdFilterRaw = asScalarQueryString(qObj.coleccion_id).trim() || null;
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

module.exports = {
  CAST_YEAR_NATIVO,
  asScalarQueryString,
  buildCollectionsSummary,
  filterAndSortArtworks,
  invalidateCatalogCache,
  loadCatalogData,
  loadOptionalTranslationMaps,
  mapArtworkToLegacyObject,
  parseOptionalInt,
};
