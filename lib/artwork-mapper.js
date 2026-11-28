'use strict';

function resolveMuseum(row) {
  const slug = (row.coleccion_slug || '').toLowerCase();
  if (slug.includes('birmingham')) {
    return { id: 'birmingham', name: 'Birmingham Museum of Art', country: 'Estados Unidos' };
  }
  if (slug.includes('cleveland')) {
    return { id: 'cleveland', name: 'Cleveland Museum of Art', country: 'Estados Unidos' };
  }
  if (slug.includes('los-angeles') || slug.includes('lacma')) {
    return { id: 'lacma', name: 'Los Angeles County Museum of Art', country: 'Estados Unidos' };
  }
  if (slug.includes('metropolitan')) {
    return { id: 'met', name: 'Metropolitan Museum of Art', country: 'Estados Unidos' };
  }
  return { id: 'rietberg', name: 'Museum Rietberg, Zürich', country: 'Suiza' };
}

function resolveRegion(place, culture) {
  const text = `${place || ''} ${culture || ''}`.toLowerCase();
  if (/m[eé]xico|guatemala|belice|honduras|salvador|nicaragua|costa rica|maya|aztec|olmeca|teotihuac|mixtec|zapotec|tarasc|michoac|colima|jalisco|nayarit|veracruz|mezcala|chup[ií]cuaro|tlatilco|chontal|toltec|guanacaste|nicoya/.test(text)) {
    return 'Mesoamérica';
  }
  if (/caribe|ta[ií]no|cuba|puerto rico|antillas|hait[ií]|jamaica/.test(text)) {
    return 'Caribe';
  }
  if (/brasil|amazon/.test(text)) {
    return 'Amazonía';
  }
  return 'Andes';
}

function parseDateRange(raw) {
  if (!raw) return [null, null];
  const s = String(raw).trim();
  if (!s || /desconocid|sin fecha|s\/f/i.test(s)) return [null, null];

  const enCent = s.match(/(\d+)(?:st|nd|rd|th)\s+century\s*(bce|bc|ce|ad)?/i);
  if (enCent) {
    const c = parseInt(enCent[1], 10);
    const bc = /bc/i.test(enCent[2] || '');
    return bc ? [-c * 100, -(c - 1) * 100 - 1] : [(c - 1) * 100 + 1, c * 100];
  }

  const roman = { i:1, ii:2, iii:3, iv:4, v:5, vi:6, vii:7, viii:8, ix:9, x:10, xi:11, xii:12, xiii:13, xiv:14, xv:15, xvi:16 };
  const esCent = s.match(/siglos?\s+([ivx]+)(?:\s*[-–/]\s*(?:siglo\s+)?([ivx]+))?\s*(a\.?\s*c\.?|d\.?\s*c\.?)?/i);
  if (esCent && roman[esCent[1].toLowerCase()]) {
    const c1 = roman[esCent[1].toLowerCase()];
    const c2 = esCent[2] && roman[esCent[2].toLowerCase()] ? roman[esCent[2].toLowerCase()] : c1;
    const isBC = /a\.?\s*c/i.test(esCent[3] || '') || (/a\.?\s*c/i.test(s) && !/d\.?\s*c/i.test(s));
    const start = isBC ? -c1 * 100 : (c1 - 1) * 100 + 1;
    const end = isBC ? -(c2 - 1) * 100 : c2 * 100;
    return start <= end ? [start, end] : [end, start];
  }

  const rangeWithEras = s.match(/(\d{1,4})\s*(a\.?\s*c\.?|bc|bce)?\s*[-–—]\s*(\d{1,4})\s*(a\.?\s*c\.?|d\.?\s*c\.?|bc|bce|ad|ce)?/i);
  if (rangeWithEras) {
    let a = parseInt(rangeWithEras[1], 10);
    let b = parseInt(rangeWithEras[3], 10);
    const eraA = rangeWithEras[2] || '';
    const eraB = rangeWithEras[4] || '';
    if (/a\.?\s*c|bc/i.test(eraA)) a = -a;
    if (/a\.?\s*c|bc/i.test(eraB)) {
      b = -b;
      if (!eraA) a = -a;
    }
    if (a <= 2026 && b <= 2026) return a <= b ? [a, b] : [b, a];
  }

  const single = s.match(/(\d{2,4})\s*(a\.?\s*c\.?|d\.?\s*c\.?|bc|bce|ad|ce)?/i);
  if (single) {
    let y = parseInt(single[1], 10);
    if (y <= 2026) {
      if (/a\.?\s*c|bc/i.test(single[2] || '')) y = -y;
      return [y, y];
    }
  }
  return [null, null];
}

