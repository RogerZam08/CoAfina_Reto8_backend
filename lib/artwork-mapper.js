'use strict';

const { normalizeCulture } = require('./cultures');
const { getCoordinatesForRegion } = require('./geography');
const { normalizeGermanText } = require('./german-normalizer');
const { repairWikimediaUrl, toWikimediaThumbUrl } = require('./wikimedia-url');

const CHANNEL_BY_MUSEUM = {
  rietberg: 'wikidata_commons',
  cleveland: 'catalog_api',
  birmingham: 'commons_only',
  mchap: 'commons_only',
};

const BIRMINGHAM_TITLE_ES_BY_COMMONS = {
  'Cocijo': 'Urna del dios zapoteca Cocijo',
  'Head of Old God, Huehueteotl': 'Cabeza del Dios Viejo, Huehuetéotl',
  'Ceremonial Knife (Tumi)': 'Cuchillo ceremonial Tumi Sicán',
  'Cup (Qero)': 'Vaso ceremonial inca (Qero)',
  'Female Figure': 'Figura femenina cerámica de Jalisco',
  'Quetzalcoatl': 'Escultura en piedra de Quetzalcóatl',
  'Metate': 'Metate ceremonial de Nicoya',
  'Bowl Nazca': 'Cuenco cerámico Nazca con serpiente bicéfala',
  'Standing Figure Lord': 'Señor maya en pie (estilo Jaina)',
  'Mask Teotihuacan': 'Máscara lítica teotihuacana',
  'Cylinder Vessel': 'Vaso cilíndrico maya con ser sobrenatural jaguar',
  'Vessel Piartal': 'Urna funeraria de la cultura Piartal',
};

const BIRMINGHAM_INV_BY_PAGEID = {
  '16278188': 'BMA-1962-COCIJO',
  '16278226': 'BMA-HUEHUETEOTL',
  '16278253': 'BMA-TUMI-SICAN',
  '16278302': 'BMA-QERO-INCA',
  '127810721': 'BMA-QERO-INCA-CROPPED',
  '18542696': 'BMA-JALISCO-FEM',
  '18542791': 'BMA-QUETZALCOATL',
  '18542832': 'BMA-METATE-NICOYA',
  '18542874': 'BMA-BOWL-NAZCA',
  '18594152': 'BMA-JAINA-LORD',
  '18712372': 'BMA-MASK-TEOTIHUACAN',
  '18712439': 'BMA-MAYA-WAYOB',
  '18712566': 'BMA-PIARTAL-URN',
};

const BIRMINGHAM_INV_BY_FILENAME = {
  'cocijo.jpg': 'BMA-1962-COCIJO',
  'head of old god, huehueteotl.jpg': 'BMA-HUEHUETEOTL',
  'ceremonial knife (tumi).jpg': 'BMA-TUMI-SICAN',
  'cup (qero).jpg': 'BMA-QERO-INCA',
  'cup (qero) (cropped).jpg': 'BMA-QERO-INCA-CROPPED',
  'femalefigure-bma.jpg': 'BMA-JALISCO-FEM',
  'quetzalcoatl-bma.jpg': 'BMA-QUETZALCOATL',
  'metate-bma.jpg': 'BMA-METATE-NICOYA',
  'bowlnazca-bma.jpg': 'BMA-BOWL-NAZCA',
  'standingfigurelord-bma.jpg': 'BMA-JAINA-LORD',
  'maskteotihuacan-bma.jpg': 'BMA-MASK-TEOTIHUACAN',
  'cylindervessel-bma.jpg': 'BMA-MAYA-WAYOB',
  'vesselpiartal-bma.jpg': 'BMA-PIARTAL-URN',
};

