'use strict';

const CHANNEL_LABELS = {
  catalog_api: 'Vía 1 · Catálogo propio con API abierta',
  commons_only: 'Vía 2 · Wikimedia Commons directo (sin Wikidata)',
  wikidata_commons: 'Vía 3 · Wikidata + Wikimedia Commons',
};

const DEFAULT_DATASET_METADATA = {
  rietberg: {
    id: 'rietberg',
    name: 'Museum Rietberg, Zürich',
    city: 'Zúrich',
    country: 'Suiza',
    ingestion_channel: 'wikidata_commons',
    dataset: {
      url: 'https://commons.wikimedia.org/wiki/Category:Anne-Marie_und_Caspar_Reinhart_Collection_at_Museum_Rietberg,_Z%C3%BCrich',
      description: 'Colección Anne-Marie y Caspar Reinhart de arte precolombino en Wikidata (P195 Q668300) y Wikimedia Commons.',
      license: 'CC0 1.0',
      format: 'MediaWiki JSON API + Wikidata SPARQL/Wikibase + SQL dump',
      approx_size: '681 registros (680 precolombinos + 1 excluido Kuba 2025.336), ~400 KB metadatos',
    },
  },
  cleveland: {
    id: 'cleveland',
    name: 'Cleveland Museum of Art',
    city: 'Cleveland',
    country: 'Estados Unidos',
    ingestion_channel: 'catalog_api',
    dataset: {
      url: 'https://openaccess-api.clevelandart.org/api/artworks/?department=Art+of+the+Americas&has_image=1&cc0=1',
      description: 'API Open Access oficial del Cleveland Museum of Art filtrada al departamento Art of the Americas con licencia CC0.',
      license: 'CC0 1.0',
      format: 'REST JSON API + imágenes CDN/IIIF',
      approx_size: '949 obras CC0 disponibles en API (subconjunto curado integrado en Amatohtli)',
    },
  },
  birmingham: {
    id: 'birmingham',
    name: 'Birmingham Museum of Art',
    city: 'Birmingham',
    country: 'Estados Unidos',
    ingestion_channel: 'commons_only',
    dataset: {
      url: 'https://commons.wikimedia.org/wiki/Category:Pre-Columbian_art_in_the_Birmingham_Museum_of_Art',
      description: 'Fotografías y plantillas {{Artwork}} en Wikimedia Commons del Birmingham Museum of Art sin ítems enlazados en Wikidata.',
      license: 'CC BY 3.0',
      format: 'MediaWiki JSON API (imageinfo + extmetadata + wikitext)',
      approx_size: '13 archivos Wikimedia Commons (12 piezas únicas en snapshot), ~25 KB metadatos',
    },
  },
  mchap: {
    id: 'mchap',
    name: 'Museo Chileno de Arte Precolombino',
    city: 'Santiago',
    country: 'Chile',
    ingestion_channel: 'commons_only',
    dataset: {
      url: 'https://commons.wikimedia.org/wiki/Category:Museo_Chileno_de_Arte_Precolombino',
      description: 'Colección latinoamericana del Museo Chileno de Arte Precolombino (Santiago, Chile) documentada en Wikimedia Commons bajo licencias libres.',
      license: 'CC BY-SA 4.0 / CC BY-SA 3.0',
      format: 'MediaWiki JSON API (imageinfo + extmetadata)',
      approx_size: '15 piezas precolombinas verificadas (de 64 archivos en categoría Commons), ~35 KB metadatos',
    },
  },
};

function pct(count, total) {
  if (!total) return 0;
  return Math.round((count / total) * 100);
}

