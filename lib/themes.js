'use strict';

function buildThemesPayload({ artworks = [], collections = [], lang = 'es' } = {}) {
  const isEn = String(lang || 'es').toLowerCase() === 'en';
  const activeArtworks = Array.isArray(artworks)
    ? artworks.filter((a) => a && a.is_precolumbian !== false)
    : [];
  const textiles = Array.isArray(artworks)
    ? artworks.filter((a) => a?.theme_slug === 'textiles-etnograficos')
    : [];

  const activeMuseumIds = new Set(activeArtworks.map((a) => a.museum?.id).filter(Boolean));
  const totalMuseums = activeMuseumIds.size || (Array.isArray(collections) ? collections.length : 0);

  const regionCounts = new Map();
  const typeCounts = new Map();
  for (const art of activeArtworks) {
    if (art.region) regionCounts.set(art.region, (regionCounts.get(art.region) || 0) + 1);
    if (art.object_type) typeCounts.set(art.object_type, (typeCounts.get(art.object_type) || 0) + 1);
  }
  const topRegions = [...regionCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([label]) => label);
  const topTypes = [...typeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([label]) => label);

  const activeSampleFacets =
    topRegions.length > 0 || topTypes.length > 0
      ? [...new Set([...topRegions, ...topTypes])]
      : isEn
        ? ['Mesoamerica', 'Central Andes', 'Ceramics', 'Textiles', 'Sculpture']
        : ['Mesoamérica', 'Andes Centrales', 'Cerámica', 'Textiles', 'Escultura'];

  const themes = [
    {
      slug: 'arte-precolombino',
      title: isEn ? 'Pre-Columbian Art' : 'Arte Precolombino',
      subtitle: isEn
        ? 'Active cross-museum curatorial corpus from the Americas prior to European contact'
        : 'Corpus curatorial activo multimuseo de América previo al contacto europeo',
      status: 'active',
      total_artworks: activeArtworks.length,
      total_museums: totalMuseums,
      curatorial_policy: isEn
        ? 'Includes archaeological and artistic works from indigenous American cultures dated prior to 1532–1600 CE across four harmonized museums (Rietberg, Cleveland, Birmingham, and MCHAP Santiago) under verified CC0, CC BY 3.0, or CC BY-SA (3.0/4.0) licenses.'
        : 'Integra obras arqueológicas y artísticas de culturas originarias americanas anteriores a 1532–1600 d. C. en cuatro museos armonizados (Rietberg, Cleveland, Birmingham y MCHAP Santiago) con licencias verificadas CC0, CC BY 3.0 o CC BY-SA (3.0/4.0).',
      inclusion_criteria: isEn
        ? [
            'Documented Mesoamerican, Andean, Intermediate, Circum-Caribbean, or Southern Cone pre-contact origin',
            'Open license verified against source (CC0 1.0, CC BY 3.0, or CC BY-SA (3.0/4.0))',
            'Accessible institutional image or repaired Wikimedia Commons / Open Access CDN binary URL',
            'Normalized cultural taxonomy, chronology, and geographic centroid or specific provenance',
          ]
        : [
            'Procedencia documentada en Mesoamérica, Andes Centrales, Área Intermedia, Caribe o Cono Sur prehispánico',
            'Licencia abierta verificada en fuente (CC0 1.0, CC BY 3.0 o CC BY-SA (3.0/4.0))',
            'Imagen institucional o URL Wikimedia Commons / Open Access verificada y resoluble',
            'Taxonomía cultural, cronología normalizada y coordenadas geográficas de origen',
          ],
      exclusion_examples: isEn
        ? [
            'Rietberg inv. 2025.336 — Kuba carved wooden cup with handle (DR Congo / Africa, is_precolumbian = false)',
            'Modern replicas labeled as contemporary reproductions on Wikimedia Commons',
            'Museum interior architecture or diplomatic event photos (e.g., Interior del Museo, Defense.gov)',
            'Colonial Viceregal or 19th–20th century paintings outside pre-contact chronology',
          ]
        : [
            'Rietberg inv. 2025.336 — Vaso de madera tallada con asa Kuba (R. D. del Congo / África, is_precolumbian = false)',
            'Réplicas modernas documentadas como reproducción contemporánea en Wikimedia Commons',
            'Fotografías de arquitectura interior del museo o visitas institucionales (p. ej. Defense.gov)',
            'Obras coloniales virreinales o pintura moderna de los siglos XIX–XX fuera de cronología',
          ],
      required_fields: [
        'id',
        'title_es',
        'culture',
        'region',
        'country',
        'date_label',
        'license',
        'image_thumb_400',
        'museum.id',
        'ingestion_channel',
      ],
      sample_facets: activeSampleFacets,
    },
    {
      slug: 'textiles-etnograficos',
      title: isEn ? 'World Ethnographic Textiles' : 'Textiles Etnográficos del Mundo',
      subtitle: isEn
        ? 'AnexoAma26 PoC — Reusing the same 5-pillar schema via theme_slug without changing core tables'
        : 'PoC AnexoAma26 — Reutilización del mismo esquema de 5 pilares vía theme_slug sin rediseñar tablas',
      status: 'poc',
      total_artworks: textiles.length,
      total_museums: new Set(textiles.map(a => a.museum?.id).filter(Boolean)).size,
      curatorial_policy: isEn
        ? 'Proof-of-concept theme demonstrating cross-continental extensibility: living and historical ethnographic textiles (Andean chuspas, Paracas/Chancay weaves, and world loom traditions) share the 5-pillar schema via theme_slug without touching core tables.'
        : 'Tema prueba de concepto que demuestra la extensibilidad transcontinental del modelo: textiles etnográficos vivos e históricos (chuspas andinas, gasas Chancay y tradiciones de telar del mundo) reutilizan el esquema de 5 pilares vía theme_slug sin rediseñar tablas.',
      inclusion_criteria: isEn
        ? [
            'Historical or living ethnographic textiles across the Americas, Africa, Asia, or Oceania',
            'Documented loom technique, natural fiber (camelid, cotton, raffia, silk), and community context',
            'Explicit open media license or community-approved educational circulation',
          ]
        : [
            'Textiles etnográficos históricos o vivos de América, África, Asia u Oceanía',
            'Técnica de telar, fibra natural (camélido, algodón, rafia, seda) y contexto comunitario documentado',
            'Licencia abierta explícita o autorización educativa de la comunidad portadora',
          ],
      exclusion_examples: isEn
        ? [
            'Unprovenanced industrial fast-fashion garments without ethnographic documentation',
            'Restricted sacred ritual attire lacking community consent for public digitization',
          ]
        : [
            'Prendas industriales sin trazabilidad etnográfica ni técnica tradicional',
            'Indumentaria ritual restringida sin consentimiento comunitario para difusión pública',
          ],
      required_fields: [
        'id',
        'title_es',
        'culture',
        'material',
        'technique',
        'country',
        'license',
        'theme_slug',
      ],
      sample_facets: isEn
        ? ['Raffia Plush', 'Backstrap Loom', 'Natural Dyes', 'Kuba (DR Congo)', 'Andean Chuspa']
        : ['Terciopelo de rafia', 'Telar de cintura', 'Tintes naturales', 'Kuba (R. D. del Congo)', 'Chuspa andina'],
    },
    {
      slug: 'ceramica-tradicional-latam',
      title: isEn
        ? 'Traditional Latin American Ceramics'
        : 'Cerámica Tradicional Latinoamericana',
      subtitle: isEn
        ? 'AnexoAma26 PoC — Living potter traditions with community authorship & origin-language terminology'
        : 'PoC AnexoAma26 — Alfarería viva con autoría comunitaria y nomenclatura en lenguas originarias',
      status: 'poc',
      total_artworks: 0,
      total_museums: 0,
      curatorial_policy: isEn
        ? 'Proof-of-concept theme connecting historical ceramic typologies with living Latin American workshops (Quinchamalí, Barro Negro de Oaxaca, Talavera Poblana, Mata Ortiz) through community contributions and Indigenous/local craft vocabularies.'
        : 'Tema prueba de concepto para articular tradiciones alfareras vivas de América Latina (Quinchamalí, San Bartolo Coyotepec, Talavera Poblana, Mata Ortiz) junto a vocabularios originarios y aportes comunitarios.',
      inclusion_criteria: isEn
        ? [
            'Documented living artisan, cooperative, or regional ceramic workshop provenance',
            'Traditional firing and burnishing techniques preserved across generations',
            'Attribution with CC BY 4.0 or explicit workshop credit plus origin-language vessel terms',
          ]
        : [
            'Autoría o taller regional documentado dentro de tradiciones alfareras vivas de América Latina',
            'Técnicas tradicionales de modelado, bruñido o quema transmitidas intergeneracionalmente',
            'Licencia CC BY 4.0 o atribución directa de taller con términos en lengua local u originaria',
          ],
      exclusion_examples: isEn
        ? [
            'Mass-produced tourist souvenirs with no traceable regional potter collective',
            'Commercial catalog photos without open reuse permissions',
          ]
        : [
            'Piezas seriadas industriales sin vínculo a taller ni tradición alfarera regional',
            'Fotografías comerciales de catálogo sin licencia abierta reutilizable',
          ],
      required_fields: [
        'id',
        'title_es',
        'creator',
        'culture',
        'material',
        'country',
        'origin_language_term',
        'theme_slug',
      ],
      sample_facets: isEn
        ? ['Quinchamalí (Chile)', 'Oaxaca Black Clay', 'Talavera (Puebla)', 'Mata Ortiz', 'Chulucanas']
        : ['Quinchamalí (Chile)', 'Barro Negro (Oaxaca)', 'Talavera (Puebla)', 'Mata Ortiz', 'Chulucanas'],
    },
  ];

  return {
    active_theme: 'arte-precolombino',
    themes,
  };
}

module.exports = {
  buildThemesPayload,
};