function resolveBirminghamCanonicalInv(row) {
  if (row.commons_pageid != null) {
    const byPid = BIRMINGHAM_INV_BY_PAGEID[String(row.commons_pageid)];
    if (byPid) return byPid;
  }
  const candidates = [row.commons_title, row.imagen_url, row.thumb_url, row.url_objeto];
  for (const raw of candidates) {
    if (!raw) continue;
    let tail = String(raw).split('?')[0].split('/').pop() || '';
    try {
      tail = decodeURIComponent(tail);
    } catch {
      // Keep raw tail on malformed percent encoding
    }
    tail = tail.replace(/^File:/i, '').replace(/_/g, ' ').trim().toLowerCase();
    if (BIRMINGHAM_INV_BY_FILENAME[tail]) {
      return BIRMINGHAM_INV_BY_FILENAME[tail];
    }
  }
  return null;
}

function resolveMuseum(row) {
  const slug = String(row.coleccion_slug || row.museum_id || '').toLowerCase();
  const nombre = String(row.coleccion_nombre || row.museum_name || '').toLowerCase();
  const hint = `${slug} ${nombre}`;

  if (hint.includes('rietberg')) {
    return {
      id: 'rietberg',
      name: 'Museum Rietberg, Zürich',
      city: 'Zúrich',
      country: 'Suiza',
    };
  }
  if (hint.includes('cleveland')) {
    return {
      id: 'cleveland',
      name: 'Cleveland Museum of Art',
      city: 'Cleveland',
      country: 'Estados Unidos',
    };
  }
  if (hint.includes('birmingham')) {
    return {
      id: 'birmingham',
      name: 'Birmingham Museum of Art',
      city: 'Birmingham',
      country: 'Estados Unidos',
    };
  }
  if (hint.includes('mchap') || hint.includes('chileno')) {
    return {
      id: 'mchap',
      name: 'Museo Chileno de Arte Precolombino',
      city: 'Santiago',
      country: 'Chile',
    };
  }
  if (hint.includes('los-angeles') || hint.includes('lacma')) {
    return {
      id: 'lacma',
      name: 'Los Angeles County Museum of Art',
      city: 'Los Ángeles',
      country: 'Estados Unidos',
    };
  }
  if (hint.includes('metropolitan')) {
    return {
      id: 'met',
      name: 'Metropolitan Museum of Art',
      city: 'Nueva York',
      country: 'Estados Unidos',
    };
  }

  return {
    id: slug || 'coleccion-asociada',
    name: row.coleccion_nombre || 'Colección Asociada',
    city: row.coleccion_city || '',
    country: row.coleccion_country || 'Internacional',
  };
}

function resolveIngestionChannel(row, museumId) {
  const explicit = row.ingestion_channel;
  if (explicit === 'catalog_api' || explicit === 'commons_only' || explicit === 'wikidata_commons') {
    return explicit;
  }
  return CHANNEL_BY_MUSEUM[museumId] || 'wikidata_commons';
}