function buildMuseumRecommendations(museumId, coverage, total) {
  const recs = [];
  if (coverage.wikidata_qid < 80) {
    recs.push({
      priority: 'alta',
      area: 'identificadores',
      title: 'Vincular piezas con ítems estructurados en Wikidata',
      detail: `Solo ${coverage.wikidata_qid}% de ${total} obras cuentan con wikidata_qid; enlazar P195 y P217 habilita consultas federadas SPARQL.`,
    });
  }
  if (coverage.place_of_origin < 95 || coverage.coordinates < 95) {
    recs.push({
      priority: 'alta',
      area: 'georreferenciacion',
      title: 'Normalizar lugar de origen y coordenadas históricas',
      detail: `Procedencia verificada en ${coverage.place_of_origin}% y coordenadas en ${coverage.coordinates}%; evita atribución ambigua a nivel país.`,
    });
  }
  if (museumId === 'rietberg') {
    recs.push({
      priority: 'media',
      area: 'curaduria_y_idioma',
      title: 'Depurar categorías y términos residuales en alemán',
      detail: 'Separar piezas no americanas de la categoría precolombina (ej. copa Kuba 2025.336) y traducir medidas/títulos técnicos al español.',
    });
  } else if (museumId === 'birmingham') {
    recs.push({
      priority: 'alta',
      area: 'publicacion_estructurada',
      title: 'Publicar números de inventario, API abierta y medidas métricas',
      detail: 'Actualmente las fichas viven en Wikitext con medidas en pulgadas y sin URL permanente individual en el catálogo del museo.',
    });
  } else if (museumId === 'mchap') {
    recs.push({
      priority: 'alta',
      area: 'datos_abiertos_latam',
      title: 'Publicar API abierta institucional y vincular piezas en Wikidata',
      detail: 'El Museo Chileno de Arte Precolombino aporta registros clave del Cono Sur y Andes; exponer API JSON/CSV y QIDs multiplicaría su reutilización abierta.',
    });
  } else if (museumId === 'cleveland') {
    recs.push({
      priority: 'media',
      area: 'reconciliacion_wikidata',
      title: 'Sincronizar QIDs de Wikidata y descriptores en español',
      detail: 'Su API CC0 entrega datación y dimensiones de alta calidad; agregar mapeo multilingüe y P195 en Wikidata potencia el descubrimiento latinoamericano.',
    });
  }
  if (coverage.dates < 95) {
    recs.push({
      priority: 'media',
      area: 'cronologia',
      title: 'Estandarizar rangos cronológicos con inicio/fin numérico',
      detail: `Cobertura temporal en ${coverage.dates}%; usar enteros negativos para a. C. evita colapsar siglos en valores ambiguos.`,
    });
  }
  return recs;
}

const INSTITUTIONAL_RECOMMENDATIONS = [
  {
    id: 'rec-publicacion-abierta',
    pillar: 'Publicación de datos y 3 vías',
    title: 'Exponer colecciones con API REST o sincronización Wikidata + Commons',
    summary: 'Combinar una API JSON abierta (estilo Cleveland Open Access) con depósitos estandarizados en Wikidata y Wikimedia Commons.',
    checklist: [
      'Usar licencias libres explícitas (CC0 1.0 o CC BY 4.0 / CC BY-SA 4.0) legibles por máquina.',
      'Incluir paginación, filtros por colección/cultura y endpoint de descarga masiva JSON/CSV/GeoJSON.',
      'Separar colecciones por ámbito geográfico/temático para evitar mezclas curatoriales.',
    ],
  },
  {
    id: 'rec-fotografia-calidad',
    pillar: 'Calidad fotográfica e IIIF',
    title: 'Servir imágenes de alta resolución con derivados estables',
    summary: 'Garantizar fotografías ≥ 1200 px de lado mayor, fondo neutro y URLs de miniaturas predecibles o manifiestos IIIF.',
    checklist: [
      'Publicar rutas canónicas verificadas (evitar cambios de ruta o hashes inconsistentes).',
      'Proveer al menos dos resoluciones: miniatura (400-800 px) e imagen completa para lupa curatorial.',
      'Adjuntar crédito fotográfico y licencia en metadatos EXIF/extmetadata.',
    ],
  },
  {
    id: 'rec-metadatos-minimos',
    pillar: 'Metadatos obligatorios',
    title: 'Completar el núcleo mínimo cultural, cronológico y material',
    summary: 'Cada registro público debe contener cultura/pueblo originario, lugar de origen, rango de fechas numérico, material, técnica y dimensiones métricas.',
    checklist: [
      'Separar date_start y date_end como enteros (negativos para a. C.) aparte de la etiqueta legible.',
      'Usar unidades métricas (cm/mm) en dimensiones y separar medidas del soporte/marco.',
      'Acompañar etiquetas en idioma local y español/lenguas de las comunidades de origen.',
    ],
  },
  {
    id: 'rec-armonizacion',
    pillar: 'Armonización entre museos',
    title: 'Alinear vocabularios con CIDOC-CRM, Dublin Core y propiedades Wikidata',
    summary: 'Mapear campos heterogéneos hacia propiedades comunes (P2596 cultura, P1071 lugar, P571 datación, P186 material, P217 inventario).',
    checklist: [
      'Normalizar variantes ortográficas (Nazca/Nasca, Huari/Wari, Purépecha/Tarasca).',
      'Declarar explicitamente ausencias de dato en lugar de inventar años o países por defecto.',
      'Mantener trazabilidad de procedencia (legacy vs wikidata vs catálogo propio).',
    ],
  },
  {
    id: 'rec-enlaces-permanentes',
    pillar: 'Enlaces permanentes y repatriación digital',
    title: 'Garantizar URIs persistentes hacia cada ficha individual',
    summary: 'Toda obra debe enlazarse mediante un identificador estable del museo y su QID de Wikidata para auditoría, cita académica y acceso comunitario.',
    checklist: [
      'Evitar URLs temporales de sesión o rutas que cambien al migrar el CMS del museo.',
      'Exponer el número de inventario oficial como clave secundaria estable.',
      'Habilitar espacios de diálogo y corrección con comunidades de origen y descendientes.',
    ],
  },
];

