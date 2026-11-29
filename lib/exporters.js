'use strict';

/**
 * Escapes an RFC-4180 CSV cell and prevents spreadsheet formula injection
 * (`=`, `+`, `-`, `@`, tab, CR) on non-numeric strings while keeping signed
 * coordinates and BCE years (`-2300`, `-77.04`) as plain numbers.
 */
function escapeCsvCell(value) {
  if (value == null) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const str = String(value);
  const isPlainSignedNumber = /^-?\d+(?:\.\d+)?$/.test(str.trim());
  const sanitized =
    (!isPlainSignedNumber && /^[\t\r\n]*[=+\-@]/.test(str)) || /^[\t\r]/.test(str)
      ? `'${str}`
      : str;

  if (/[",\n\r]/.test(sanitized)) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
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
      generator: 'Amatohtli API v2.2 (CoAfina 2026)',
      generated_at: new Date().toISOString(),
      license: 'CC0 1.0 / CC BY 3.0 / CC BY-SA 3.0 & 4.0 (ver propiedad license en cada Feature)',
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

module.exports = {
  escapeCsvCell,
  toCsv,
  toGeoJson,
};
