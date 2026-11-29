'use strict';

const REGION_EN = {
  'Mesoamérica': 'Mesoamerica',
  'Andes': 'Andes',
  'Caribe': 'Caribbean',
  'Amazonía': 'Amazonia',
  'Región por definir': 'Region pending attribution',
  'África Central': 'Central Africa',
};

const ERA_EN = {
  'Formativo temprano': 'Early Formative',
  'Preclásico y Formativo tardío': 'Late Preclassic & Formative',
  'Intermedio temprano': 'Early Intermediate',
  'Clásico tardío': 'Late Classic',
  'Posclásico e Intermedio tardío': 'Postclassic & Late Intermediate',
  'Fecha desconocida': 'Unknown date',
};

const OBJECT_TYPE_EN = {
  'Textil': 'Textile',
  'Figura': 'Figurine',
  'Vasija': 'Vessel',
  'Cuenco': 'Bowl',
  'Máscara': 'Mask',
  'Urna funeraria': 'Funerary urn',
  'Cuchillo ceremonial': 'Ceremonial knife',
  'Vaso ceremonial': 'Ceremonial cup',
  'Metate ceremonial': 'Ceremonial metate',
  'Escultura en piedra': 'Stone sculpture',
  'Escultura cerámica': 'Ceramic sculpture',
  'Figura cerámica': 'Ceramic figure',
  'Vasija cilíndrica': 'Cylinder vessel',
  'Relieve en piedra': 'Stone relief',
  'Instrumento ritual': 'Ritual instrument',
  'Adorno / joya': 'Ornament / jewelry',
  'Objeto arqueológico': 'Archaeological object',
  'Cinturón / faja': 'Belt / sash',
  'Faja / cinturón': 'Sash / belt',
  'Poncho': 'Poncho',
  'Sculpture': 'Sculpture',
  'Ceramic': 'Ceramic',
  'Metalwork': 'Metalwork',
  'Painting': 'Painting',
  'Bone': 'Bone',
  'Jade': 'Jade',
  'Jewelry': 'Jewelry',
  'Escultura funeraria en madera': 'Carved wooden funerary sculpture',
  'Vasija zoomorfa': 'Zoomorphic vessel',
  'Instrumento mnemotécnico textil': 'Textile knotted recording device',
  'Vasija cerámica': 'Ceramic vessel',
  'Insignia ceremonial lítica': 'Ceremonial stone insignia',
  'Objeto lítico geométrico': 'Geometric lithic object',
  'Conjunto cerámico': 'Ceramic ensemble',
  'Botella asa estribo': 'Stirrup-spout bottle',
  'Botella escultórica': 'Sculpted bottle',
  'Figura cerámica antropomorfa': 'Anthropomorphic ceramic figure',
  'Collar y orejeras ceremoniales': 'Ceremonial necklace and earspools',
  'Vaso trípode cerámico': 'Ceramic tripod vessel',
  'Escultura cerámica ceremonial': 'Ceremonial ceramic sculpture',
  'Espejo ritual lítico': 'Ritual stone mirror',
};

const MATERIAL_FRAGMENT_EN = [
  [/fibra natural/gi, 'natural fiber'],
  [/arcilla cocida/gi, 'fired clay'],
  [/barro cocido/gi, 'fired clay'],
  [/cer[aá]mica/gi, 'ceramic'],
  [/piedra volc[aá]nica/gi, 'volcanic stone'],
  [/piedra caliza/gi, 'limestone'],
  [/piedra/gi, 'stone'],
  [/madera/gi, 'wood'],
  [/oro/gi, 'gold'],
  [/plata/gi, 'silver'],
  [/cobre/gi, 'copper'],
  [/turquesa/gi, 'turquoise'],
  [/concha/gi, 'shell'],
  [/hueso de manat[ií]/gi, 'manatee bone'],
  [/hueso/gi, 'bone'],
  [/tejida/gi, 'woven'],
  [/bordada/gi, 'embroidered'],
  [/entrelazada/gi, 'interlaced'],
  [/trenzada/gi, 'braided'],
  [/cosida/gi, 'sewn'],
  [/pintada/gi, 'painted'],
  [/tallada/gi, 'carved'],
  [/pulida/gi, 'polished'],
  [/engobe/gi, 'slip'],
  [/plumas/gi, 'feathers'],
  [/metal/gi, 'metal'],
  [/Material no especificado/gi, 'Material not specified'],
];

function translateDateLabel(label, lang) {
  if (!label || lang !== 'en') return label;
  return String(label)
    .replace(/\bFecha desconocida\b/gi, 'Unknown date')
    .replace(/\ba\.\s*C\./gi, 'BCE')
    .replace(/\bd\.\s*C\./gi, 'CE')
    .replace(/\bsiglos?\b/gi, 'century')
    .replace(/\bPeriodo Intermedio Tard[ií]o\b/gi, 'Late Intermediate Period')
    .replace(/\bPeriodo Intermedio Temprano\b/gi, 'Early Intermediate Period')
    .replace(/\bHorizonte Tard[ií]o\b/gi, 'Late Horizon')
    .replace(/\bHorizonte Medio\b/gi, 'Middle Horizon')
    .replace(/\bHorizonte Temprano\b/gi, 'Early Horizon')
    .replace(/\balrededor de\b/gi, 'around');
}

