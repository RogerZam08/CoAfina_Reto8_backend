'use strict';

require('dotenv').config({ quiet: true });

const db = require('../config/db');
const { mapRowToArtwork } = require('../lib/artwork-mapper');
const { repairWikimediaUrl, toWikimediaThumbUrl } = require('../lib/wikimedia-url');

const COMMONS_API_URL = 'https://commons.wikimedia.org/w/api.php';
const MCHAP_CATEGORY = 'Category:Museo_Chileno_de_Arte_Precolombino';

const COLLECTION_META = {
  slug: 'museo-chileno-de-arte-precolombino',
  categoria_commons: MCHAP_CATEGORY,
  nombre: 'Museo Chileno de Arte Precolombino',
  ingestion_channel: 'commons_only',
  theme_slug: 'arte-precolombino',
  city: 'Santiago',
  country: 'Chile',
  dataset_url: 'https://commons.wikimedia.org/wiki/Category:Museo_Chileno_de_Arte_Precolombino',
  dataset_format: 'MediaWiki JSON API (imageinfo + extmetadata)',
  dataset_size_approx: '15 piezas precolombinas verificadas (de 64 archivos en categoría Commons), ~35 KB metadatos',
  dataset_description:
    'Colección latinoamericana del Museo Chileno de Arte Precolombino (Santiago, Chile) documentada en Wikimedia Commons bajo licencias CC BY-SA.',
  license: 'CC BY-SA 4.0 / CC BY-SA 3.0',
};

