#!/usr/bin/env node
/**
 * Conector Vía 1 (catalog_api): Cleveland Museum of Art Open Access API.
 *
 * Uso:
 *   bun run scripts/sync-cleveland.js --dry-run --limit 20
 *   bun run scripts/sync-cleveland.js --limit 50
 */

'use strict';

const db = require('../config/db');
const { getCoordinatesForRegion } = require('../lib/geography');
const { resolveRegion } = require('../lib/artwork-mapper');

const CLEVELAND_API_URL = 'https://openaccess-api.clevelandart.org/api/artworks/';
const COLLECTION_META = {
  nombre: 'Cleveland Museum of Art (Art of the Americas)',
  slug: 'cleveland-museum-of-art',
  ingestion_channel: 'catalog_api',
  theme_slug: 'arte-precolombino',
  city: 'Cleveland',
  country: 'Estados Unidos',
  dataset_url: 'https://openaccess-api.clevelandart.org/api/artworks/?department=Art+of+the+Americas&has_image=1&cc0=1',
  dataset_format: 'REST JSON Open Access API + IIIF/CDN',
  dataset_size_approx: '949 obras CC0 con imagen en Art of the Americas',
  dataset_description: 'API abierta oficial del Cleveland Museum of Art con licencia CC0.',
  license: 'CC0 1.0',
};

const ICONIC_CLEVELAND_ACCESSIONS = ['1962.32', '1940.509', '1990.181', '1990.180', '1954.588', '1995.244'];

const CLEVELAND_TITLE_ES = {
  '1962.32': 'Panel con mujer noble maya',
  '1940.509': 'Adorno frontal de oro Nasca',
  '1990.181': 'Vaso pintado con gobernante y escriba',
  '1990.180': 'Vasija con jugador de pelota (estilo Chocholá)',
  '1954.588': 'Nariguera de oro Sinú',
  '1995.244': 'Espátula ritual taína',
  '1952.233': 'Respaldo ceremonial de litera Chimú',
  '1949.555': 'Figura masculina sedente cargando maíz',
  '1973.213': 'Yugo ceremonial de juego de pelota (Veracruz)',
  '1973.3': 'Palma ceremonial de juego de pelota',
  '1946.80': 'Colgante antropomorfo de oro (Panamá)',
  '1938.431': 'Placa de oro martillado Chavín',
  '1961.31': 'Fragmento de cabeza olmeca en jadeíta',
  '1967.29': 'Cara frontal de estela maya de El Perú-Waka’',
  '1939.509': 'Colgante de oro en estilo Internacional (Panamá)',
  '1991.20': 'Figura masculina cornuda de Colima',
  '1963.252': 'Fragmento mural teotihuacano con hojas de maguey',
  '1965.550': 'Caracol marino tallado con noble maya sedente',
  '1990.160': 'Colgante de cocodrilo en oro (estilo Parita)',
};

function parseClevelandArgs(argv) {
  const args = { dryRun: false, limit: 44, skip: 0 };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--limit') args.limit = Math.max(1, Number(argv[++i]) || 44);
    else if (argv[i] === '--skip') args.skip = Math.max(0, Number(argv[++i]) || 0);
  }
  return args;
}

function isPreColumbianCleveland(raw) {
  if (!raw || !raw.accession_number || !raw.images?.web?.url) return false;
  const earliest = typeof raw.creation_date_earliest === 'number' ? raw.creation_date_earliest : null;
  const latest = typeof raw.creation_date_latest === 'number' ? raw.creation_date_latest : null;
  if (earliest !== null && earliest > 1550) return false;
  if (latest !== null && latest > 1650 && (earliest === null || earliest > 1500)) return false;

  const text = `${(raw.culture || []).join(' ')} ${raw.title || ''} ${raw.tombstone || ''}`;
  if (/\b(?:united states|colonial|spanish colonial|viceroyalty|american,\s*1[89]th)\b/i.test(text)) {
    return false;
  }
  const region = resolveRegion(text, text);
  return region === 'Mesoamérica' || region === 'Andes' || region === 'Caribe' || region === 'Amazonía';
}

