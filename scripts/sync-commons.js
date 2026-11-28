#!/usr/bin/env node
'use strict';

const db = require('../config/db');
const { getCoordinatesForRegion } = require('../lib/geography');

const API_URL = 'https://commons.wikimedia.org/w/api.php';
const WIKIDATA_API_URL = 'https://www.wikidata.org/w/api.php';
const USER_AGENT = 'AMATOHTLI-sync/1.1 (hackathon-coafina)';
const BATCH_SIZE = 50;
const THUMB_WIDTH = 800;
const MAX_RETRIES = 4;
const BASE_DELAY_MS = 1500;
const TIMEOUT_MS = 20_000;

const UNIT_MAP = { Q174728: 'cm', Q11573: 'm', Q174789: 'mm' };

const PLACE_RULES = [
  [/\bper[uú]\b/i, 'Perú'],
  [/\bm[eé]xico\b/i, 'México'],
  [/\bguatemala\b/i, 'Guatemala'],
  [/\bcolombia\b/i, 'Colombia'],
  [/\becuador\b/i, 'Ecuador'],
  [/\bcosta rica\b/i, 'Costa Rica'],
  [/\bbolivia\b/i, 'Bolivia'],
  [/\bpanam[aá]\b/i, 'Panamá'],
  [/\bhonduras\b/i, 'Honduras'],
  [/\bbeli[cz]e\b/i, 'Belice'],
];

const CULTURE_RULES = [
  [/\bnazca\b/i, 'Nazca'],
  [/\bmaya[n]?\b/i, 'Maya'],
  [/\b[iy]nca\b|\binka\b/i, 'Inca'],
  [/\bmoche\b/i, 'Moche'],
  [/\baztec[a]?\b|\bmexica\b/i, 'Azteca'],
  [/\bteotihuac[aá]n/i, 'Teotihuacán'],
  [/\bzapotec[a]?\b|\bcocijo\b/i, 'Zapoteca'],
  [/\bmixtec[a]?\b/i, 'Mixteca'],
  [/\bolmec[a]?\b/i, 'Olmeca'],
  [/\bchim[uú]\b/i, 'Chimú'],
  [/\bchav[ií]n\b/i, 'Chavín'],
  [/\bparacas\b/i, 'Paracas'],
  [/\bwari\b|\bhuari\b/i, 'Huari'],
  [/\btiwanaku\b/i, 'Tiwanaku'],
  [/\btairona\b/i, 'Tairona'],
  [/\bquimbaya\b/i, 'Quimbaya'],
  [/\bchancay\b/i, 'Chancay'],
  [/\bcolima\b/i, 'Colima'],
  [/\bjalisco\b/i, 'Jalisco'],
  [/\bnayarit\b/i, 'Nayarit'],
  [/\bveracruz\b/i, 'Veracruz'],
  [/\btoltec[a]?\b/i, 'Tolteca'],
  [/\bnicoya\b/i, 'Nicoya'],
];

const TYPE_RULES = [
  [/\bqero\b|\bkero\b|\bcup\b/i, 'Vaso ceremonial'],
  [/\btumi\b|\bknife\b|cuchillo/i, 'Cuchillo ceremonial'],
  [/\bbowl\b|cuenco/i, 'Cuenco'],
  [/\bmask\b|m[aá]scara/i, 'Máscara'],
  [/\bmetate\b/i, 'Metate'],
  [/\burn\b|urna/i, 'Urna'],
  [/\bvessel\b|\bjar\b|vasija/i, 'Vasija'],
  [/\bhead\b|cabeza/i, 'Cabeza'],
  [/\bfigure\b|\bfigurine\b|\bstatue\b|figura|quetzalcoatl|cocijo/i, 'Figura'],
  [/\bpendant\b|colgante/i, 'Colgante'],
];