// Fuentes preseleccionadas en el Anexo §1.1 del reto, evaluadas en la revisión
// de fuentes (28-11-2026) pero TODAVÍA NO integradas al catálogo. Se reportan
// aparte de `collections` para no inflar total_museums ni los canales cubiertos.
const EVALUATED_SOURCES = [
  {
    id: 'met',
    name: 'The Metropolitan Museum of Art — Open Access (The Met)',
    city: 'Nueva York',
    country: 'Estados Unidos',
    status: 'evaluada_no_integrada',
    dataset: {
      url: 'https://github.com/metmuseum/openaccess',
      description:
        'Dataset abierto oficial con más de 470.000 registros y API pública sin clave (collectionapi.metmuseum.org). Subconjunto precolombino: 255 objetos en la versión anterior de Amatohtli.',
      license: 'CC0 1.0 (verificar isPublicDomain por objeto)',
      format: 'REST API JSON + CSV completo (MetObjects.csv)',
      approx_size: '470.000+ registros totales',
    },
    note: 'Integrable por API con el mismo patrón de la Vía 1 (Cleveland).',
  },
  {
    id: 'lacma',
    name: 'LACMA — Los Angeles County Museum of Art',
    city: 'Los Ángeles',
    country: 'Estados Unidos',
    status: 'evaluada_no_integrada',
    dataset: {
      url: 'https://unframed.lacma.org/2013/03/14/what-do-cats-have-to-do-with-it-welcome-to-our-new-collections-website/',
      description:
        'Cerca de 20.000 imágenes en alta resolución de obras en dominio público, de uso libre. Sin API pública ni descarga masiva: la reutilización aplica solo al subconjunto marcado «Public Domain High Resolution Image Available».',
      license: 'Dominio público SOLO en el subconjunto marcado — no es CC0 general',
      format: 'Collections Online en web (sin API pública encontrada)',
      approx_size: '~20.000 imágenes libres de ~80.000 obras en línea; 33 objetos en la versión anterior',
    },
    note: 'La licencia se verifica foto por foto antes de cualquier ingesta.',
  },
  {
    id: 'bern',
    name: 'Bernisches Historisches Museum (Berna)',
    city: 'Berna',
    country: 'Suiza',
    status: 'evaluada_no_publicable_como_abierta',
    dataset: {
      url: 'https://www.bhm.ch/de',
      description:
        'Unos 500.000 objetos en base interna (MuseumPlus). No se encontró programa de acceso abierto ni dataset descargable; las fotos en Wikimedia Commons llevan licencia por archivo (p. ej. CC BY del fotógrafo).',
      license: 'Sin dataset abierto verificado — licencia por confirmar, foto por foto',
      format: 'Sin publicación abierta encontrada',
      approx_size: '~500.000 objetos en total; 9 en la versión anterior, con licencia por confirmar',
    },
    note: 'NO presentar esta colección como datos abiertos hasta confirmar cada licencia.',
  },
];