function resolveRegion(place, culture) {
  const text = `${place || ''} ${culture || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (/\b(?:congo|kuba)\b/.test(text)) {
    return 'África Central';
  }
  if (/(?:mexico|guatemala|belice|belize|honduras|salvador|nicaragua|costa rica|panama|maya|aztec|mexica|olmeca|teotihuac|mixtec|zapotec|tarasc|purepecha|michoac|colima|jalisco|nayarit|veracruz|mezcala|chupicuaro|tlatilco|chontal|toltec|guanacaste|nicoya|oaxaca|guerrero|guanajuato|yucatan|campeche|jaina|peten|usumacinta|chochola|huastec|ulua|xipe totec|aguateca)/.test(text)) {
    return 'Mesoamérica';
  }
  if (/(?:caribe|taino|cuba|puerto rico|antillas|haiti|jamaica|republica dominicana)/.test(text)) {
    return 'Caribe';
  }
  if (/(?:brasil|brazil|amazon)/.test(text)) {
    return 'Amazonía';
  }
  if (/(?:peru|ecuador|bolivia|colombia|chile|santiago|argentina|andes|inca|chancay|chimu|moche|na[sz]ca|paracas|chavin|sican|lambayeque|vicus|cupisnique|huari|wari|tiwanaku|\bica\b|valdivia|bahia|chorrera|guangala|jama|machalilla|mantena|tuncahuan|calima|quimbaya|tairona|narino|tumaco|sinu|zenu|piartal|carchi|tolita|mapuche|diaguita|el vergel|gorbea|huentelauquen|capuli|chinchorro|atacama|spondylus|chemamull|quipu|llolleo|bato|pitren)/.test(text)) {
    return 'Andes';
  }
  return 'Región por definir';
}

const ROMAN_MAP = {
  i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8,
  ix: 9, x: 10, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15,
  xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20,
};

function isNegativeEraToken(token) {
  if (!token) return false;
  return /a\.\s*c\.?|v\.\s*chr\.?|\bbce\b|\bbc\b/i.test(token);
}

function isPositiveEraToken(token) {
  if (!token) return false;
  return /d\.\s*c\.?|n\.\s*chr\.?|\bce\b|\bad\b/i.test(token);
}

function centuryBounds(century, isBC) {
  return isBC
    ? [-century * 100, -(century - 1) * 100 - 1]
    : [(century - 1) * 100 + 1, century * 100];
}

function normalizeBounds(a, b) {
  if (a === null || b === null || Number.isNaN(a) || Number.isNaN(b)) return [null, null];
  return a <= b ? [a, b] : [b, a];
}

function cleanDateLabel(raw) {
  if (!raw) return 'Fecha desconocida';
  const cleaned = String(raw)
    .replace(/\s*date\s+QS:P\d+,[^\s]+/gi, '')
    .replace(/\b(\d{1,2})\s+(st|nd|rd|th)\s+century\b/gi, '$1$2 century')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Fecha desconocida';
}

function parseDateRange(raw, startHint = null, endHint = null) {
  if (typeof startHint === 'number' && !Number.isNaN(startHint)) {
    const end = typeof endHint === 'number' && !Number.isNaN(endHint) ? endHint : startHint;
    return normalizeBounds(Math.trunc(startHint), Math.trunc(end));
  }

  if (!raw) return [null, null];
  const s = cleanDateLabel(raw);
  if (!s || s === 'Fecha desconocida' || /desconocid|sin fecha|s\/f|s\/n|^null$/i.test(s)) {
    return [null, null];
  }

  // 1. Siglos alemanes: "11.-15. Jh", "12. Jh. v. Chr."
  const jhMatch = s.match(/(\d{1,2})\.(?:\s*[-–/]\s*(\d{1,2})\.)?\s*jh\.?\s*(v\.?\s*chr\.?|n\.?\s*chr\.?)?/i);
  if (jhMatch) {
    const c1 = parseInt(jhMatch[1], 10);
    const c2 = jhMatch[2] ? parseInt(jhMatch[2], 10) : c1;
    const bc = isNegativeEraToken(jhMatch[3]);
    const [s1, e1] = centuryBounds(c1, bc);
    const [s2, e2] = centuryBounds(c2, bc);
    return normalizeBounds(Math.min(s1, s2), Math.max(e1, e2));
  }

  // 2. Siglos en inglés: "5th century CE", "18 th century"
  const enCent = s.match(/(\d{1,2})\s*(?:st|nd|rd|th)\s+century\s*(bce|bc|ce|ad)?/i);
  if (enCent) {
    const c = parseInt(enCent[1], 10);
    const bc = isNegativeEraToken(enCent[2]);
    return centuryBounds(c, bc);
  }

  // 3. Siglos en español con posible era independiente por lado
  const esCent = s.match(
    /siglos?\s+([ivx]+)\s*(a\.\s*c\.?|d\.\s*c\.?)?(?:\s*(?:-|–|—|\/|al?|y)\s*(?:siglos?\s+)?([ivx]+)\s*(a\.\s*c\.?|d\.\s*c\.?)?)?/i
  );
  if (esCent && ROMAN_MAP[esCent[1].toLowerCase()]) {
    const c1 = ROMAN_MAP[esCent[1].toLowerCase()];
    const c2 = esCent[3] && ROMAN_MAP[esCent[3].toLowerCase()] ? ROMAN_MAP[esCent[3].toLowerCase()] : c1;
    const era1 = esCent[2] || '';
    const era2 = esCent[4] || '';
    const bc2 = isNegativeEraToken(era2) || (!era2 && !isPositiveEraToken(era1) && /a\.\s*c\.?/i.test(s) && !/d\.\s*c\.?/i.test(s));
    const bc1 = isNegativeEraToken(era1) || (!era1 && bc2);
    const [s1, e1] = centuryBounds(c1, bc1);
    const [s2, e2] = centuryBounds(c2, bc2);
    return normalizeBounds(Math.min(s1, s2), Math.max(e1, e2));
  }

  const currentYear = new Date().getFullYear();

  // 4. Rangos numéricos explícitos (acepta "1000–1470", "200BCE-100CE", "between 600 and 900 AD", "200 BC – 750 AD")
  const rangeRegex =
    /(?:between\s+)?(\d{1,4})\s*(a\.\s*c\.?|d\.\s*c\.?|v\.\s*chr\.?|n\.\s*chr\.?|bce|bc|ce|ad)?\s*(?:-|–|—|\band\b)\s*(\d{1,4})\s*(a\.\s*c\.?|d\.\s*c\.?|v\.\s*chr\.?|n\.\s*chr\.?|bce|bc|ce|ad)?/gi;
  const parsedRanges = [];
  let rm;
  while ((rm = rangeRegex.exec(s)) !== null) {
    let a = parseInt(rm[1], 10);
    let b = parseInt(rm[3], 10);
    const eraA = rm[2] || '';
    const eraB = rm[4] || '';
    if (isNegativeEraToken(eraA)) a = -a;
    if (isNegativeEraToken(eraB)) {
      b = -b;
      if (!eraA) a = -a;
    } else if (!eraA && !eraB && /a\.\s*c\.?|v\.\s*chr\.?|\bbce\b|\bbc\b/i.test(s) && !/d\.\s*c\.?|n\.\s*chr\.?|\bce\b|\bad\b/i.test(s)) {
      a = -a;
      b = -b;
    }
    if (a > currentYear || b > currentYear) continue;
    parsedRanges.push(normalizeBounds(a, b));
  }

  if (parsedRanges.length > 0) {
    const first = parsedRanges[0];
    if (parsedRanges.length === 1) return first;
    const minStart = Math.min(...parsedRanges.map((r) => r[0]));
    const maxEnd = Math.max(...parsedRanges.map((r) => r[1]));
    if (maxEnd - minStart <= 1400) return [minStart, maxEnd];
    return first;
  }

  // 5. Año único con o sin era ("3000 a. C.", "circa 750 CE", "Desde 200 a. C.")
  const single = s.match(/(\d{2,4})\s*(a\.\s*c\.?|d\.\s*c\.?|v\.\s*chr\.?|n\.\s*chr\.?|bce|bc|ce|ad)?/i);
  if (single) {
    let y = parseInt(single[1], 10);
    if (isNegativeEraToken(single[2])) y = -y;
    else if (!single[2] && /a\.\s*c\.?|v\.\s*chr\.?|\bbce\b|\bbc\b/i.test(s) && !/d\.\s*c\.?/i.test(s)) y = -y;
    if (y <= currentYear) {
      return [y, y];
    }
  }

  return [null, null];
}

function resolveEra(start, end) {
  if (start === null || end === null) return 'Fecha desconocida';
  if (end <= -1200 || start <= -1500) return 'Formativo temprano';
  const mid = Math.round((start + end) / 2);
  if (mid < -800) return 'Formativo temprano';
  if (mid < 100) return 'Preclásico y Formativo tardío';
  if (mid < 550) return 'Intermedio temprano';
  if (mid < 1000) return 'Clásico tardío';
  return 'Posclásico e Intermedio tardío';
}

function buildCommonsUrl(row) {
  if (row.commons_url) return row.commons_url;
  if (row.commons_title) {
    const slug = row.commons_title.replace(/ /g, '_');
    return `https://commons.wikimedia.org/wiki/${encodeURIComponent(slug).replace(/%3A/gi, ':')}`;
  }
  if (row.imagen_url && row.imagen_url.includes('wikimedia.org')) {
    const file = row.imagen_url.split('/').pop()?.split('?')[0];
    if (file) return `https://commons.wikimedia.org/wiki/File:${file}`;
  }
  return 'https://commons.wikimedia.org';
}