// Metadatos de la ficha Commons de cada fotografía (29-nov-2026).
const MCHAP_CURATED_META = {
  "File:Cherimoya bottle Cupisnique pre-columbian santiago.JPG": {
    "titulo": "Botella con chirimoyas",
    "cultura": "Cupisnique"
  },
  "File:Xipe Totec from Chilean Museum of Pre-Columbian Art.JPG": {
    "titulo": "Estatua cerámica de Xipe Tótec",
    "cultura": "Tolteca",
    "fecha": "900–1200 d. C."
  },
  "File:Capulí contortionist Santiago.jpg": {
    "titulo": "Escultura cerámica de contorsionista",
    "cultura": "Capulí",
    "fecha": "800–1500 d. C."
  },
  "File:Vaso trípode, con personajes, cerámica, cultura Maya-Ulúa (Honduras), Museo Chileno de Arte Precolombino, Santiago, Chile.jpg": {
    "titulo": "Vaso trípode con personajes",
    "cultura": "Maya-Ulúa",
    "inventario": "0414",
    "lugar": "Oeste de Honduras"
  },
  "File:Joyas precolombinas Spondylus.jpg": {
    "titulo": "Adornos de concha Spondylus"
  },
  "File:Miroir Anthracite Precolombien.jpg": {
    "titulo": "Espejo de antracita",
    "cultura": "Chavín"
  },
  "File:Coati Cultura Chorrera 01.jpg": {
    "titulo": "Botella escultórica de coatí",
    "cultura": "Chorrera"
  },
  "File:Jarro pato.jpg": {
    "titulo": "Jarro pato",
    "cultura": "Diaguita"
  },
  "File:Santiago museo de arte precolombino chemamull mapuche.jpg": {
    "titulo": "Chemamüll de madera",
    "cultura": "Mapuche"
  },
  "File:Cerámica estilo El Vergel Museo Arte Precolombino 01.jpg": {
    "titulo": "Cerámica estilo El Vergel",
    "cultura": "El Vergel"
  },
  "File:Cerámica estilo Gorbea Museo Arte Precolombino 01.jpg": {
    "titulo": "Cerámica estilo Gorbea",
    "cultura": "Gorbea"
  },
  "File:Litos geométricos Museo Arte Precolombino 01.jpg": {
    "titulo": "Litos geométricos"
  },
  "File:Colección piedras clava Museo Arte Precolombino 01.jpg": {
    "titulo": "Colección de piedras clava",
    "cultura": "Mapuche"
  },
  "File:Colección cerámica Inca Diaguita Museo Arte Precolombino 01.jpg": {
    "titulo": "Colección de cerámica Inca-Diaguita",
    "cultura": "Inca-Diaguita"
  },
  "File:Quipu Museo Arte Precolombino.jpg": {
    "titulo": "Quipu"
  }
};
const MCHAP_CURATED_TITLES = Object.keys(MCHAP_CURATED_META);
const FALLBACK_MCHAP_PAGES = [
  {
    "pageid": 8965153,
    "title": "File:Cherimoya bottle Cupisnique pre-columbian santiago.JPG",
    "url": "https://upload.wikimedia.org/wikipedia/commons/7/78/Cherimoya_bottle_Cupisnique_pre-columbian_santiago.JPG?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 3.0",
    "artist": "Bkwillwm",
    "description": "Cherimoya bottle from the Cupisnique culture. Pre-Columbian Art Museum in Santiago, Chile."
  },
  {
    "pageid": 8965212,
    "title": "File:Xipe Totec from Chilean Museum of Pre-Columbian Art.JPG",
    "url": "https://upload.wikimedia.org/wikipedia/commons/d/de/Xipe_Totec_from_Chilean_Museum_of_Pre-Columbian_Art.JPG?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 3.0",
    "artist": "Bkwillwm",
    "description": "Toltec ceramic statue of Xipe Totec, the flayed-skin god.  In the Chilean Museum of Pre-Columbian Art. c. 900 to 1200 CE"
  },
  {
    "pageid": 8965420,
    "title": "File:Capulí contortionist Santiago.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/b/b7/Capul%C3%AD_contortionist_Santiago.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 3.0",
    "artist": "Bkwillwm",
    "description": "A Capulí ceramic sculpture of a contortionist in the Chilean Pre-Columbian Art Museum in Santiago. 800 to 1500 AD. #2111."
  },
  {
    "pageid": 49625497,
    "title": "File:Vaso trípode, con personajes, cerámica, cultura Maya-Ulúa (Honduras), Museo Chileno de Arte Precolombino, Santiago, Chile.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/7/75/Vaso_tr%C3%ADpode%2C_con_personajes%2C_cer%C3%A1mica%2C_cultura_Maya-Ul%C3%BAa_%28Honduras%29%2C_Museo_Chileno_de_Arte_Precolombino%2C_Santiago%2C_Chile.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "CARLOS TEIXIDOR CADENAS",
    "description": "En territorios cercanos a la frontera maya, al oeste de Honduras, entre los años 600 y 900 d. C., se desarrolló una alfarería con influencia maya. Este vaso trípode está inventariado con el número 0414 en el Museo Chileno de Arte Precolombino, en la ciudad de Santiago de Chile."
  },
  {
    "pageid": 64396145,
    "title": "File:Joyas precolombinas Spondylus.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/9/92/Joyas_precolombinas_Spondylus.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Awkiku",
    "description": "Ornements précolombiens (collier, boucles d'oreilles) faits de spondyles, avec deux coquillages de ce genre (Spondylus). Eposition permanente du Musée chilien d'art précolombien (Santiago du Chili)"
  },
  {
    "pageid": 64396246,
    "title": "File:Miroir Anthracite Precolombien.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/2/2b/Miroir_Anthracite_Precolombien.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Awkiku",
    "description": "Miroir précolombien en Anthracite. Culture Chavin (1000AJC-400AJC). Exposition permanente du Musée d'art précolombien de Santiago du Chili."
  },
  {
    "pageid": 64396377,
    "title": "File:Coati Cultura Chorrera 01.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/3/3d/Coati_Cultura_Chorrera_01.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Awkiku",
    "description": "Bouteille (culture Chorrera) représentant un coati. Céramique modelée, peinte et polie. Exposée au Musée chilien d'art précolombien."
  },
  {
    "pageid": 79242034,
    "title": "File:Jarro pato.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/c/c7/Jarro_pato.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Warko",
    "description": "Jarro pato, vasija de cerámica de la cultura diaguita, en el Museo Chileno de Arte Precolombino, Santiago de Chile (Ficha)."
  },
  {
    "pageid": 93192695,
    "title": "File:Santiago museo de arte precolombino chemamull mapuche.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/7/71/Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Velvet",
    "description": "Chemamüll, statues de bois de culture Mapuche"
  },
  {
    "pageid": 157388865,
    "title": "File:Cerámica estilo El Vergel Museo Arte Precolombino 01.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/b/bf/Cer%C3%A1mica_estilo_El_Vergel_Museo_Arte_Precolombino_01.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Yastay",
    "description": "Cerámica estilo El Vergel Museo Arte Precolombino"
  },
  {
    "pageid": 157388950,
    "title": "File:Cerámica estilo Gorbea Museo Arte Precolombino 01.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/5/5b/Cer%C3%A1mica_estilo_Gorbea_Museo_Arte_Precolombino_01.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Yastay",
    "description": "Cerámica estilo Gorbea con incorporación de loza. Museo chileno de Arte Precolombino"
  },
  {
    "pageid": 157389008,
    "title": "File:Litos geométricos Museo Arte Precolombino 01.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/3/3b/Litos_geom%C3%A9tricos_Museo_Arte_Precolombino_01.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Yastay",
    "description": "Litos geométricos Museo chileno de Arte Precolombino"
  },
  {
    "pageid": 157389135,
    "title": "File:Colección piedras clava Museo Arte Precolombino 01.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/b/b8/Colecci%C3%B3n_piedras_clava_Museo_Arte_Precolombino_01.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Yastay",
    "description": "Colección piedras clava mapuche en el Museo chileno de Arte Precolombino"
  },
  {
    "pageid": 157389256,
    "title": "File:Colección cerámica Inca Diaguita Museo Arte Precolombino 01.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/8/8f/Colecci%C3%B3n_cer%C3%A1mica_Inca_Diaguita_Museo_Arte_Precolombino_01.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Yastay",
    "description": "Colección cerámica Inca Diaguita Museo chileno de Arte Precolombino"
  },
  {
    "pageid": 157389315,
    "title": "File:Quipu Museo Arte Precolombino.jpg",
    "url": "https://upload.wikimedia.org/wikipedia/commons/f/f9/Quipu_Museo_Arte_Precolombino.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original",
    "license": "CC BY-SA 4.0",
    "artist": "Yastay",
    "description": "Quipu Museo chileno de Arte Precolombino"
  }
];