function extractPlaceAndCulture(cultureList) {
  const joined = Array.isArray(cultureList) ? cultureList.filter(Boolean).join('; ') : String(cultureList || '');
  if (!joined) return { culture: null, place: null };

  const cultureRules = [
    [/maya/i, 'Maya'],
    [/aztec|mexica/i, 'Azteca'],
    [/teotihuac/i, 'Teotihuacán'],
    [/olmeca|olmec/i, 'Olmeca'],
    [/veracruz/i, 'Veracruz'],
    [/colima/i, 'Colima'],
    [/jalisco/i, 'Jalisco'],
    [/nayarit/i, 'Nayarit'],
    [/zapotec/i, 'Zapoteca'],
    [/mixtec/i, 'Mixteca'],
    [/chim[uú]/i, 'Chimú'],
    [/na[sz]ca/i, 'Nasca'],
    [/moche/i, 'Moche'],
    [/inca/i, 'Inca'],
    [/chav[ií]n/i, 'Chavín'],
    [/paracas/i, 'Paracas'],
    [/wari|huari/i, 'Huari'],
    [/sin[uú]|zen[uú]/i, 'Sinú'],
    [/ta[ií]no/i, 'Taíno'],
    [/tairona/i, 'Tairona'],
    [/quimbaya/i, 'Quimbaya'],
    [/calima/i, 'Calima'],
    [/chancay/i, 'Chancay'],
    [/parita|veraguas|cocl[eé]|international style/i, 'Panamá Precolombino'],
  ];

  let matchedCulture = null;
  for (const [re, label] of cultureRules) {
    if (re.test(joined)) {
      matchedCulture = label;
      break;
    }
  }
  if (!matchedCulture) {
    matchedCulture = joined.split(',')[0].trim();
  }

  return {
    culture: matchedCulture,
    place: joined.slice(0, 250),
  };
}

function formatClevelandDate(raw) {
  if (raw.creation_date) return String(raw.creation_date).trim();
  if (typeof raw.creation_date_earliest === 'number' && typeof raw.creation_date_latest === 'number') {
    const fmt = (y) => (y < 0 ? `${Math.abs(y)} a. C.` : `${y} d. C.`);
    return raw.creation_date_earliest === raw.creation_date_latest
      ? fmt(raw.creation_date_earliest)
      : `${fmt(raw.creation_date_earliest)} – ${fmt(raw.creation_date_latest)}`;
  }
  return null;
}

function mapClevelandArtwork(raw) {
  if (!raw || !raw.accession_number) return null;
  const webUrl = raw.images?.web?.url || null;
  const printUrl = raw.images?.print?.url || webUrl;
  if (!webUrl) return null;

  const { culture, place } = extractPlaceAndCulture(raw.culture);
  const coords = getCoordinatesForRegion(place, culture);
  const dateLabel = formatClevelandDate(raw);
  const creators = Array.isArray(raw.creators)
    ? raw.creators.map((c) => c?.description).filter(Boolean).join('; ')
    : null;

  const spanishTitle = CLEVELAND_TITLE_ES[raw.accession_number] || String(raw.title || 'Pieza sin título');
  return {
    external_id: `cleveland-${raw.accession_number.replace(/[^a-zA-Z0-9]+/g, '-')}`,
    numero_inventario: String(raw.accession_number).slice(0, 100),
    titulo: spanishTitle.slice(0, 500),
    titulo_es: spanishTitle.slice(0, 500),
    title_original: String(raw.title || 'Untitled').slice(0, 500),
    title_original_lang: 'en',
    autor: creators ? creators.slice(0, 250) : null,
    lugar_origen: place,
    estilo_cultura: culture,
    fecha: dateLabel,
    date_start: typeof raw.creation_date_earliest === 'number' ? raw.creation_date_earliest : null,
    date_end: typeof raw.creation_date_latest === 'number' ? raw.creation_date_latest : null,
    tipo_objeto: raw.type ? String(raw.type).slice(0, 250) : null,
    material_tecnica: raw.technique ? String(raw.technique) : null,
    dimensiones: raw.measurements ? String(raw.measurements).slice(0, 500) : null,
    creditos: raw.creditline ? `${raw.creditline}, Cleveland Museum of Art`.slice(0, 500) : 'Cleveland Museum of Art',
    otras_denominaciones: raw.tombstone || null,
    url_objeto: raw.url || `https://clevelandart.org/art/${encodeURIComponent(raw.accession_number)}`,
    imagen_url: printUrl,
    thumb_url: webUrl,
    image_fallback: webUrl,
    image_width: raw.images?.web?.width ? Number(raw.images.web.width) : null,
    image_height: raw.images?.web?.height ? Number(raw.images.web.height) : null,
    mime: 'image/jpeg',
    lat: coords ? coords[1] : null,
    lon: coords ? coords[0] : null,
    license: 'CC0 1.0',
    wikidata_qid: null,
    is_precolumbian: isPreColumbianCleveland(raw),
    ingestion_channel: 'catalog_api',
    coleccion_slug: COLLECTION_META.slug,
    coleccion_nombre: COLLECTION_META.nombre,
  };
}