function translateMaterial(material, lang) {
  if (!material || lang !== 'en') return material;
  let out = String(material);
  for (const [re, rep] of MATERIAL_FRAGMENT_EN) {
    out = out.replace(re, rep);
  }
  return out.charAt(0).toUpperCase() + out.slice(1);
}

function getCollectionShortName(museumId, nombre, lang = 'es') {
  const id = String(museumId || '').toLowerCase();
  if (id === 'rietberg') return lang === 'en' ? 'Rietberg (Zürich)' : 'Rietberg (Zúrich)';
  if (id === 'cleveland') return 'Cleveland (CMA)';
  if (id === 'birmingham') return 'Birmingham (BMA)';
  if (id === 'mchap' || id.includes('chileno')) return 'MCHAP (Santiago)';
  return String(nombre || id).slice(0, 32);
}

function localizeCollection(col, lang = 'es', dbTranslations = null) {
  if (lang !== 'en') return col;
  const dbRow = dbTranslations?.get?.(`${col.id}:en`) || dbTranslations?.get?.(`${col.slug}:en`);
  let nombre = dbRow?.nombre || col.nombre;
  if (!dbRow?.nombre) {
    if (String(col.slug || '').includes('rietberg')) {
      nombre = 'Museum Rietberg, Zürich (Anne-Marie and Caspar Reinhart Collection)';
    } else if (String(col.slug || '').includes('cleveland')) {
      nombre = 'Cleveland Museum of Art (Art of the Americas)';
    } else if (String(col.slug || '').includes('birmingham')) {
      nombre = 'Birmingham Museum of Art (Pre-Columbian Art)';
    } else if (String(col.slug || '').includes('chileno') || String(col.slug || '').includes('mchap')) {
      nombre = 'Museo Chileno de Arte Precolombino (Santiago, Chile)';
    }
  }
  return {
    ...col,
    nombre,
    short_name: getCollectionShortName(col.museum_id || col.slug, nombre, 'en'),
  };
}

/** Respuesta pública: `db_id` es el id interno de PostgreSQL y solo sirve dentro del servidor. */
function toPublicArtwork(artwork) {
  if (!artwork || !('db_id' in artwork)) return artwork;
  const { db_id: _internal, ...publicArtwork } = artwork;
  return publicArtwork;
}

function localizeArtwork(artwork, lang = 'es', dbTranslations = null) {
  if (lang !== 'en') return toPublicArtwork(artwork);

  const dbRow =
    (artwork.db_id != null ? dbTranslations?.get?.(`${artwork.db_id}:en`) : null) ||
    dbTranslations?.get?.(`${artwork.inventory_number}:en`) ||
    dbTranslations?.get?.(`${artwork.id}:en`);

  const titleEn =
    dbRow?.titulo ||
    (artwork.title_original_lang === 'en' && artwork.title_original ? artwork.title_original : artwork.title_es);
  const cultureEn = dbRow?.estilo_cultura || artwork.culture;
  const placeEn = dbRow?.lugar_origen || (artwork.place_of_origin === 'Origen sin especificar' ? 'Origin not specified' : artwork.place_of_origin);
  const typeEn = dbRow?.tipo_objeto || OBJECT_TYPE_EN[artwork.object_type] || artwork.object_type;
  const materialEn = dbRow?.material_tecnica || translateMaterial(artwork.material, 'en');
  const regionEn = REGION_EN[artwork.region] || artwork.region;
  const eraEn = ERA_EN[artwork.era] || artwork.era;
  const dateLabelEn = translateDateLabel(artwork.date_label, 'en');
  const museumCountryEn =
    artwork.museum?.country === 'Suiza'
      ? 'Switzerland'
      : artwork.museum?.country === 'Estados Unidos'
        ? 'United States'
        : artwork.museum?.country === 'México'
          ? 'Mexico'
          : artwork.museum?.country === 'Perú'
            ? 'Peru'
            : artwork.museum?.country === 'Internacional'
              ? 'International'
              : artwork.museum?.country;

  const descEn =
    dbRow?.descripcion ||
    `${titleEn} (${cultureEn}). Type: ${typeEn}. Material: ${materialEn}. Preserved at ${artwork.museum?.name}.`;

  const dimensionsEn =
    artwork.dimensions === 'No publicadas en el registro abierto'
      ? 'Not published in open record'
      : artwork.dimensions === 'No publicadas en ficha Commons'
        ? 'Not published in Commons record'
        : artwork.dimensions === 'Escala monumental (no publicadas en ficha Commons)'
          ? 'Monumental scale (not published in Commons record)'
          : artwork.dimensions;

  return toPublicArtwork({
    ...artwork,
    museum: artwork.museum
      ? {
          ...artwork.museum,
          city: artwork.museum.city === 'Zúrich' ? 'Zurich' : artwork.museum.city,
          country: museumCountryEn,
        }
      : artwork.museum,
    title_es: titleEn,
    culture: cultureEn,
    place_of_origin: placeEn,
    region: regionEn,
    era: eraEn,
    date_label: dateLabelEn,
    object_type: typeEn,
    material: materialEn,
    dimensions: dimensionsEn,
    description_es: descEn,
  });
}

module.exports = {
  ERA_EN,
  REGION_EN,
  getCollectionShortName,
  localizeArtwork,
  toPublicArtwork,
  localizeCollection,
  translateDateLabel,
  translateMaterial,
};
