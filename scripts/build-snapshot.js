#!/usr/bin/env node
/**
 * Construye el snapshot offline-first (`data/catalog-snapshot.json`) combinando:
 * 1. Las 681 piezas base de Museum Rietberg desde `museo_rietberg_pg.sql`
 *    (reparando hashes MD5 Wikimedia, normalizando alemán residual, asignando QIDs y marcando Kuba 2025.336).
 * 2. Obras Precolombinas CC0 desde Cleveland Museum of Art Open Access API (`catalog_api`).
 * 3. Obras Precolombinas CC BY 3.0 de Birmingham Museum of Art desde Wikimedia Commons (`commons_only`).
 * 4. Obras Precolombinas CC BY-SA de Museo Chileno de Arte Precolombino (Santiago) vía Wikimedia Commons (`commons_only`).
 * 5. Aportes comunitarios iniciales (incluyendo lenguas originarias) para `aportes_comunitarios`.
 *
 * Uso: bun run scripts/build-snapshot.js [--offline]
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { mapRowToArtwork } = require('../lib/artwork-mapper');
const { getCoordinatesForRegion } = require('../lib/geography');
const { DEFAULT_ORIGIN_LANGUAGE_SEEDS } = require('../lib/snapshot-store');
const { repairWikimediaUrl } = require('../lib/wikimedia-url');
const { fetchClevelandArtworks, COLLECTION_META: CLEVELAND_META } = require('./sync-cleveland');
const { fetchMchapArtworks, buildFallbackMchap, COLLECTION_META: MCHAP_META } = require('./sync-mchap');

const SQL_PATH = path.resolve(__dirname, '../museo_rietberg_pg.sql');
const OUTPUT_PATH = path.resolve(__dirname, '../data/catalog-snapshot.json');

const CURATED_RIETBERG_QIDS = {
  '2025.497': 'Q140161522',
  '2025.498': 'Q140161523',
  '2025.614': 'Q140161654',
  '2025.616': 'Q140161656',
  '2025.689': 'Q140161739',
  '2025.389': 'Q140161400',
  '2025.1169': 'Q140161926',
  '2025.458': 'Q140161480',
  '2025.1172': 'Q140161929',
  '2025.343': 'Q140161350',
  '2025.1289': 'Q140162005',
  '2025.936': 'Q140161918',
  '2025.424': 'Q140161440',
};

// `ref` es un identificador interno estable (genera el `id` público); NO es un número de inventario.
// `inventario` solo se rellena cuando el museo lo publica; Commons no lo trae. Si falta, queda ausente.
const BIRMINGHAM_CURATED_META = {
  'File:Cocijo.jpg': {
    ref: 'BMA-1962-COCIJO',
    // Único inventario institucional confirmado ("Museum purchase, 1965.33", artsbma.org).
    inventario: '1965.33',
    url_museo: 'https://www.artsbma.org/collection/urn-representing-cosijo-the-god-of-rain/',
    titulo: 'Urna del dios zapoteca Cocijo',
    title_original: 'Urn representing the Zapotec god Cocijo',
    cultura: 'Zapoteca',
    lugar: 'Oaxaca, México',
    fecha: '200 a. C. – 750 d. C.',
    tipo: 'Urna funeraria',
    material: 'Barro cocido (cerámica)',
    dimensiones: '53,3 × 30,5 × 27,9 cm',
  },
  'File:Head of Old God, Huehueteotl.jpg': {
    ref: 'BMA-HUEHUETEOTL',
    titulo: 'Cabeza del Dios Viejo, Huehuetéotl',
    title_original: 'Head of Old God, Huehueteotl',
    cultura: 'Veracruz Clásico',
    lugar: 'Veracruz, México',
    fecha: '600 – 900 d. C.',
    tipo: 'Escultura cerámica',
    material: 'Barro cocido',
    dimensiones: '20,3 × 17,8 × 12,7 cm',
  },
  'File:Ceremonial Knife (Tumi).jpg': {
    ref: 'BMA-TUMI-SICAN',
    titulo: 'Cuchillo ceremonial Tumi Sicán',
    title_original: 'Sican ceremonial knife (Tumi)',
    cultura: 'Sicán (Lambayeque)',
    lugar: 'Costa Norte, Perú',
    fecha: '900 – 1100 d. C.',
    tipo: 'Cuchillo ceremonial',
    material: 'Tumbaga (aleación de oro, cobre y plata) y turquesa',
    dimensiones: '34,6 × 13,3 × 27,9 cm',
  },
  'File:Cup (Qero).jpg': {
    ref: 'BMA-QERO-INCA',
    titulo: 'Vaso ceremonial inca (Qero)',
    title_original: 'Inca Culture Cup (Qero)',
    cultura: 'Inca',
    lugar: 'Andes Centrales, Perú',
    fecha: 'Siglo XVIII (tradición inca colonial)',
    tipo: 'Vaso ceremonial',
    material: 'Madera tallada y laca andina (mopa-mopa)',
    dimensiones: '20,3 × 17,5 cm',
  },
  'File:FemaleFigure-BMA.jpg': {
    ref: 'BMA-JALISCO-FEM',
    titulo: 'Figura femenina cerámica de Jalisco',
    title_original: 'Ceramic female figure from Jalisco',
    cultura: 'Jalisco',
    lugar: 'Jalisco, México',
    fecha: '200 a. C. – 100 d. C.',
    tipo: 'Figura',
    material: 'Barro cocido',
    dimensiones: '44,5 × 35,6 × 14 cm',
  },
  'File:Quetzalcoatl-BMA.jpg': {
    ref: 'BMA-QUETZALCOATL',
    titulo: 'Escultura en piedra de Quetzalcóatl',
    title_original: 'Stone carving of Aztec deity Quetzalcoatl',
    cultura: 'Azteca (Mexica)',
    lugar: 'Altiplano Central, México',
    fecha: '1450 – 1500 d. C.',
    tipo: 'Escultura en piedra',
    material: 'Piedra tallada',
    dimensiones: '19,7 × 12,7 × 20,3 cm',
  },
  'File:Metate-BMA.jpg': {
    ref: 'BMA-METATE-NICOYA',
    titulo: 'Metate ceremonial de Nicoya',
    title_original: 'Ceremonial grinding stone (Metate), Nicoya',
    cultura: 'Nicoya',
    lugar: 'Guanacaste, Costa Rica',
    fecha: '300 – 700 d. C.',
    tipo: 'Metate ceremonial',
    material: 'Piedra volcánica tallada',
    dimensiones: 'No publicadas en ficha Commons',
  },
  'File:BowlNazca-BMA.jpg': {
    ref: 'BMA-BOWL-NAZCA',
    titulo: 'Cuenco cerámico Nazca con serpiente bicéfala',
    title_original: 'Nazca ceramic bowl with two-headed serpentine creature',
    cultura: 'Nazca',
    lugar: 'Costa Sur, Perú',
    fecha: '400 – 500 d. C.',
    tipo: 'Cuenco',
    material: 'Cerámica y engobe polícromo',
    dimensiones: 'No publicadas en ficha Commons',
  },
  'File:StandingFigureLord-BMA.jpg': {
    ref: 'BMA-JAINA-LORD',
    titulo: 'Señor maya en pie (estilo Jaina)',
    title_original: 'Standing figure of a Mayan lord, Jaina Island',
    cultura: 'Maya',
    lugar: 'Isla de Jaina, Campeche, México',
    fecha: 'c. 750 d. C.',
    tipo: 'Figura cerámica',
    material: 'Barro cocido y engobe',
    dimensiones: '22,9 cm de altura',
  },
  'File:MaskTeotihuacan-BMA.jpg': {
    ref: 'BMA-MASK-TEOTIHUACAN',
    titulo: 'Máscara lítica teotihuacana',
    title_original: 'Teotihuacan stone mask',
    cultura: 'Teotihuacán',
    lugar: 'Teotihuacán, México',
    fecha: 'c. 700 d. C.',
    tipo: 'Máscara',
    material: 'Piedra tallada y pulida',
    dimensiones: '15,2 × 17,8 × 7,6 cm',
  },
  'File:CylinderVessel-BMA.jpg': {
    ref: 'BMA-MAYA-WAYOB',
    titulo: 'Vaso cilíndrico maya con ser sobrenatural jaguar',
    title_original: 'Maya polychrome cylinder vase with jaguar supernatural being',
    cultura: 'Maya',
    lugar: 'Mesoamérica (Tierras Bajas Mayas)',
    fecha: '700 – 800 d. C.',
    tipo: 'Vasija cilíndrica',
    material: 'Cerámica con engobes polícromos',
    dimensiones: 'No publicadas en ficha Commons',
  },
  'File:VesselPiartal-BMA.jpg': {
    ref: 'BMA-PIARTAL-URN',
    titulo: 'Urna funeraria de la cultura Piartal',
    title_original: 'Piartal culture earthenware urn',
    cultura: 'Piartal',
    lugar: 'Nariño / Sur de Colombia',
    fecha: '750 – 1250 d. C.',
    tipo: 'Urna funeraria',
    material: 'Cerámica y engobe',
    dimensiones: 'No publicadas en ficha Commons',
  },
};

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

const FALLBACK_CLEVELAND_RAW = [
  {
    accession_number: '1962.32',
    title: 'Panel with Royal Woman',
    culture: ['Guatemala or Mexico, Usumacinta River region, Maya style'],
    creation_date: 'c. 795',
    creation_date_earliest: 750,
    creation_date_latest: 850,
    type: 'Sculpture',
    technique: 'limestone',
    measurements: 'Overall: 60.4 x 69.8 cm',
    creditline: 'Purchase from the J. H. Wade Fund',
    url: 'https://clevelandart.org/art/1962.32',
    images: {
      web: { url: 'https://openaccess-cdn.clevelandart.org/1962.32/1962.32_web.jpg', width: 900, height: 780 },
      print: { url: 'https://openaccess-cdn.clevelandart.org/1962.32/1962.32_print.jpg' },
    },
    tombstone: 'Panel with Royal Woman, c. 795. Guatemala or Mexico, Usumacinta River region, Maya style. Limestone.',
  },
  {
    accession_number: '1940.509',
    title: 'Forehead Ornament',
    culture: ['Peru, South Coast, Nasca'],
    creation_date: '100 BCE–700 CE',
    creation_date_earliest: -100,
    creation_date_latest: 700,
    type: 'Metalwork',
    technique: 'hammered gold alloy',
    measurements: 'Overall: 27.4 x 9.3 cm',
    creditline: 'The Norweb Collection',
    url: 'https://clevelandart.org/art/1940.509',
    images: {
      web: { url: 'https://openaccess-cdn.clevelandart.org/1940.509/1940.509_web.jpg', width: 900, height: 420 },
      print: { url: 'https://openaccess-cdn.clevelandart.org/1940.509/1940.509_print.jpg' },
    },
    tombstone: 'Forehead Ornament, 100 BCE–700 CE. Peru, South Coast, Nasca. Hammered gold alloy.',
  },
  {
    accession_number: '1990.181',
    title: 'Painted Vase with Ruler and Scribe',
    culture: ['Guatemala, Northern Petén or Mexico, southern Campeche, Maya'],
    creation_date: '600–900',
    creation_date_earliest: 600,
    creation_date_latest: 900,
    type: 'Ceramic',
    technique: 'earthenware with colored slips',
    measurements: 'Overall: 24.5 x 10.5 cm',
    creditline: 'Gift of Mr. and Mrs. James C. Gruener',
    url: 'https://clevelandart.org/art/1990.181',
    images: {
      web: { url: 'https://openaccess-cdn.clevelandart.org/1990.181/1990.181_web.jpg', width: 700, height: 900 },
      print: { url: 'https://openaccess-cdn.clevelandart.org/1990.181/1990.181_print.jpg' },
    },
    tombstone: 'Painted Vase with Ruler and Scribe, 600–900. Maya polychrome ceramic.',
  },
  {
    accession_number: '1990.180',
    title: 'Vessel with Ballplayer',
    culture: ['Mexico, Yucatán, Maya (Chocholá) style (250-900)'],
    creation_date: 'c. 600–1000',
    creation_date_earliest: 600,
    creation_date_latest: 1000,
    type: 'Ceramic',
    technique: 'earthenware, pigment',
    measurements: 'Diameter: 18.1 x 15.6 cm; Overall: 18 cm',
    creditline: 'Gift of Mr. and Mrs. James C. Gruener',
    url: 'https://clevelandart.org/art/1990.180',
    images: {
      web: { url: 'https://openaccess-cdn.clevelandart.org/1990.180/1990.180_web.jpg', width: 900, height: 780 },
      print: { url: 'https://openaccess-cdn.clevelandart.org/1990.180/1990.180_print.jpg' },
    },
    tombstone: 'Vessel with Ballplayer, c. 600–1000. Mexico, Yucatán, Maya (Chocholá) style.',
  },
  {
    accession_number: '1954.588',
    title: 'Nose Ornament',
    culture: ['Colombia, Sinú River region, Sinú style'],
    creation_date: 'c. 400–1000',
    creation_date_earliest: 400,
    creation_date_latest: 1000,
    type: 'Metalwork',
    technique: 'hammered gold',
    measurements: 'Overall: 2.1 x 4 x 1.8 cm',
    creditline: 'Gift of Mrs. Hoffman Philip',
    url: 'https://clevelandart.org/art/1954.588',
    images: {
      web: { url: 'https://openaccess-cdn.clevelandart.org/1954.588/1954.588_web.jpg', width: 900, height: 675 },
      print: { url: 'https://openaccess-cdn.clevelandart.org/1954.588/1954.588_print.jpg' },
    },
    tombstone: 'Nose Ornament, c. 400–1000. Colombia, Sinú River region.',
  },
  {
    accession_number: '1995.244',
    title: 'Spatula',
    culture: ['Caribbean, Greater Antilles, Taíno'],
    creation_date: '900–1492',
    creation_date_earliest: 900,
    creation_date_latest: 1492,
    type: 'Bone',
    technique: 'carved manatee bone',
    measurements: 'Overall: 19.1 x 3.2 x 11 cm',
    creditline: 'Gift of Brian and Florence Mahony',
    url: 'https://clevelandart.org/art/1995.244',
    images: {
      web: { url: 'https://openaccess-cdn.clevelandart.org/1995.244/1995.244_web.jpg', width: 900, height: 600 },
      print: { url: 'https://openaccess-cdn.clevelandart.org/1995.244/1995.244_print.jpg' },
    },
    tombstone: 'Spatula, 900–1492. Caribbean, Greater Antilles, Taíno. Carved manatee bone.',
  },
];

function parseSqlTuples(sql) {
  const start = sql.indexOf('VALUES (') + 'VALUES '.length;
  const end = sql.indexOf(') ON CONFLICT DO NOTHING;') + 1;
  const valuesStr = sql.slice(start, end);

  const rows = [];
  let i = 0;
  const n = valuesStr.length;
  while (i < n) {
    if (valuesStr[i] === '(') {
      i += 1;
      const row = [];
      while (i < n) {
        while (i < n && /[\s]/.test(valuesStr[i])) i += 1;
        if (valuesStr[i] === "'") {
          i += 1;
          let s = '';
          while (i < n) {
            if (valuesStr[i] === "'") {
              if (i + 1 < n && valuesStr[i + 1] === "'") {
                s += "'";
                i += 2;
              } else {
                i += 1;
                break;
              }
            } else {
              s += valuesStr[i];
              i += 1;
            }
          }
          row.push(s);
        } else {
          let j = i;
          while (j < n && valuesStr[j] !== ',' && valuesStr[j] !== ')') j += 1;
          const tok = valuesStr.slice(i, j).trim();
          row.push(tok.toUpperCase() === 'NULL' ? null : tok);
          i = j;
        }
        while (i < n && /[\s]/.test(valuesStr[i])) i += 1;
        if (valuesStr[i] === ',') i += 1;
        else if (valuesStr[i] === ')') {
          i += 1;
          break;
        }
      }
      rows.push(row);
    } else {
      i += 1;
    }
  }
  return rows;
}

async function fetchRietbergQidsByUrl() {
  const sparql = `SELECT ?item ?url WHERE { ?item wdt:P195 wd:Q668300 . ?item wdt:P973 ?url . }`;
  const resp = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`, {
    headers: { 'User-Agent': 'AMATOHTLI-snapshot/2.0 (coafina2026)', Accept: 'application/sparql-results+json' },
  });
  if (!resp.ok) throw new Error(`Wikidata SPARQL HTTP ${resp.status}`);
  const data = await resp.json();
  const map = new Map();
  for (const row of data?.results?.bindings || []) {
    const qid = row.item?.value?.split('/').pop();
    const url = row.url?.value;
    if (qid && url && url.includes('rietberg.ch')) {
      map.set(url.replace(/\/$/, ''), qid);
    }
  }
  return map;
}

async function fetchBirminghamFromCommons() {
  const catResp = await fetch(
    'https://commons.wikimedia.org/w/api.php?' +
      new URLSearchParams({
        action: 'query',
        list: 'categorymembers',
        cmtitle: 'Category:Pre-Columbian_art_in_the_Birmingham_Museum_of_Art',
        cmtype: 'file',
        cmlimit: '50',
        format: 'json',
        formatversion: '2',
      }),
    { headers: { 'User-Agent': 'AMATOHTLI-snapshot/2.0 (coafina2026)' } }
  );
  if (!catResp.ok) throw new Error(`Commons cat HTTP ${catResp.status}`);
  const catData = await catResp.json();
  const titles = (catData?.query?.categorymembers || [])
    .map((m) => m.title)
    .filter((t) => !t.includes('(cropped)'));

  const infoResp = await fetch(
    'https://commons.wikimedia.org/w/api.php?' +
      new URLSearchParams({
        action: 'query',
        prop: 'imageinfo',
        iiprop: 'url|size|mime|extmetadata',
        iiurlwidth: '800',
        titles: titles.join('|'),
        format: 'json',
        formatversion: '2',
      }),
    { headers: { 'User-Agent': 'AMATOHTLI-snapshot/2.0 (coafina2026)' } }
  );
  if (!infoResp.ok) throw new Error(`Commons info HTTP ${infoResp.status}`);
  const infoData = await infoResp.json();
  return (infoData?.query?.pages || []).map((page) => {
    const ii = page.imageinfo?.[0] || {};
    const ext = ii.extmetadata || {};
    const meta = BIRMINGHAM_CURATED_META[page.title] || {};
    const coords = getCoordinatesForRegion(meta.lugar, meta.cultura);
    const fullUrl = repairWikimediaUrl(ii.url || '');
    const thumbUrl = repairWikimediaUrl(ii.thumburl || ii.url || '');
    return mapRowToArtwork({
      id: page.pageid,
      external_id: `birmingham-${(meta.ref || String(page.pageid)).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      coleccion_slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
      coleccion_nombre: 'Birmingham Museum of Art',
      ingestion_channel: 'commons_only',
      numero_inventario: meta.inventario || null,
      titulo: meta.titulo || page.title.replace(/^File:/, '').replace(/\.jpg$/i, ''),
      title_original: meta.title_original || page.title.replace(/^File:/, ''),
      title_original_lang: 'en',
      estilo_cultura: meta.cultura || 'Precolombina',
      lugar_origen: meta.lugar || 'América',
      fecha: meta.fecha || (ext.DateTimeOriginal?.value || '').replace(/<[^>]+>/g, ' ').trim(),
      tipo_objeto: meta.tipo || 'Objeto arqueológico',
      material_tecnica: meta.material || 'Material sin especificar',
      dimensiones: meta.dimensiones || 'No publicadas en el registro abierto',
      creditos: 'Sean Pathasema / Birmingham Museum of Art',
      otras_denominaciones: (ext.ImageDescription?.value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      url_objeto: meta.url_museo || ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
      commons_title: page.title,
      commons_pageid: page.pageid,
      commons_url: ii.descriptionurl,
      imagen_url: fullUrl,
      thumb_url: thumbUrl,
      lat: coords ? coords[1] : null,
      lon: coords ? coords[0] : null,
      license: ext.LicenseShortName?.value || 'CC BY 3.0',
      wikidata_qid: null,
      featured: page.title === 'File:Cocijo.jpg' || page.title === 'File:Ceremonial Knife (Tumi).jpg',
    });
  }).filter(Boolean);
}

function buildFallbackBirmingham() {
  const files = [
    ['File:Cocijo.jpg', 16278188, 'https://upload.wikimedia.org/wikipedia/commons/2/29/Cocijo.jpg'],
    ['File:Head of Old God, Huehueteotl.jpg', 16278226, 'https://upload.wikimedia.org/wikipedia/commons/2/2e/Head_of_Old_God%2C_Huehueteotl.jpg'],
    ['File:Ceremonial Knife (Tumi).jpg', 16278253, 'https://upload.wikimedia.org/wikipedia/commons/c/c7/Ceremonial_Knife_%28Tumi%29.jpg'],
    ['File:Cup (Qero).jpg', 16278302, 'https://upload.wikimedia.org/wikipedia/commons/a/ac/Cup_%28Qero%29.jpg'],
    ['File:FemaleFigure-BMA.jpg', 18542696, 'https://upload.wikimedia.org/wikipedia/commons/3/31/FemaleFigure-BMA.jpg'],
    ['File:Quetzalcoatl-BMA.jpg', 18542791, 'https://upload.wikimedia.org/wikipedia/commons/9/9d/Quetzalcoatl-BMA.jpg'],
    ['File:Metate-BMA.jpg', 18542832, 'https://upload.wikimedia.org/wikipedia/commons/a/a3/Metate-BMA.jpg'],
    ['File:BowlNazca-BMA.jpg', 18542874, 'https://upload.wikimedia.org/wikipedia/commons/d/da/BowlNazca-BMA.jpg'],
    ['File:StandingFigureLord-BMA.jpg', 18594152, 'https://upload.wikimedia.org/wikipedia/commons/d/df/StandingFigureLord-BMA.jpg'],
    ['File:MaskTeotihuacan-BMA.jpg', 18712372, 'https://upload.wikimedia.org/wikipedia/commons/7/7b/MaskTeotihuacan-BMA.jpg'],
    ['File:CylinderVessel-BMA.jpg', 18712439, 'https://upload.wikimedia.org/wikipedia/commons/e/e1/CylinderVessel-BMA.jpg'],
    ['File:VesselPiartal-BMA.jpg', 18712566, 'https://upload.wikimedia.org/wikipedia/commons/c/c2/VesselPiartal-BMA.jpg'],
  ];
  return files.map(([title, pageid, url]) => {
    const meta = BIRMINGHAM_CURATED_META[title];
    const coords = getCoordinatesForRegion(meta.lugar, meta.cultura);
    const repaired = repairWikimediaUrl(url);
    return mapRowToArtwork({
      id: pageid,
      external_id: `birmingham-${meta.ref.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      coleccion_slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
      coleccion_nombre: 'Birmingham Museum of Art',
      ingestion_channel: 'commons_only',
      numero_inventario: meta.inventario || null,
      titulo: meta.titulo,
      title_original: meta.title_original,
      title_original_lang: 'en',
      estilo_cultura: meta.cultura,
      lugar_origen: meta.lugar,
      fecha: meta.fecha,
      tipo_objeto: meta.tipo,
      material_tecnica: meta.material,
      dimensiones: meta.dimensiones,
      creditos: 'Sean Pathasema / Birmingham Museum of Art',
      url_objeto: meta.url_museo || `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      commons_title: title,
      commons_pageid: pageid,
      imagen_url: repaired,
      lat: coords ? coords[1] : null,
      lon: coords ? coords[0] : null,
      license: 'CC BY 3.0',
      wikidata_qid: null,
      featured: title === 'File:Cocijo.jpg' || title === 'File:Ceremonial Knife (Tumi).jpg',
    });
  }).filter(Boolean);
}

const SEED_CONTRIBUTIONS = [
  {
    id: 1,
    objeto_id: null,
    artwork_external_id: 'rietberg-2025-1171',
    autor_nombre: 'Colectivo Textil Qhapaq',
    comunidad_o_rol: 'Tejedoras e investigadoras textiles andinas, Cusco',
    tipo: 'contexto_cultural',
    idioma: 'es',
    contenido: 'En los textiles compuestos del Horizonte Tardío, la unión de cuatro paños responde tanto a técnicas de telar de cintura como a una lógica ceremonial de dualidad y complementariedad (yanantin).',
    referencia_url: 'https://rietberg.ch/sammlungen/2025-1171',
    created_at: '2026-11-20T14:30:00.000Z',
  },
  {
    id: 2,
    objeto_id: null,
    artwork_external_id: 'cleveland-1962-32',
    autor_nombre: 'Proyecto Epigráfico Usumacinta',
    comunidad_o_rol: 'Epigrafistas e historiadores mayas',
    tipo: 'nombre_originario',
    idioma: 'es',
    contenido: 'Los glifos del panel registran el nombre de los escultores K’in Lakam Chahk y Jun Nat Omootz, evidenciando el reconocimiento nominal de artistas cortesanos del Clásico tardío en el río Usumacinta.',
    referencia_url: 'https://clevelandart.org/art/1962.32',
    created_at: '2026-11-22T18:10:00.000Z',
  },
  {
    id: 4,
    objeto_id: null,
    artwork_external_id: 'rietberg-2025-336',
    autor_nombre: 'Mesa Curatorial Amatohtli',
    comunidad_o_rol: 'Auditoría de colecciones abiertas',
    tipo: 'correccion_ficha',
    idioma: 'es',
    contenido: 'Nota de curaduría abierta: esta pieza de cultura Kuba (República Democrática del Congo) aparece incluida en la categoría de la Colección Reinhart en Wikimedia, pero se excluye del catálogo precolombino americano por coherencia geográfica y cultural.',
    referencia_url: 'https://rietberg.ch/sammlungen/2025-336',
    created_at: '2026-11-26T09:00:00.000Z',
  },
  ...DEFAULT_ORIGIN_LANGUAGE_SEEDS.map((s) => ({ ...s })),
];

async function buildSnapshot({ offline = false } = {}) {
  const sql = fs.readFileSync(SQL_PATH, 'utf8');
  const rawRows = parseSqlTuples(sql);

  let qidsByUrl = new Map();
  if (!offline) {
    try {
      qidsByUrl = await fetchRietbergQidsByUrl();
      console.log(`Wikidata QIDs Rietberg obtenidos: ${qidsByUrl.size}`);
    } catch (err) {
      console.warn(`Aviso Wikidata SPARQL offline fallback: ${err.message}`);
    }
  }

  const rietbergArtworks = rawRows.map((r) => {
    const [
      id, url_objeto, titulo, autor, lugar_origen, estilo_cultura, fecha,
      tipo_objeto, material_tecnica, numero_inventario, dimensiones, creditos,
      otras_denominaciones, imagen_url, imagen_local, thumbnail_local,
    ] = r;

    const cleanUrlObj = url_objeto ? url_objeto.replace(/\/$/, '') : null;
    const wikidataQid = (cleanUrlObj && qidsByUrl.get(cleanUrlObj)) || CURATED_RIETBERG_QIDS[numero_inventario] || null;
    const isKuba = numero_inventario === '2025.336' || /congo|kuba/i.test(`${lugar_origen || ''} ${estilo_cultura || ''}`);
    const repairedWiki = repairWikimediaUrl(imagen_url || '');

    return mapRowToArtwork({
      id: Number(id),
      coleccion_slug: 'anne-marie-und-caspar-reinhart-collection-at-museum-rietberg-zurich',
      coleccion_nombre: 'Museum Rietberg, Zürich',
      ingestion_channel: 'wikidata_commons',
      url_objeto,
      titulo,
      autor,
      lugar_origen,
      estilo_cultura,
      fecha,
      tipo_objeto,
      material_tecnica,
      numero_inventario,
      dimensiones,
      creditos,
      otras_denominaciones,
      imagen_url: repairedWiki,
      imagen_local,
      thumbnail_local,
      thumb_url: repairedWiki,
      wikidata_qid: wikidataQid,
      license: 'CC0 1.0',
      is_precolumbian: !isKuba,
      featured: Boolean(CURATED_RIETBERG_QIDS[numero_inventario]),
    });
  }).filter(Boolean);

  let clevelandRows = [];
  if (!offline) {
    try {
      clevelandRows = await fetchClevelandArtworks({ limit: 44 });
      console.log(`Obras Cleveland API obtenidas: ${clevelandRows.length}`);
    } catch (err) {
      console.warn(`Aviso Cleveland API offline fallback: ${err.message}`);
    }
  }
  if (clevelandRows.length === 0) {
    const { mapClevelandArtwork } = require('./sync-cleveland');
    clevelandRows = FALLBACK_CLEVELAND_RAW.map(mapClevelandArtwork).filter(Boolean);
  } else {
    // Asegurar que las 6 piezas emblemáticas (1962.32, 1940.509, 1990.181, 1990.180, 1954.588, 1995.244) estén presentes
    const { mapClevelandArtwork } = require('./sync-cleveland');
    const seenAcc = new Set(clevelandRows.map((x) => x.numero_inventario));
    for (const raw of FALLBACK_CLEVELAND_RAW) {
      if (!seenAcc.has(raw.accession_number)) {
        const mapped = mapClevelandArtwork(raw);
        if (mapped) clevelandRows.push(mapped);
      }
    }
  }

  const clevelandArtworks = clevelandRows.map((row) => {
    const spanishTitle = CLEVELAND_TITLE_ES[row.numero_inventario] || row.titulo;
    return mapRowToArtwork({
      ...row,
      titulo: spanishTitle,
      titulo_es: spanishTitle,
      title_original: row.title_original || row.titulo,
      featured: Boolean(CLEVELAND_TITLE_ES[row.numero_inventario]),
    });
  }).filter(Boolean);

  let birminghamArtworks = [];
  if (!offline) {
    try {
      birminghamArtworks = await fetchBirminghamFromCommons();
      console.log(`Obras Birmingham Commons obtenidas: ${birminghamArtworks.length}`);
    } catch (err) {
      console.warn(`Aviso Birmingham Commons offline fallback: ${err.message}`);
    }
  }
  if (birminghamArtworks.length === 0) {
    birminghamArtworks = buildFallbackBirmingham();
  }

  let mchapRows = [];
  if (!offline) {
    try {
      mchapRows = await fetchMchapArtworks({ limit: 15 });
      console.log(`Obras MCHAP Commons obtenidas: ${mchapRows.length}`);
    } catch (err) {
      console.warn(`Aviso MCHAP Commons offline fallback: ${err.message}`);
    }
  }
  const mchapArtworks =
    mchapRows.length > 0
      ? mchapRows.map((row) => mapRowToArtwork(row)).filter(Boolean)
      : buildFallbackMchap();

  const allArtworks = [
    ...clevelandArtworks,
    ...birminghamArtworks,
    ...mchapArtworks,
    ...rietbergArtworks,
  ];

  const snapshot = {
    generated_at: new Date().toISOString(),
    collections: [
      {
        slug: 'anne-marie-und-caspar-reinhart-collection-at-museum-rietberg-zurich',
        nombre: 'Museum Rietberg, Zürich',
        ingestion_channel: 'wikidata_commons',
        city: 'Zúrich',
        country: 'Suiza',
        license: 'CC0 1.0',
      },
      {
        slug: CLEVELAND_META.slug,
        nombre: CLEVELAND_META.nombre,
        ingestion_channel: 'catalog_api',
        city: 'Cleveland',
        country: 'Estados Unidos',
        license: 'CC0 1.0',
      },
      {
        slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
        nombre: 'Birmingham Museum of Art',
        ingestion_channel: 'commons_only',
        city: 'Birmingham',
        country: 'Estados Unidos',
        license: 'CC BY 3.0',
      },
      {
        slug: MCHAP_META.slug,
        nombre: MCHAP_META.nombre,
        ingestion_channel: MCHAP_META.ingestion_channel,
        city: MCHAP_META.city,
        country: MCHAP_META.country,
        license: MCHAP_META.license,
      },
    ],
    artworks: allArtworks,
    contributions: SEED_CONTRIBUTIONS,
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(snapshot, null, 2), 'utf8');
  return snapshot;
}

if (require.main === module) {
  const offline = process.argv.includes('--offline');
  buildSnapshot({ offline })
    .then((snap) => {
      const precol = snap.artworks.filter((a) => a.is_precolumbian !== false);
      const excluded = snap.artworks.length - precol.length;
      const broken = snap.artworks.filter((a) =>
        [a.image_full, a.image_thumb_400, a.image_fallback].some((u) => u && u.includes('/7/78/') && repairWikimediaUrl(u) !== u)
      ).length;
      console.log(`Snapshot escrito en ${OUTPUT_PATH}`);
      console.log(`Total obras: ${snap.artworks.length} (precolombinas: ${precol.length}, excluidas: ${excluded}, hashes /7/78/ rotos: ${broken})`);
    })
    .catch((err) => {
      console.error('Error al construir snapshot:', err.message);
      process.exitCode = 1;
    });
}

module.exports = {
  buildSnapshot,
  parseSqlTuples,
};