async function fetchClevelandArtworks({ limit = 30, skip = 0, fetchImpl = fetch } = {}) {
  const params = new URLSearchParams({
    department: 'Art of the Americas',
    has_image: '1',
    cc0: '1',
    limit: String(limit),
    skip: String(skip),
  });
  const url = `${CLEVELAND_API_URL}?${params}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const resp = await fetchImpl(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'AMATOHTLI-sync/2.0 (coafina2026)', Accept: 'application/json' },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} desde Cleveland Open Access API`);
    const payload = await resp.json();
    const list = Array.isArray(payload?.data) ? payload.data : [];
    const mapped = list.filter(isPreColumbianCleveland).map(mapClevelandArtwork).filter(Boolean);

    // Garantizar inclusión de obras curadas clave (ej. Taíno 1995.244) en lotes reales
    if (limit >= 20 && fetchImpl === fetch) {
      const seen = new Set(mapped.map((m) => m.numero_inventario));
      for (const acc of ICONIC_CLEVELAND_ACCESSIONS) {
        if (seen.has(acc)) continue;
        try {
          const itemResp = await fetch(
            `${CLEVELAND_API_URL}?${new URLSearchParams({ q: acc, has_image: '1', cc0: '1', limit: '3' })}`,
            { headers: { 'User-Agent': 'AMATOHTLI-sync/2.0 (coafina2026)', Accept: 'application/json' } }
          );
          if (!itemResp.ok) continue;
          const itemData = await itemResp.json();
          const match = (itemData?.data || []).find((x) => x.accession_number === acc);
          if (match && isPreColumbianCleveland(match)) {
            const extra = mapClevelandArtwork(match);
            if (extra) {
              mapped.unshift(extra);
              seen.add(acc);
            }
          }
        } catch {
          // Opcional, no abortar el lote
        }
      }
      return mapped.slice(0, limit);
    }

    return mapped;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureClevelandCollection(pool = db) {
  const existing = await pool.query(
    `SELECT id FROM colecciones WHERE slug ILIKE '%cleveland%' ORDER BY id LIMIT 1`
  );
  if (existing.rows.length > 0) {
    const colId = existing.rows[0].id;
    await pool.query(
      `UPDATE colecciones SET
         nombre = $2,
         ingestion_channel = $3,
         theme_slug = $4,
         city = $5,
         country = $6,
         dataset_url = $7,
         dataset_format = $8,
         dataset_size_approx = $9,
         dataset_description = $10,
         license = $11,
         updated_at = now()
       WHERE id = $1`,
      [
        colId,
        COLLECTION_META.nombre,
        COLLECTION_META.ingestion_channel,
        COLLECTION_META.theme_slug,
        COLLECTION_META.city,
        COLLECTION_META.country,
        COLLECTION_META.dataset_url,
        COLLECTION_META.dataset_format,
        COLLECTION_META.dataset_size_approx,
        COLLECTION_META.dataset_description,
        COLLECTION_META.license,
      ]
    );
    return colId;
  }

  const { rows } = await pool.query(
    `INSERT INTO colecciones (
       nombre, categoria_commons, slug, ingestion_channel, theme_slug,
       city, country, dataset_url, dataset_format, dataset_size_approx, dataset_description, license
     ) VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id`,
    [
      COLLECTION_META.nombre,
      COLLECTION_META.slug,
      COLLECTION_META.ingestion_channel,
      COLLECTION_META.theme_slug,
      COLLECTION_META.city,
      COLLECTION_META.country,
      COLLECTION_META.dataset_url,
      COLLECTION_META.dataset_format,
      COLLECTION_META.dataset_size_approx,
      COLLECTION_META.dataset_description,
      COLLECTION_META.license,
    ]
  );
  return rows[0].id;
}