const MATERIAL_RULES = [
  [/\bceramic\b|\bterracotta\b|\bclay\b|cer[aá]mica|arcilla/i, 'Cerámica'],
  [/\bgold\b|\boro\b/i, 'Oro'],
  [/\bcopper\b|\bbronze\b|cobre/i, 'Cobre'],
  [/\bsilver\b|plata/i, 'Plata'],
  [/\bjade\b/i, 'Jade'],
  [/\bstone\b|\bvolcanic\b|\bbasalt\b|piedra/i, 'Piedra'],
  [/\bwood\b|madera/i, 'Madera'],
  [/\btextile\b|\bcotton\b|textil/i, 'Textil'],
  [/\bshell\b|concha/i, 'Concha'],
  [/\bbone\b|hueso/i, 'Hueso'],
];

function parseArgs(argv) {
  const args = { category: null, dryRun: false, limit: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--category') args.category = argv[++i];
    else if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--limit') args.limit = Number(argv[++i]);
    else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('Uso: node scripts/sync-commons.js --category "Category:..." [--dry-run] [--limit N]');
      process.exit(0);
    } else {
      console.error(`Argumento desconocido: ${argv[i]}`);
      process.exit(1);
    }
  }
  if (!args.category || !args.category.startsWith('Category:')) {
    console.error('Falta --category "Category:..."');
    process.exit(1);
  }
  return args;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const trunc = (val, max) => (val ? String(val).slice(0, max) : null);