function stripHtml(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPreColumbianMchapFile(title, description = '') {
  const combined = `${title || ''} ${description || ''}`;
  if (
    /defense\.gov|interior\s+del\s+museo|facade|fachada|edificio|hall\b|reception|ceremony|secretary|delegat|modern\s+replica|reproducci[oó]n\s+moderna/i.test(
      combined
    )
  ) {
    return false;
  }
  return MCHAP_CURATED_TITLES.includes(title);
}

function mapMchapPage(page) {
  if (!page || !page.title) return null;
  const ii = page.imageinfo?.[0] || {};
  const ext = ii.extmetadata || {};
  const desc = stripHtml(ext.ImageDescription?.value || page.description || '');
  if (!isPreColumbianMchapFile(page.title, desc)) return null;

  const meta = MCHAP_CURATED_META[page.title] || {};
  const fullUrl = repairWikimediaUrl(ii.url || page.url || '');
  if (!fullUrl) return null;
  const thumbUrl = repairWikimediaUrl(ii.thumburl || '') || toWikimediaThumbUrl(fullUrl, 500) || fullUrl;

  const pageId = Number(page.pageid);
  if (!Number.isSafeInteger(pageId) || pageId < 1) return null;
  const artist = stripHtml(ext.Artist?.value || page.artist || '');
  const license = stripHtml(ext.LicenseShortName?.value || page.license || '');
  if (!license) return null;
  const commonsUrl =
    ii.descriptionurl ||
    `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_')).replace(/%3A/gi, ':')}`;

  return {
    external_id: `mchap-${pageId}`,
    numero_inventario: meta.inventario || null,
    titulo: meta.titulo || page.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, ''),
    titulo_es: meta.titulo || page.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, ''),
    title_original: meta.titulo,
    title_original_lang: meta.title_original_lang || 'es',
    autor: artist ? artist.slice(0, 250) : null,
    lugar_origen: meta.lugar || null,
    estilo_cultura: meta.cultura || null,
    fecha: meta.fecha || null,
    date_start: typeof meta.date_start === 'number' ? meta.date_start : null,
    date_end: typeof meta.date_end === 'number' ? meta.date_end : null,
    tipo_objeto: meta.tipo || 'Objeto arqueológico',
    material_tecnica: meta.material || 'Material no especificado',
    dimensiones: meta.dimensiones || 'No publicadas en ficha Commons',
    creditos: artist
      ? `Fotografía: ${artist} · Museo Chileno de Arte Precolombino (Santiago, Chile)`.slice(0, 500)
      : 'Museo Chileno de Arte Precolombino (Santiago, Chile)',
    otras_denominaciones: desc || null,
    url_objeto: commonsUrl,
    commons_title: page.title,
    commons_pageid: pageId,
    commons_url: commonsUrl,
    imagen_url: fullUrl,
    thumb_url: thumbUrl,
    image_width: ii.width || page.width || null,
    image_height: ii.height || page.height || null,
    mime: ii.mime || 'image/jpeg',
    lat: null,
    lon: null,
    license,
    wikidata_qid: null,
    is_precolumbian: true,
    featured: Boolean(meta.featured),
    ingestion_channel: 'commons_only',
    coleccion_slug: COLLECTION_META.slug,
    coleccion_nombre: COLLECTION_META.nombre,
  };
}