function buildCollectionsReadiness(artworks = [], dbCollections = []) {
  const byMuseum = new Map();
  for (const [id, meta] of Object.entries(DEFAULT_DATASET_METADATA)) {
    byMuseum.set(id, { ...meta, dataset: { ...meta.dataset }, artworks: [] });
  }

  for (const col of dbCollections) {
    const slug = String(col.slug || '').toLowerCase();
    const id = slug.includes('rietberg')
      ? 'rietberg'
      : slug.includes('cleveland')
        ? 'cleveland'
        : slug.includes('birmingham')
          ? 'birmingham'
          : (slug.includes('mchap') || slug.includes('chileno'))
            ? 'mchap'
            : slug;
    if (!id) continue;
    const existing = byMuseum.get(id);
    if (existing) {
      if (col.dataset_url) existing.dataset.url = col.dataset_url;
      if (col.dataset_description) existing.dataset.description = col.dataset_description;
      if (col.dataset_format) existing.dataset.format = col.dataset_format;
      if (col.dataset_size_approx) existing.dataset.approx_size = col.dataset_size_approx;
      if (col.license) existing.dataset.license = col.license;
    } else {
      byMuseum.set(id, {
        id,
        name: col.nombre || id,
        city: col.city || '',
        country: col.country || 'Internacional',
        ingestion_channel: col.ingestion_channel || 'wikidata_commons',
        dataset: {
          url: col.dataset_url || '',
          description: col.dataset_description || col.nombre || '',
          license: col.license || 'CC0 1.0',
          format: col.dataset_format || 'JSON',
          approx_size: col.dataset_size_approx || 'N/D',
        },
        artworks: [],
      });
    }
  }

  for (const art of artworks) {
    const mid = art.museum?.id || 'rietberg';
    if (!byMuseum.has(mid)) {
      byMuseum.set(mid, {
        id: mid,
        name: art.museum?.name || mid,
        city: art.museum?.city || '',
        country: art.museum?.country || 'Internacional',
        ingestion_channel: art.ingestion_channel || 'wikidata_commons',
        dataset: {
          url: art.source_url || '',
          description: `Colección integrada desde ${art.museum?.name || mid}`,
          license: art.license || 'CC0',
          format: 'JSON',
          approx_size: 'Variable',
        },
        artworks: [],
      });
    }
    byMuseum.get(mid).artworks.push(art);
  }

  const collections = [...byMuseum.values()].map((entry) => {
    const list = entry.artworks;
    const total = list.length;
    const hasGap = (art, gapName) => Array.isArray(art.metadata_gaps) && art.metadata_gaps.includes(gapName);
    const countWith = (gapName) => list.filter((a) => !hasGap(a, gapName)).length;

    const coverage = {
      culture: pct(countWith('cultura'), total),
      place_of_origin: pct(countWith('lugar_origen'), total),
      coordinates: pct(countWith('coordenadas'), total),
      dates: pct(countWith('fecha_rango'), total),
      dimensions: pct(countWith('dimensiones'), total),
      material: pct(countWith('material'), total),
      permanent_url: pct(countWith('enlace_permanente'), total),
      wikidata_qid: pct(countWith('wikidata_qid'), total),
      explicit_license: pct(countWith('licencia_explicita'), total),
      high_res_image: pct(countWith('imagen_alta_resolucion'), total),
    };

    const avgCompleteness = total
      ? Math.round(list.reduce((acc, a) => acc + (a.completeness_score || 0), 0) / total)
      : 0;

    return {
      id: entry.id,
      name: entry.name,
      city: entry.city,
      country: entry.country,
      ingestion_channel: entry.ingestion_channel,
      ingestion_channel_label: CHANNEL_LABELS[entry.ingestion_channel] || entry.ingestion_channel,
      total_artworks: total,
      avg_completeness: avgCompleteness,
      coverage,
      dataset: entry.dataset,
      recommendations: buildMuseumRecommendations(entry.id, coverage, total),
    };
  });

  const totalArtworks = artworks.length;
  const avgOverall = totalArtworks
    ? Math.round(artworks.reduce((acc, a) => acc + (a.completeness_score || 0), 0) / totalArtworks)
    : 0;
  const channelsCovered = [...new Set(collections.filter((c) => c.total_artworks > 0).map((c) => c.ingestion_channel))];

  return {
    overall: {
      total_artworks: totalArtworks,
      total_museums: collections.filter((c) => c.total_artworks > 0).length,
      avg_completeness: avgOverall,
      channels_covered: channelsCovered,
    },
    collections,
    evaluated_sources: EVALUATED_SOURCES,
    institutional_recommendations: INSTITUTIONAL_RECOMMENDATIONS,
  };
}

module.exports = {
  CHANNEL_LABELS,
  EVALUATED_SOURCES,
  INSTITUTIONAL_RECOMMENDATIONS,
  buildCollectionsReadiness,
};