function stripHtml(val) {
  if (!val) return null;
  return String(val)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/ /gi, ' ')
    .replace(/&/gi, '&')
    .replace(/"/gi, '"')
    .replace(/'/gi, "'")
    .replace(/\s+/g, ' ')
    .trim() || null;
}

function matchFirst(text, rules) {
  if (!text) return null;
  for (const [re, label] of rules) {
    if (re.test(text)) return label;
  }
  return null;
}

function matchAll(text, rules) {
  if (!text) return null;
  const found = [];
  for (const [re, label] of rules) {
    if (re.test(text) && !found.includes(label)) found.push(label);
  }
  return found.length ? found.join(', ') : null;
}

function extractWikitextField(wikitext, names) {
  if (!wikitext) return null;
  const re = new RegExp(`\\|\\s*(?:${names.join('|')})\\s*=\\s*([^\\n|{}]+)`, 'i');
  const m = wikitext.match(re);
  return m ? stripHtml(m[1]) : null;
}

async function fetchJsonWithRetry(baseUrl, params) {
  const url = `${baseUrl}?${new URLSearchParams({ format: 'json', ...params })}`;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const resp = await fetch(url, {
        signal: ctrl.signal,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      });
      clearTimeout(timer);

      if (resp.status === 429) {
        const retryAfter = parseInt(resp.headers.get('retry-after') || '5', 10);
        const waitMs = Math.min(Math.max(retryAfter * 1000, 2000), 30_000);
        if (attempt < MAX_RETRIES) {
          console.warn(`  429 rate-limit, esperando ${waitMs}ms (${attempt + 1}/${MAX_RETRIES})`);
          await sleep(waitMs);
          continue;
        }
        throw new Error('429 persistente tras reintentos');
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status} al consultar ${baseUrl}`);
      return await resp.json();
    } catch (err) {
      clearTimeout(timer);
      if (attempt < MAX_RETRIES && err.name !== 'AbortError') {
        await sleep(BASE_DELAY_MS * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

function apiGet(params) {
  return fetchJsonWithRetry(API_URL, {
    formatversion: '2',
    maxlag: '5',
    origin: '*',
    ...params,
  });
}

async function listCategoryFiles(category) {
  const files = [];
  let cmcontinue = null;
  do {
    const params = {
      action: 'query',
      list: 'categorymembers',
      cmtitle: category,
      cmtype: 'file',
      cmlimit: 'max',
      cmprop: 'ids|title|timestamp',
    };
    if (cmcontinue) params.cmcontinue = cmcontinue;

    const data = await apiGet(params);
    files.push(...(data?.query?.categorymembers || []));
    cmcontinue = data?.continue?.cmcontinue || null;
    if (cmcontinue) await sleep(BASE_DELAY_MS);
  } while (cmcontinue);
  return files;
}

async function enrichBatch(titles) {
  const data = await apiGet({
    action: 'query',
    prop: 'imageinfo|revisions',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: String(THUMB_WIDTH),
    rvprop: 'content',
    rvslots: 'main',
    titles: titles.join('|'),
  });

  const pages = data?.query?.pages || [];
  return pages.map(page => {
    const info = page.imageinfo?.[0] || {};
    const ext = info.extmetadata || {};
    const wikitext = page.revisions?.[0]?.slots?.main?.content || '';
    const qMatch = wikitext.match(/\|\s*wikidata\s*=\s*(Q\d+)/i);

    return {
      pageid: page.pageid ?? null,
      title: page.title || null,
      url: info.url || null,
      thumburl: info.thumburl || null,
      descriptionurl: info.descriptionurl || null,
      width: info.width ?? null,
      height: info.height ?? null,
      mime: info.mime || null,
      wikidataQid: qMatch ? qMatch[1].toUpperCase() : null,
      wikitext,
      extDescription: stripHtml(ext.ImageDescription?.value),
      extDate: stripHtml(ext.DateTimeOriginal?.value),
      extCredit: stripHtml(ext.Credit?.value),
      extCategories: stripHtml(ext.Categories?.value),
      extLicense: stripHtml(ext.LicenseShortName?.value),
    };
  });
}

async function fetchWikidataEntities(ids) {
  const entities = {};
  const unique = [...new Set(ids.filter(Boolean))];
  for (const batch of chunk(unique, BATCH_SIZE)) {
    const data = await fetchJsonWithRetry(WIKIDATA_API_URL, {
      action: 'wbgetentities',
      ids: batch.join('|'),
      props: 'labels|claims',
      languages: 'es|en|de',
    });
    Object.assign(entities, data?.entities || {});
    if (batch.length === BATCH_SIZE) await sleep(500);
  }
  return entities;
}

function getLabel(entity) {
  if (!entity?.labels) return null;
  return entity.labels.es?.value || entity.labels.en?.value || entity.labels.de?.value || null;
}

function getClaimIds(entity, prop) {
  return (entity?.claims?.[prop] || [])
    .map(c => c?.mainsnak?.datavalue?.value?.id)
    .filter(Boolean);
}

function formatWikidataYear(timeVal) {
  const m = timeVal?.time?.match(/^([+-]?\d+)-/);
  if (!m) return null;
  const yr = parseInt(m[1], 10);
  if (Number.isNaN(yr) || yr === 0) return null;
  return yr < 0 ? `${Math.abs(yr)} a. C.` : `${yr} d. C.`;
}

function extractFecha(entity) {
  const claims = entity?.claims?.P571;
  if (!claims?.length) return null;
  const claim = claims.find(c => c?.rank === 'preferred') || claims[0];
  const start = formatWikidataYear(claim?.qualifiers?.P1319?.[0]?.datavalue?.value);
  const end = formatWikidataYear(claim?.qualifiers?.P1326?.[0]?.datavalue?.value);
  if (start && end) return `${start} – ${end}`;
  if (start) return `Desde ${start}`;
  if (end) return `Hasta ${end}`;
  return formatWikidataYear(claim?.mainsnak?.datavalue?.value);
}

function extractDimensions(entity) {
  const defs = [
    ['P2048', 'Alto'],
    ['P2049', 'Ancho'],
    ['P2043', 'Largo'],
    ['P2386', 'Diámetro'],
    ['P2610', 'Grosor'],
  ];
  const parts = [];
  for (const [prop, label] of defs) {
    const val = entity?.claims?.[prop]?.[0]?.mainsnak?.datavalue?.value;
    if (!val?.amount) continue;
    const num = parseFloat(val.amount);
    if (Number.isNaN(num)) continue;
    const unit = UNIT_MAP[val.unit?.split('/').pop()];
    if (!unit) continue;
    parts.push(`${label}: ${num} ${unit}`);
  }
  return parts.length ? parts.join(', ') : null;
}

async function enrichWithWikidata(items) {
  const qids = items.map(i => i.wikidataQid).filter(Boolean);
  if (!qids.length) return items;

  const artworkEntities = await fetchWikidataEntities(qids);
  const refIds = new Set();
  for (const qid of qids) {
    const ent = artworkEntities[qid];
    if (!ent) continue;
    for (const p of ['P1071', 'P2596', 'P31', 'P186', 'P2079']) {
      for (const id of getClaimIds(ent, p)) refIds.add(id);
    }
  }

  const refEntities = await fetchWikidataEntities([...refIds]);

  return items.map(item => {
    const ent = item.wikidataQid ? artworkEntities[item.wikidataQid] : null;
    if (!ent) return item;

    const placeIds = getClaimIds(ent, 'P1071');
    const placeLabels = placeIds.map(id => getLabel(refEntities[id])).filter(Boolean);
    const lugar_origen = placeLabels.length ? [...new Set(placeLabels)].join(', ') : null;

    let lat = null, lon = null;
    const placeCandidates = placeIds
      .map(id => {
        const pe = refEntities[id];
        const coord = pe?.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
        const isCountry = getClaimIds(pe, 'P31').includes('Q6256');
        return coord ? { lat: coord.latitude, lon: coord.longitude, isCountry } : null;
      })
      .filter(Boolean);
    const chosen = placeCandidates.find(c => !c.isCountry) || placeCandidates[0];
    if (chosen) {
      lat = chosen.lat;
      lon = chosen.lon;
    }

    const cultura = getClaimIds(ent, 'P2596').map(id => getLabel(refEntities[id])).filter(Boolean);
    const tipos = getClaimIds(ent, 'P31').map(id => getLabel(refEntities[id])).filter(Boolean);
    const materiales = [
      ...getClaimIds(ent, 'P186').map(id => getLabel(refEntities[id])),
      ...getClaimIds(ent, 'P2079').map(id => getLabel(refEntities[id])),
    ].filter(Boolean);
    const url_objeto = ent?.claims?.P973?.[0]?.mainsnak?.datavalue?.value || null;

    return {
      ...item,
      lugar_origen,
      lat,
      lon,
      estilo_cultura: cultura.length ? cultura.join(', ') : null,
      tipo_objeto: tipos.length ? tipos[0] : null,
      material_tecnica: materiales.length ? [...new Set(materiales)].join(', ') : null,
      fecha: extractFecha(ent),
      dimensiones: extractDimensions(ent),
      url_objeto,
    };
  });
}

function applyCommonsFallbacks(items) {
  return items.map(item => {
    const textBlob = [item.title, item.extDescription, item.extCategories].filter(Boolean).join(' ');
    const wtInv = extractWikitextField(item.wikitext, ['accession number', 'inventory number']);
    const wtDate = extractWikitextField(item.wikitext, ['date']);
    const wtMedium = extractWikitextField(item.wikitext, ['medium']);
    const wtDim = extractWikitextField(item.wikitext, ['dimensions']);

    const lugar_origen = item.lugar_origen || matchFirst(textBlob, PLACE_RULES);
    const estilo_cultura = item.estilo_cultura || matchFirst(textBlob, CULTURE_RULES);
    const tipo_objeto = item.tipo_objeto || matchFirst(textBlob, TYPE_RULES);
    const material_tecnica = item.material_tecnica || wtMedium || matchAll(textBlob, MATERIAL_RULES);
    const fecha = item.fecha || item.extDate || wtDate || null;
    const dimensiones = item.dimensiones || wtDim || null;
    const url_objeto = item.url_objeto || item.descriptionurl || null;
    const creditos = item.extCredit || null;
    const otras_denominaciones = item.extDescription || null;

    let lat = item.lat ?? null;
    let lon = item.lon ?? null;
    if (lat == null || lon == null) {
      const coords = getCoordinatesForRegion(lugar_origen, estilo_cultura);
      if (Array.isArray(coords) && coords.length === 2) {
        lon = coords[0];
        lat = coords[1];
      }
    }

    return {
      ...item,
      wikitextInventory: wtInv,
      lugar_origen: trunc(lugar_origen, 250),
      estilo_cultura: trunc(estilo_cultura, 250),
      tipo_objeto: trunc(tipo_objeto, 250),
      material_tecnica,
      fecha: trunc(fecha, 250),
      dimensiones: trunc(dimensiones, 500),
      url_objeto: trunc(url_objeto, 500),
      creditos: trunc(creditos, 500),
      otras_denominaciones,
      lat,
      lon,
    };
  });
}

function parseInventory(title, wikitextInventory = null) {
  if (wikitextInventory) return trunc(wikitextInventory, 100);
  if (!title) return null;
  const m = title.match(/Inv\.Nr\.?-(\d{4}\.\d+(?:\.\d+)*)/i);
  return m ? m[1] : null;
}

function legacyGeneratedTitle(title) {
  if (!title) return 'Sin título';
  let t = title.replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '');
  return t.replace(/_/g, ' ').trim() || 'Sin título';
}

function isLegacyGeneratedTitle(existingTitle, commonsTitle) {
  return Boolean(existingTitle) && existingTitle === legacyGeneratedTitle(commonsTitle);
}

function cleanTitle(title) {
  if (!title) return 'Sin título';
  let t = title.replace(/^File:/i, '').replace(/\.[a-z]{2,5}$/i, '');
  t = t.replace(/^(?:(?:museum[-_\s]+rietberg)(?:[-_\s]+(?:zürich|zurich))?[-_\s]*)+/i, '');
  t = t.replace(/(?:^|[-_\s])inv\.?\s*nr\.?[-_\s]*\d{4}(?:\.\d+)+(?:[-_\s]*)/ig, ' ');
  t = t.replace(/(?:^|[-_\s])\d{4}(?:\.\d+)+(?:$|[-_\s])/g, ' ');
  t = t.replace(/[-_\s]+BMA$/i, '').replace(/\s*\(cropped\)/i, '');
  t = t.replace(/([a-z])([A-Z])/g, '$1 $2');
  return trunc(t.replace(/[-_–—]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Sin título', 500);
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function ensureCollection(category) {
  const slug = category
    .replace(/^Category:/i, '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

  const { rows } = await db.query(
    `INSERT INTO colecciones (nombre, categoria_commons, slug)
     VALUES ($1, $2, $3)
     ON CONFLICT (categoria_commons) DO UPDATE
       SET nombre = EXCLUDED.nombre, slug = EXCLUDED.slug, updated_at = now()
     RETURNING id`,
    [category.replace(/^Category:/i, ''), category, slug]
  );
  return rows[0].id;
}

async function saveObject(pool, coleccionId, item) {
  const inventario = parseInventory(item.title, item.wikitextInventory);
  const sourceTag = item.wikidataQid ? 'wikidata' : 'commons';
  const client = await pool.connect();
  let inTransaction = false;
  try {
    await client.query('BEGIN');
    inTransaction = true;

    const { rows } = await client.query(
      `SELECT id, coleccion_id, commons_title, numero_inventario, titulo
       FROM objetos
       WHERE commons_title = $1
          OR ($2::varchar IS NOT NULL
              AND coleccion_id = $3
              AND numero_inventario = $2)
       FOR UPDATE`,
      [item.title, inventario, coleccionId]
    );
    const byTitle = rows.find(row => row.commons_title === item.title);
    const byInventory = inventario
      ? rows.find(row => row.numero_inventario === inventario && row.coleccion_id === coleccionId)
      : null;

    if (byTitle && byInventory && byTitle.id !== byInventory.id) {
      throw new Error(`El título Commons y el inventario ${inventario} apuntan a objetos distintos`);
    }

    const existing = byTitle || byInventory;
    if (existing?.commons_title && existing.commons_title !== item.title) {
      throw new Error(`El inventario ${inventario} ya está asociado a ${existing.commons_title}`);
    }

    const title = cleanTitle(item.title);
    const repairLegacyTitle = isLegacyGeneratedTitle(existing?.titulo, item.title);

    if (!existing) {
      await client.query(
        `INSERT INTO objetos (
           coleccion_id, commons_title, commons_pageid, thumb_url,
           imagen_url, numero_inventario, titulo, dimensiones,
           image_width, image_height, mime, lugar_origen, estilo_cultura,
           fecha, tipo_objeto, material_tecnica, url_objeto, lat, lon,
           creditos, otras_denominaciones,
           estilo_cultura_source, lugar_origen_source
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
        [
          coleccionId,
          item.title,
          item.pageid ?? null,
          item.thumburl ?? null,
          item.url ?? null,
          inventario,
          title,
          item.dimensiones ?? null,
          item.width ?? null,
          item.height ?? null,
          item.mime ?? null,
          item.lugar_origen ?? null,
          item.estilo_cultura ?? null,
          item.fecha ?? null,
          item.tipo_objeto ?? null,
          item.material_tecnica ?? null,
          item.url_objeto ?? null,
          item.lat ?? null,
          item.lon ?? null,
          item.creditos ?? null,
          item.otras_denominaciones ?? null,
          sourceTag,
          sourceTag,
        ]
      );
      await client.query('COMMIT');
      inTransaction = false;
      return 'inserted';
    }

    const { rowCount } = await client.query(
      `UPDATE objetos SET
         commons_title = COALESCE(commons_title, $2::text),
         titulo = CASE WHEN $3::boolean THEN $8::varchar ELSE titulo END,
         commons_pageid = COALESCE($4::integer, commons_pageid),
         thumb_url = COALESCE($5::text, thumb_url),
         imagen_url = COALESCE($6::text, imagen_url),
         numero_inventario = COALESCE(numero_inventario, $7::varchar),
         image_width = COALESCE($9::integer, image_width),
         image_height = COALESCE($10::integer, image_height),
         mime = COALESCE($11::text, mime),
         dimensiones = COALESCE($12::varchar, dimensiones),
         lugar_origen = CASE WHEN lugar_origen_source <> 'legacy' THEN $13::varchar ELSE lugar_origen END,
         estilo_cultura = CASE WHEN estilo_cultura_source <> 'legacy' THEN $14::varchar ELSE estilo_cultura END,
         fecha = COALESCE($15::varchar, fecha),
         tipo_objeto = COALESCE($16::varchar, tipo_objeto),
         material_tecnica = COALESCE($17::text, material_tecnica),
         url_objeto = COALESCE($18::text, url_objeto),
         lat = COALESCE($19::double precision, lat),
         lon = COALESCE($20::double precision, lon),
         creditos = COALESCE(creditos, $21::varchar),
         otras_denominaciones = COALESCE(otras_denominaciones, $22::text)
       WHERE id = $1 AND (
         commons_title IS DISTINCT FROM $2::text
         OR ($3::boolean AND titulo IS DISTINCT FROM $8::varchar)
         OR ($4::integer IS NOT NULL AND commons_pageid IS DISTINCT FROM $4::integer)
         OR ($5::text IS NOT NULL AND thumb_url IS DISTINCT FROM $5::text)
         OR ($6::text IS NOT NULL AND imagen_url IS DISTINCT FROM $6::text)
         OR (numero_inventario IS NULL AND $7::varchar IS NOT NULL)
         OR ($9::integer IS NOT NULL AND image_width IS DISTINCT FROM $9::integer)
         OR ($10::integer IS NOT NULL AND image_height IS DISTINCT FROM $10::integer)
         OR ($11::text IS NOT NULL AND mime IS DISTINCT FROM $11::text)
         OR ($12::varchar IS NOT NULL AND dimensiones IS DISTINCT FROM $12::varchar)
         OR (lugar_origen_source <> 'legacy' AND lugar_origen IS DISTINCT FROM $13::varchar)
         OR (estilo_cultura_source <> 'legacy' AND estilo_cultura IS DISTINCT FROM $14::varchar)
         OR ($15::varchar IS NOT NULL AND fecha IS DISTINCT FROM $15::varchar)
         OR ($16::varchar IS NOT NULL AND tipo_objeto IS DISTINCT FROM $16::varchar)
         OR ($17::text IS NOT NULL AND material_tecnica IS DISTINCT FROM $17::text)
         OR ($18::text IS NOT NULL AND url_objeto IS DISTINCT FROM $18::text)
         OR ($19::double precision IS NOT NULL AND lat IS DISTINCT FROM $19::double precision)
         OR ($20::double precision IS NOT NULL AND lon IS DISTINCT FROM $20::double precision)
         OR (creditos IS NULL AND $21::varchar IS NOT NULL)
         OR (otras_denominaciones IS NULL AND $22::text IS NOT NULL)
       )
       RETURNING id`,
      [
        existing.id,
        item.title,
        repairLegacyTitle,
        item.pageid ?? null,
        item.thumburl ?? null,
        item.url ?? null,
        inventario,
        title,
        item.width ?? null,
        item.height ?? null,
        item.mime ?? null,
        item.dimensiones ?? null,
        item.lugar_origen ?? null,
        item.estilo_cultura ?? null,
        item.fecha ?? null,
        item.tipo_objeto ?? null,
        item.material_tecnica ?? null,
        item.url_objeto ?? null,
        item.lat ?? null,
        item.lon ?? null,
        item.creditos ?? null,
        item.otras_denominaciones ?? null,
      ]
    );

    await client.query('COMMIT');
    inTransaction = false;
    return rowCount ? 'updated' : 'unchanged';
  } catch (err) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        err.message += ` (también falló ROLLBACK: ${rollbackError.message})`;
      }
    }
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const { category, dryRun, limit } = parseArgs(process.argv);

  console.log(`\nSincronizando colección Commons: ${category}`);
  if (dryRun) console.log('(dry-run: no se escribirá en la BD)');

  console.log('\n1/3 Listando archivos...');
  let files = await listCategoryFiles(category);
  console.log(`  ${files.length} archivos encontrados.`);
  if (limit) files = files.slice(0, limit);

  console.log('\n2/3 Enriqueciendo con imageinfo + extmetadata...');
  const enriched = [];
  const batches = chunk(files.map(f => f.title), BATCH_SIZE);
  for (let i = 0; i < batches.length; i++) {
    const batch = await enrichBatch(batches[i]);
    enriched.push(...batch);
    console.log(`  lote ${i + 1}/${batches.length}: ${batch.length} piezas`);
    if (i < batches.length - 1) await sleep(BASE_DELAY_MS);
  }

  const rawWithImage = enriched.filter(e => e.url);
  console.log(`  ${rawWithImage.length}/${enriched.length} con imagen disponible.`);

  console.log('\n2b/3 Enriqueciendo desde Wikidata + fallbacks de Commons...');
  const fromWikidata = await enrichWithWikidata(rawWithImage);
  const withImage = applyCommonsFallbacks(fromWikidata);
  const conLugar = withImage.filter(e => e.lugar_origen).length;
  const conCultura = withImage.filter(e => e.estilo_cultura).length;
  const conCoords = withImage.filter(e => e.lat != null && e.lon != null).length;
  console.log(`  lugar=${conLugar}/${withImage.length}, cultura=${conCultura}/${withImage.length}, coords=${conCoords}/${withImage.length}`);

  if (dryRun) {
    console.log('\n3/3 Dry-run terminado. Muestra:');
    withImage.slice(0, 15).forEach(e => {
      console.log(`  - ${cleanTitle(e.title)} | lugar=${e.lugar_origen || 'N/A'} | cultura=${e.estilo_cultura || 'N/A'} | tipo=${e.tipo_objeto || 'N/A'} | fecha=${e.fecha || 'N/A'}`);
    });
    process.exit(0);
  }

  console.log('\n3/3 Guardando en Supabase...');
  const counts = { inserted: 0, updated: 0, unchanged: 0, failed: 0 };
  try {
    const coleccionId = await ensureCollection(category);
    console.log(`  colección id=${coleccionId}`);
    for (const item of withImage) {
      try {
        counts[await saveObject(db, coleccionId, item)]++;
      } catch (err) {
        counts.failed++;
        console.warn(`  ⚠️ ${item.title}: ${err.message}`);
      }
    }
  } catch (err) {
    counts.failed = withImage.length;
    console.error(`  ❌ Error preparando colección: ${err.message}`);
  }

  console.log(
    `\nResultado: ${counts.inserted} insertadas, ${counts.updated} actualizadas, ` +
    `${counts.unchanged} sin cambios, ${counts.failed} fallidas.`
  );
  if (counts.failed) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .catch(err => {
      console.error('\nError:', err.message);
      process.exitCode = 1;
    })
    .finally(() => db.end());
}

module.exports = {
  BATCH_SIZE,
  chunk,
  cleanTitle,
  enrichBatch,
  extractDimensions,
  extractFecha,
  fetchWikidataEntities,
  getClaimIds,
  getLabel,
  isLegacyGeneratedTitle,
  legacyGeneratedTitle,
  parseInventory,
  saveObject,
};