function buildFallbackMchap(limit = MCHAP_CURATED_TITLES.length) {
  return FALLBACK_MCHAP_PAGES.slice(0, limit)
    .map((p) => {
      const row = mapMchapPage(p);
      return row ? mapRowToArtwork(row) : null;
    })
    .filter(Boolean);
}

async function fetchMchapArtworks({ limit = 15, fetchImpl = fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const catParams = new URLSearchParams({
      action: 'query',
      list: 'categorymembers',
      cmtitle: MCHAP_CATEGORY,
      cmtype: 'file',
      cmlimit: '100',
      format: 'json',
      formatversion: '2',
    });
    const catResp = await fetchImpl(`${COMMONS_API_URL}?${catParams}`, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'AMATOHTLI-sync-mchap/1.0 (coafina2026)', Accept: 'application/json' },
    });
    if (!catResp.ok) throw new Error(`HTTP ${catResp.status} desde Wikimedia Commons categoría MCHAP`);
    const catData = await catResp.json();
    const members = Array.isArray(catData?.query?.categorymembers) ? catData.query.categorymembers : [];
    const curatedSet = new Set(members.map((m) => m.title));
    const orderedTitles = MCHAP_CURATED_TITLES.filter((t) => curatedSet.has(t)).slice(0, limit);
    if (orderedTitles.length === 0) return [];

    const infoParams = new URLSearchParams({
      action: 'query',
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: '800',
      titles: orderedTitles.join('|'),
      format: 'json',
      formatversion: '2',
    });
    const infoResp = await fetchImpl(`${COMMONS_API_URL}?${infoParams}`, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'AMATOHTLI-sync-mchap/1.0 (coafina2026)', Accept: 'application/json' },
    });
    if (!infoResp.ok) throw new Error(`HTTP ${infoResp.status} desde Wikimedia Commons imageinfo MCHAP`);
    const infoData = await infoResp.json();
    const pagesByTitle = new Map((infoData?.query?.pages || []).map((p) => [p.title, p]));

    return orderedTitles
      .map((title) => mapMchapPage(pagesByTitle.get(title)))
      .filter(Boolean);
  } finally {
    clearTimeout(timer);
  }
}