async function saveClevelandArtwork(pool, coleccionId, item) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id FROM objetos
       WHERE coleccion_id = $1 AND numero_inventario = $2
       FOR UPDATE`,
      [coleccionId, item.numero_inventario]
    );

    if (rows.length === 0) {
      await client.query(
        `INSERT INTO objetos (
           coleccion_id, url_objeto, titulo, titulo_es, autor, lugar_origen, estilo_cultura,
           fecha, tipo_objeto, material_tecnica, numero_inventario, dimensiones, creditos,
           otras_denominaciones, imagen_url, thumb_url, image_width, image_height, mime,
           lat, lon, license, is_precolumbian, estilo_cultura_source, lugar_origen_source
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,'catalog_api','catalog_api'
         )`,
        [
          coleccionId, item.url_objeto, item.titulo, item.titulo, item.autor, item.lugar_origen,
          item.estilo_cultura, item.fecha, item.tipo_objeto, item.material_tecnica,
          item.numero_inventario, item.dimensiones, item.creditos, item.otras_denominaciones,
          item.imagen_url, item.thumb_url, item.image_width, item.image_height, item.mime,
          item.lat, item.lon, item.license, item.is_precolumbian,
        ]
      );
      await client.query('COMMIT');
      return 'inserted';
    }

    await client.query(
      `UPDATE objetos SET
         url_objeto = $2, titulo = $3, titulo_es = $4, lugar_origen = $5, estilo_cultura = $6,
         fecha = $7, tipo_objeto = $8, material_tecnica = $9, dimensiones = $10, creditos = $11,
         otras_denominaciones = $12, imagen_url = $13, thumb_url = $14, lat = $15, lon = $16,
         license = $17, is_precolumbian = $18
       WHERE id = $1`,
      [
        rows[0].id, item.url_objeto, item.titulo, item.titulo, item.lugar_origen,
        item.estilo_cultura, item.fecha, item.tipo_objeto, item.material_tecnica,
        item.dimensiones, item.creditos, item.otras_denominaciones, item.imagen_url,
        item.thumb_url, item.lat, item.lon, item.license, item.is_precolumbian,
      ]
    );
    await client.query('COMMIT');
    return 'updated';
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const args = parseClevelandArgs(process.argv);
  console.log(`\nSincronizando Cleveland Open Access API (limit=${args.limit}, skip=${args.skip})...`);
  const items = await fetchClevelandArtworks({ limit: args.limit, skip: args.skip });
  console.log(`Obras precolombinas CC0 obtenidas: ${items.length}`);

  if (args.dryRun) {
    items.slice(0, 10).forEach((item) => {
      console.log(` - [${item.numero_inventario}] ${item.titulo} | ${item.estilo_cultura} | ${item.fecha}`);
    });
    return;
  }

  const colId = await ensureClevelandCollection(db);
  const counts = { inserted: 0, updated: 0, failed: 0 };
  for (const item of items) {
    try {
      counts[await saveClevelandArtwork(db, colId, item)] += 1;
    } catch (err) {
      counts.failed += 1;
      console.warn(`Error en ${item.numero_inventario}: ${err.message}`);
    }
  }
  console.log(`Resultado Cleveland: ${counts.inserted} insertadas, ${counts.updated} actualizadas, ${counts.failed} fallidas.`);
  if (counts.failed > 0) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error('Error en sync-cleveland:', err.message);
      process.exitCode = 1;
    })
    .finally(() => db.endPool());
}

module.exports = {
  CLEVELAND_API_URL,
  COLLECTION_META,
  ensureClevelandCollection,
  extractPlaceAndCulture,
  fetchClevelandArtworks,
  isPreColumbianCleveland,
  mapClevelandArtwork,
  saveClevelandArtwork,
};