function isUsefulText(value, invalidPatterns = []) {
  if (!value) return false;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return false;
  return !invalidPatterns.some((pat) => normalized.includes(pat));
}

function computeCompleteness(artwork) {
  const checks = [
    ['cultura', isUsefulText(artwork.culture, ['sin atribución', 'desconocid'])],
    ['lugar_origen', isUsefulText(artwork.place_of_origin, ['sin especificar', 'desconocid'])],
    ['coordenadas', Boolean(artwork.coordinates && typeof artwork.coordinates.lat === 'number' && typeof artwork.coordinates.lon === 'number')],
    ['fecha_rango', artwork.date_start !== null && artwork.date_end !== null],
    ['dimensiones', isUsefulText(artwork.dimensions, ['no publicadas', 'n/a', 'desconocid'])],
    ['material', isUsefulText(artwork.material, ['no especificado', 'n/a', 'desconocid'])],
    ['enlace_permanente', Boolean(artwork.source_url && artwork.source_url !== 'https://commons.wikimedia.org')],
    ['wikidata_qid', Boolean(artwork.wikidata_qid)],
    ['licencia_explicita', isUsefulText(artwork.license, ['sin verificar'])],
    ['imagen_alta_resolucion', Boolean(artwork.image_full && artwork.image_thumb_400)],
  ];

  const gaps = checks.filter(([, ok]) => !ok).map(([key]) => key);
  const passed = checks.length - gaps.length;
  return {
    completeness_score: Math.round((passed / checks.length) * 100),
    metadata_gaps: gaps,
  };
}