async function ensureMchapCollection(pool = db) {
  const existing = await pool.query(
    `SELECT id FROM colecciones WHERE slug ILIKE '%chileno%' OR slug ILIKE '%mchap%' ORDER BY id LIMIT 1`
  );
  if (existing.rows.length > 0) {
    const colId = existing.rows[0].id;
    await pool.query(
      `UPDATE colecciones SET
         nombre = $2,
         categoria_commons = $3,
         slug = $4,
         ingestion_channel = $5,
         theme_slug = $6,
         city = $7,
         country = $8,
         dataset_url = $9,
         dataset_format = $10,
         dataset_size_approx = $11,
         dataset_description = $12,
         license = $13,
         updated_at = now()
       WHERE id = $1`,
      [
        colId,
        COLLECTION_META.nombre,
        COLLECTION_META.categoria_commons,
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
    return colId;
  }

  const { rows } = await pool.query(
    `INSERT INTO colecciones (
       nombre, categoria_commons, slug, ingestion_channel, theme_slug,
       city, country, dataset_url, dataset_format, dataset_size_approx, dataset_description, license
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING id`,
    [
      COLLECTION_META.nombre,
      COLLECTION_META.categoria_commons,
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

async function saveMchapArtwork(pool, coleccionId, item) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [coleccionId, item.commons_pageid]);
    const { rows } = await client.query(
      `SELECT id FROM objetos
       WHERE coleccion_id = $2 AND (commons_title = $1 OR numero_inventario = $3 OR external_id = $4)
       FOR UPDATE`,
      [item.commons_title, coleccionId, item.numero_inventario, item.external_id]
    );

    if (rows.length === 0) {
      await client.query(
        `INSERT INTO objetos (
           coleccion_id, url_objeto, titulo, titulo_es, autor, lugar_origen, estilo_cultura,
           fecha, tipo_objeto, material_tecnica, numero_inventario, dimensiones, creditos,
           otras_denominaciones, imagen_url, thumb_url, commons_title, commons_pageid,
           image_width, image_height, mime, lat, lon, license, is_precolumbian,
           estilo_cultura_source, lugar_origen_source, external_id, commons_url
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,'commons_curated','commons_curated',$26,$27
         )`,
        [
          coleccionId, item.url_objeto, item.titulo, item.titulo_es || item.titulo, item.autor,
          item.lugar_origen, item.estilo_cultura, item.fecha, item.tipo_objeto, item.material_tecnica,
          item.numero_inventario, item.dimensiones, item.creditos, item.otras_denominaciones,
          item.imagen_url, item.thumb_url, item.commons_title, item.commons_pageid,
          item.image_width, item.image_height, item.mime, item.lat, item.lon,
          item.license, item.is_precolumbian, item.external_id, item.commons_url,
        ]
      );
      await client.query('COMMIT');
      return 'inserted';
    }

    await client.query(
      `UPDATE objetos SET
         coleccion_id = $2, url_objeto = $3, titulo = $4, titulo_es = $5, autor = $6,
         lugar_origen = $7, estilo_cultura = $8, fecha = $9, tipo_objeto = $10,
         material_tecnica = $11, numero_inventario = $12, dimensiones = $13, creditos = $14,
         otras_denominaciones = $15, imagen_url = $16, thumb_url = $17, commons_title = $18,
         commons_pageid = $19, image_width = $20, image_height = $21, mime = $22,
         lat = $23, lon = $24, license = $25, is_precolumbian = $26, external_id = $27, commons_url = $28
       WHERE id = $1`,
      [
        rows[0].id, coleccionId, item.url_objeto, item.titulo, item.titulo_es || item.titulo,
        item.autor, item.lugar_origen, item.estilo_cultura, item.fecha, item.tipo_objeto,
        item.material_tecnica, item.numero_inventario, item.dimensiones, item.creditos,
        item.otras_denominaciones, item.imagen_url, item.thumb_url, item.commons_title,
        item.commons_pageid, item.image_width, item.image_height, item.mime,
        item.lat, item.lon, item.license, item.is_precolumbian, item.external_id, item.commons_url,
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

function parseMchapArgs(argv) {
  const out = { limit: 15, dryRun: false };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') out.dryRun = true;
    else if (argv[i] === '--limit' && argv[i + 1]) {
      out.limit = Math.max(1, Math.min(30, parseInt(argv[i + 1], 10) || 15));
      i += 1;
    }
  }
  return out;
}

async function main() {
  const args = parseMchapArgs(process.argv);
  console.log(`\nSincronizando Museo Chileno de Arte Precolombino vía Wikimedia Commons (limit=${args.limit})...`);
  const items = await fetchMchapArtworks({ limit: args.limit });
  console.log(`Piezas precolombinas verificadas de MCHAP obtenidas: ${items.length}`);

  if (args.dryRun) {
    items.forEach((item) => {
      console.log(` - [${item.numero_inventario}] ${item.titulo} | ${item.estilo_cultura} | ${item.fecha} | ${item.license}`);
    });
    return;
  }

  const colId = await ensureMchapCollection(db);
  const counts = { inserted: 0, updated: 0, failed: 0 };
  for (const item of items) {
    try {
      counts[await saveMchapArtwork(db, colId, item)] += 1;
    } catch (err) {
      counts.failed += 1;
      console.warn(`Error en ${item.commons_title}: ${err.message}`);
    }
  }
  console.log(`Resultado MCHAP: ${counts.inserted} insertadas, ${counts.updated} actualizadas, ${counts.failed} fallidas.`);
  if (counts.failed > 0) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error('Error en sync-mchap:', err.message);
      process.exitCode = 1;
    })
    .finally(() => db.endPool());
}

module.exports = {
  COLLECTION_META,
  COMMONS_API_URL,
  FALLBACK_MCHAP_PAGES,
  MCHAP_CATEGORY,
  MCHAP_CURATED_META,
  MCHAP_CURATED_TITLES,
  buildFallbackMchap,
  ensureMchapCollection,
  fetchMchapArtworks,
  isPreColumbianMchapFile,
  mapMchapPage,
  saveMchapArtwork,
};