function resolveEra(start, end) {
  if (start === null || end === null) return 'Fecha desconocida';
  const mid = Math.round((start + end) / 2);
  if (mid < -800) return 'Formativo temprano';
  if (mid < 100) return 'Preclásico tardío';
  if (mid < 550) return 'Intermedio temprano';
  if (mid < 1000) return 'Clásico';
  return 'Posclásico tardío';
}

function buildCommonsUrl(row) {
  if (row.commons_title) {
    const slug = row.commons_title.replace(/ /g, '_');
    return `https://commons.wikimedia.org/wiki/${encodeURIComponent(slug).replace(/%3A/gi, ':')}`;
  }
  if (row.imagen_url && row.imagen_url.includes('wikimedia.org')) {
    const file = row.imagen_url.split('/').pop();
    if (file) return `https://commons.wikimedia.org/wiki/File:${file}`;
  }
  return 'https://commons.wikimedia.org';
}

function mapRowToArtwork(row) {
  const museum = resolveMuseum(row);
  const thumb = row.thumbnail_local || row.thumb_url || row.imagen_url || '';
  const full = row.imagen_local || row.imagen_url || row.thumb_url || '';
  if (!thumb) return null;

  const commonsUrl = buildCommonsUrl(row);
  const invClean = row.numero_inventario
    ? row.numero_inventario.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '')
    : null;
  const id = invClean ? `${museum.id}-${invClean}` : `${museum.id}-db-${row.id}`;
  const [dateStart, dateEnd] = parseDateRange(row.fecha);
  const culture = row.estilo_cultura || 'Cultura sin atribución';
  const place = row.lugar_origen || 'Origen sin especificar';
  const title = row.titulo || 'Pieza sin título';
  const material = row.material_tecnica || 'Material no especificado';

  const desc = row.otras_denominaciones && row.otras_denominaciones.length > 25
    ? row.otras_denominaciones
    : `${title} (${culture}). ${row.tipo_objeto ? `Tipo: ${row.tipo_objeto}. ` : ''}Material: ${material}. Conservada en ${museum.name}.`;

  return {
    id,
    museum,
    title_es: title,
    title_original: title,
    title_original_lang: museum.id === 'rietberg' ? 'de' : 'en',
    culture,
    place_of_origin: place,
    region: resolveRegion(place, culture),
    date_start: dateStart,
    date_end: dateEnd,
    date_label: row.fecha || 'Fecha desconocida',
    era: resolveEra(dateStart, dateEnd),
    object_type: row.tipo_objeto || 'Objeto arqueológico',
    material,
    dimensions: row.dimensiones || 'No publicadas en el registro abierto',
    inventory_number: row.numero_inventario || `COMMONS-${row.commons_pageid || row.id}`,
    source_url: row.url_objeto || commonsUrl,
    wikidata_qid: null,
    commons_url: commonsUrl,
    image_thumb_400: thumb,
    image_full: full,
    image_fallback: row.imagen_url && row.imagen_url !== full ? row.imagen_url : undefined,
    dominant_tone: '#8f7d6a',
    license: 'CC BY-SA 4.0 / CC0',
    credits: row.creditos || museum.name,
    description_es: desc,
    featured: false,
  };
}

module.exports = { mapRowToArtwork };