function resolveCoordinates(row) {
  if (row.lat != null && row.lon != null && !Number.isNaN(Number(row.lat)) && !Number.isNaN(Number(row.lon))) {
    return { lat: Number(row.lat), lon: Number(row.lon) };
  }
  if (row.coordinates && typeof row.coordinates === 'object' && !Array.isArray(row.coordinates)) {
    if (typeof row.coordinates.lat === 'number' && typeof row.coordinates.lon === 'number') {
      return { lat: row.coordinates.lat, lon: row.coordinates.lon };
    }
  }
  const coords = getCoordinatesForRegion(row.lugar_origen, row.estilo_cultura);
  if (Array.isArray(coords) && coords.length === 2) {
    return { lat: Number(coords[1]), lon: Number(coords[0]) };
  }
  return null;
}

function mapRowToArtwork(row) {
  const museum = resolveMuseum(row);
  const repairedImagenUrl = repairWikimediaUrl(row.imagen_url || '');
  const repairedThumbUrl = repairWikimediaUrl(row.thumb_url || '');
  const repairedLocalThumb = repairWikimediaUrl(row.thumbnail_local || '');
  const repairedLocalFull = repairWikimediaUrl(row.imagen_local || '');

  const thumb =
    repairedLocalThumb ||
    repairedThumbUrl ||
    toWikimediaThumbUrl(repairedImagenUrl, 500) ||
    repairedImagenUrl ||
    '';
  const full =
    repairedLocalFull ||
    repairedImagenUrl ||
    repairedThumbUrl ||
    '';

  if (!thumb || !full) return null;

  const commonsUrl = buildCommonsUrl({ ...row, imagen_url: repairedImagenUrl || row.imagen_url });
  const canonicalInv =
    row.numero_inventario ||
    (museum.id === 'birmingham' ? resolveBirminghamCanonicalInv(row) : null);
  const invClean = canonicalInv
    ? String(canonicalInv).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')
    : null;
  const invSlug = invClean && museum.id === 'birmingham' ? invClean.toLowerCase() : invClean;
  const id = row.external_id || (invSlug ? `${museum.id}-${invSlug}` : `${museum.id}-db-${row.id}`);

  const dateLabel = cleanDateLabel(row.fecha);
  const [dateStart, dateEnd] = parseDateRange(dateLabel, row.date_start, row.date_end);
  const culture = normalizeCulture(row.estilo_cultura) || 'Cultura sin atribución';
  const place = row.lugar_origen || 'Origen sin especificar';

  const rawTitle = row.titulo || 'Pieza sin título';
  const bmaTranslated = museum.id === 'birmingham' ? BIRMINGHAM_TITLE_ES_BY_COMMONS[rawTitle] : null;
  const titleNorm = normalizeGermanText(row.titulo_es || bmaTranslated || rawTitle);
  const titleEs = titleNorm.normalized || 'Pieza sin título';
  const titleOriginal = row.title_original || rawTitle;

  const dimNorm = row.dimensiones
    ? normalizeGermanText(row.dimensiones, { preserveLowercase: true }).normalized
    : 'No publicadas en el registro abierto';

  const material = row.material_tecnica || 'Material no especificado';
  const ingestionChannel = resolveIngestionChannel(row, museum.id);
  const coordinates = resolveCoordinates(row);

  const isPrecolumbian = row.is_precolumbian !== undefined && row.is_precolumbian !== null
    ? Boolean(row.is_precolumbian)
    : !(/\b(?:kuba|congo)\b/i.test(`${place} ${culture}`) || String(row.numero_inventario || '') === '2025.336');

  const desc = row.otras_denominaciones && row.otras_denominaciones.length > 25
    ? row.otras_denominaciones
    : `${titleEs} (${culture}). ${row.tipo_objeto ? `Tipo: ${row.tipo_objeto}. ` : ''}Material: ${material}. Conservada en ${museum.name}.`;

  const license =
    row.license ||
    (museum.id === 'birmingham'
      ? 'CC BY 3.0'
      : museum.id === 'mchap'
        ? 'CC BY-SA 4.0'
        : 'CC0 1.0');

  const dbId = row.id != null && Number.isFinite(Number(row.id)) ? Number(row.id) : null;

  const artwork = {
    id,
    db_id: dbId,
    coleccion_id: row.coleccion_id != null ? Number(row.coleccion_id) : undefined,
    museum,
    title_es: titleEs,
    title_original: titleOriginal,
    title_original_lang:
      row.title_original_lang ||
      (museum.id === 'rietberg' ? 'de' : museum.id === 'mchap' ? 'es' : 'en'),
    culture,
    place_of_origin: place,
    region: resolveRegion(place, culture),
    date_start: dateStart,
    date_end: dateEnd,
    date_label: dateLabel,
    era: resolveEra(dateStart, dateEnd),
    object_type: row.tipo_objeto || 'Objeto arqueológico',
    material,
    dimensions: dimNorm,
    inventory_number: canonicalInv || `COMMONS-${row.commons_pageid || row.id}`,
    source_url: row.url_objeto || commonsUrl,
    wikidata_qid: row.wikidata_qid || null,
    commons_url: commonsUrl,
    image_thumb_400: thumb,
    image_full: full,
    image_fallback: row.image_fallback || (repairedImagenUrl && repairedImagenUrl !== full ? repairedImagenUrl : undefined),
    dominant_tone: row.dominant_tone || '#8f7d6a',
    license,
    credits: row.creditos || museum.name,
    description_es: desc,
    featured: Boolean(row.featured),
    ingestion_channel: ingestionChannel,
    theme_slug: row.theme_slug || 'arte-precolombino',
    coordinates,
    is_precolumbian: isPrecolumbian,
  };

  const { completeness_score, metadata_gaps } = computeCompleteness(artwork);
  artwork.completeness_score = completeness_score;
  artwork.metadata_gaps = metadata_gaps;

  return artwork;
}

module.exports = {
  cleanDateLabel,
  computeCompleteness,
  mapRowToArtwork,
  parseDateRange,
  resolveEra,
  resolveIngestionChannel,
  resolveMuseum,
  resolveRegion,
};
