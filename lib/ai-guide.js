'use strict';

function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const STOPWORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'en', 'con', 'por',
  'para', 'que', 'cual', 'cuales', 'como', 'donde', 'cuando', 'sobre', 'entre', 'y', 'o',
  'hay', 'tiene', 'tienen', 'acerca', 'muestra', 'obras', 'piezas', 'pieza', 'obra',
  'museo', 'museos', 'coleccion', 'colecciones', 'puedes', 'dime', 'explica', 'cuentame',
  'the', 'a', 'an', 'of', 'in', 'on', 'with', 'for', 'to', 'and', 'or', 'what', 'which',
  'where', 'when', 'how', 'are', 'is', 'about', 'show', 'me', 'tell', 'museum', 'museums',
  'artwork', 'artworks', 'piece', 'pieces', 'collection', 'collections',
]);

const SYNONYM_GROUPS = [
  ['vasija', 'vessel', 'vessels', 'gefass', 'gefäss', 'dreifussgefass', 'urna', 'urn', 'jar'],
  ['cuenco', 'bowl', 'bowls', 'schale'],
  ['oro', 'gold', 'orfebreria', 'tumbaga', 'metal', 'metalwork', 'metalurgia'],
  ['tejido', 'textil', 'textile', 'textiles', 'gewebe', 'wirkerei', 'tapiceria', 'poncho', 'faja', 'cinturon', 'gurtel', 'gurt'],
  ['piedra', 'stone', 'stein', 'caliza', 'limestone', 'volcanica', 'volcanic', 'jade', 'jadeite', 'jadeita'],
  ['ceramica', 'ceramic', 'ceramics', 'barro', 'arcilla', 'clay', 'earthenware', 'terracota', 'terracotta'],
  ['mascara', 'mask', 'maske', 'mumienmaske'],
  ['cuchillo', 'knife', 'tumi'],
  ['figura', 'figur', 'figurchen', 'figurine', 'figure', 'statue', 'escultura', 'sculpture'],
  ['colgante', 'pendant', 'pectoral', 'pektorale', 'adorno', 'ornament', 'nariguera'],
  ['vaso', 'cup', 'qero', 'kero', 'becher'],
  ['metate', 'grinding'],
  ['cabeza', 'head', 'kopf'],
  ['maya', 'mayan', 'chochola', 'jaina', 'peten', 'usumacinta'],
  ['azteca', 'aztec', 'mexica', 'quetzalcoatl'],
  ['nasca', 'nazca'],
  ['purepecha', 'tarasca', 'tarasco', 'michoacan'],
  ['taino', 'caribe', 'caribbean', 'antillas', 'antilles', 'espatula', 'spatula'],
  ['zapoteca', 'zapotec', 'cocijo', 'oaxaca'],
  ['birmingham', 'bma'],
  ['cleveland', 'cma'],
  ['rietberg', 'reinhart', 'zurich'],
  ['mchap', 'chileno', 'chile', 'santiago', 'mapuche', 'chemamull', 'diaguita', 'vergel', 'gorbea', 'huentelauquen', 'capuli', 'cupisnique', 'chorrera', 'quipu', 'atacama'],
];

const SYNONYM_INDEX = new Map();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    const norm = normalize(term);
    if (!SYNONYM_INDEX.has(norm)) SYNONYM_INDEX.set(norm, new Set());
    for (const peer of group) {
      SYNONYM_INDEX.get(norm).add(normalize(peer));
    }
  }
}

function tokenizeWords(text) {
  return normalize(text)
    .replace(/[^a-z0-9.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function tokenizeQuery(question) {
  const rawTokens = tokenizeWords(question).filter((t) => !STOPWORDS.has(t));
  const expanded = new Set(rawTokens);
  for (const tok of rawTokens) {
    const syns = SYNONYM_INDEX.get(tok);
    if (syns) syns.forEach((s) => expanded.add(s));
  }
  return [...expanded];
}

function detectIntent(question) {
  const q = normalize(question);
  if (/\b(?:comparar|compara|comparacion|comparativa|diferencia|diferencias|versus|vs|compare|comparison|difference|contrast)\b/.test(q) ||
      (/\brietberg\b/.test(q) && /\b(?:cleveland|birmingham)\b/.test(q)) ||
      (/\bcleveland\b/.test(q) && /\bbirmingham\b/.test(q))) {
    return 'comparison';
  }
  if (/\b(?:cuantos|cuantas|estadistica|estadisticas|conteo|totales|distribucion|licencia|licencias|vias|canales|completitud|amazonia|how many|stats|statistics|count|counts|license|licenses|channels|completeness|amazon)\b/.test(q)) {
    return 'stats';
  }
  if (/\b(?:antigua|antiguas|antiguo|antiguos|vieja|viejas|antiguedad|cronologia|cronologico|epoca|epocas|horizonte|horizontes|siglo|siglos|oldest|earliest|timeline|chronology|era|eras|century|centuries)\b/.test(q)) {
    return 'chronology';
  }
  return 'catalog_search';
}

function bm25TermScore(tf, docLen, avgDocLen, df, totalDocs, k1 = 1.2, b = 0.65) {
  if (tf <= 0 || totalDocs <= 0) return 0;
  const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
  const normLen = avgDocLen > 0 ? docLen / avgDocLen : 1;
  return idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * normLen)));
}

function buildSearchCorpus(artworks) {
  const docs = artworks.map((art) => {
    const fields = {
      inventory: tokenizeWords(art.inventory_number),
      title: tokenizeWords(`${art.title_es} ${art.title_original || ''}`),
      culture: tokenizeWords(art.culture),
      geo: tokenizeWords(`${art.place_of_origin} ${art.region}`),
      museum: tokenizeWords(`${art.museum?.name || ''} ${art.museum?.id || ''}`),
      material: tokenizeWords(`${art.material} ${art.object_type}`),
      desc: tokenizeWords(art.description_es),
    };
    const allTerms = new Map();
    for (const [fieldName, words] of Object.entries(fields)) {
      const counts = new Map();
      for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
      allTerms.set(fieldName, counts);
    }
    const totalLen = Object.values(fields).reduce((acc, arr) => acc + arr.length, 0);
    return { art, fields, allTerms, totalLen };
  });

  const totalDocs = docs.length || 1;
  const avgDocLen = docs.reduce((acc, d) => acc + d.totalLen, 0) / totalDocs;
  const df = new Map();
  for (const doc of docs) {
    const seen = new Set();
    for (const words of Object.values(doc.fields)) {
      for (const w of words) seen.add(w);
    }
    for (const w of seen) df.set(w, (df.get(w) || 0) + 1);
  }

  return { docs, df, totalDocs, avgDocLen };
}

const FIELD_WEIGHTS = {
  inventory: 6.0,
  title: 4.0,
  culture: 3.6,
  geo: 2.8,
  museum: 2.6,
  material: 2.2,
  desc: 1.2,
};

function scoreCorpusBM25(corpus, tokens, filters, wordCount) {
  const scored = [];
  for (const doc of corpus.docs) {
    const art = doc.art;
    if (filters.museum && normalize(art.museum?.id) !== normalize(filters.museum)) continue;
    if (filters.region && normalize(art.region) !== normalize(filters.region)) continue;

    let score = 0;
    if (filters.artworkId && art.id === filters.artworkId) score += 100;

    let matchedTerms = 0;
    for (const tok of tokens) {
      let matched = false;
      const docFreq = corpus.df.get(tok) || 1;
      for (const [fieldName, weight] of Object.entries(FIELD_WEIGHTS)) {
        const tfMap = doc.allTerms.get(fieldName);
        let tf = tfMap.get(tok) || 0;
        if (tf === 0 && tok.length >= 4) {
          for (const [term, count] of tfMap.entries()) {
            if (term.includes(tok)) tf += count * 0.6;
          }
        }
        if (tf > 0) {
          matched = true;
          score += weight * bm25TermScore(tf, doc.totalLen, corpus.avgDocLen, docFreq, corpus.totalDocs);
        }
      }
      if (matched) matchedTerms++;
    }
    if (wordCount >= 3 && matchedTerms < 2 && art.id !== filters.artworkId) continue;

    if (tokens.length === 0 && (filters.artworkId || filters.museum || filters.region)) {
      score += art.featured ? 8 : 3;
    }
    if (score > 0 && art.featured) score += 0.5;
    if (score > 0) scored.push({ art, score });
  }

  scored.sort((a, b) => b.score - a.score || (b.art.completeness_score || 0) - (a.art.completeness_score || 0));
  return scored.map((x) => x.art);
}

function toCitation(artwork) {
  return {
    id: artwork.id,
    title: artwork.title_es,
    museum: artwork.museum?.name || 'Museo asociado',
    inventory_number: artwork.inventory_number,
    source_url: artwork.source_url,
    culture: artwork.culture,
    region: artwork.region,
  };
}

function pickRepresentatives(artworks, limit = 6) {
  const byMuseum = new Map();
  for (const art of artworks) {
    const mid = art.museum?.id || 'rietberg';
    if (!byMuseum.has(mid)) byMuseum.set(mid, []);
    byMuseum.get(mid).push(art);
  }
  const picked = [];
  let idx = 0;
  while (picked.length < limit) {
    let added = false;
    for (const list of byMuseum.values()) {
      if (idx < list.length && picked.length < limit) {
        picked.push(list[idx]);
        added = true;
      }
    }
    if (!added) break;
    idx += 1;
  }
  return picked;
}

function synthesizeStatsAnswer(artworks, lang) {
  const byMuseum = new Map();
  const byRegion = new Map();
  const byLicense = new Map();

  for (const a of artworks) {
    const mName = a.museum?.name || a.museum?.id || 'Otro';
    const ch = a.ingestion_channel || 'wikidata_commons';
    const mEntry = byMuseum.get(mName) || { count: 0, channel: ch };
    mEntry.count += 1;
    byMuseum.set(mName, mEntry);

    byRegion.set(a.region, (byRegion.get(a.region) || 0) + 1);
    byLicense.set(a.license, (byLicense.get(a.license) || 0) + 1);
  }

  const amazonCount = byRegion.get('Amazonía') || 0;
  const museumSummary = [...byMuseum.entries()]
    .map(([name, info]) => `${name}: ${info.count} (${info.channel})`)
    .join('; ');
  const regionSummary = [...byRegion.entries()]
    .map(([reg, cnt]) => `${reg}: ${cnt}`)
    .join(', ');
  const licenseSummary = [...byLicense.entries()]
    .map(([lic, cnt]) => `${lic}: ${cnt}`)
    .join(', ');

  if (lang === 'en') {
    return (
      `Verified Amatohtli catalog summary (${artworks.length} active pre-Columbian artworks across ${byMuseum.size} museums):\n` +
      `• Museums & 3 ingestion channels: ${museumSummary}.\n` +
      `• Regional distribution: ${regionSummary} (Amazonía has ${amazonCount} verified record(s) in the catalog).\n` +
      `• Open licenses: ${licenseSummary}.`
    );
  }

  return (
    `Resumen verificado del catálogo Amatohtli (${artworks.length} obras precolombinas activas en ${byMuseum.size} museos):\n` +
    `• Museos y 3 vías de ingesta: ${museumSummary}.\n` +
    `• Distribución regional: ${regionSummary} (Amazonía cuenta con ${amazonCount} pieza(s) verificada(s) en el catálogo).\n` +
    `• Licencias abiertas: ${licenseSummary}.`
  );
}

function synthesizeComparisonAnswer(artworks, matched, lang) {
  const byMuseum = new Map();
  for (const a of artworks) {
    const mid = a.museum?.id || 'other';
    if (!byMuseum.has(mid)) {
      byMuseum.set(mid, {
        name: a.museum?.name || mid,
        channel: a.ingestion_channel,
        count: 0,
        completenessSum: 0,
        qids: 0,
        licenses: new Set(),
      });
    }
    const entry = byMuseum.get(mid);
    entry.count += 1;
    entry.completenessSum += a.completeness_score || 0;
    if (a.wikidata_qid) entry.qids += 1;
    entry.licenses.add(a.license);
  }

  const lines = [...byMuseum.values()].map((m) => {
    const avg = m.count ? Math.round(m.completenessSum / m.count) : 0;
    const lic = [...m.licenses].join('/');
    return lang === 'en'
      ? `• ${m.name} [${m.channel}]: ${m.count} artworks, ${avg}% avg. metadata completeness, ${m.qids} Wikidata QIDs, license ${lic}.`
      : `• ${m.name} [${m.channel}]: ${m.count} obras, ${avg}% completitud media, ${m.qids} con Wikidata QID, licencia ${lic}.`;
  });

  const sampleLine = matched.length
    ? (lang === 'en'
        ? `\nRepresentative citations: ${matched.slice(0, 3).map((m) => `${m.title_es} [${m.inventory_number}]`).join('; ')}.`
        : `\nEjemplos citados: ${matched.slice(0, 3).map((m) => `${m.title_es} [${m.inventory_number}]`).join('; ')}.`)
    : '';

  return `${lang === 'en' ? 'Cross-museum comparison across the 3 publication channels:' : 'Comparativa multimuseo entre las 3 vías de publicación:'}\n\n${lines.join('\n')}${sampleLine}`;
}

function synthesizeChronologyAnswer(matched, allArtworks, lang) {
  const pool = matched.length >= 2 ? matched : allArtworks;
  const dated = pool
    .filter((a) => typeof a.date_start === 'number')
    .sort((a, b) => a.date_start - b.date_start)
    .slice(0, 5);

  if (!dated.length) {
    return lang === 'en'
      ? 'No dated artworks matched your chronological query in the verified Amatohtli registry.'
      : 'No se encontraron obras con datación verificada para esa consulta cronológica.';
  }

  const lines = dated.map(
    (a) => `• ${a.title_es} (${a.culture}, ${a.date_label}, era ${a.era}) — ${a.museum?.name} [${a.inventory_number}].`
  );
  return `${lang === 'en' ? 'Oldest verified artworks matching the chronological query:' : 'Obras más antiguas verificadas en la línea de tiempo:'}\n\n${lines.join('\n')}`;
}

function buildFollowUpQuestions(intent, matched, lang) {
  const first = matched[0];
  if (lang === 'en') {
    if (intent === 'stats') {
      return [
        'Compare metadata completeness between Rietberg, Cleveland, Birmingham, and MCHAP (Santiago)',
        'Which are the oldest dated artworks in Amatohtli?',
        'What gold metalwork exists in the Cleveland Museum of Art?',
      ];
    }
    if (!first) {
      return [
        'What Mapuche or Diaguita works from MCHAP (Santiago) or Zapotec urns from Birmingham are preserved?',
        'How many artworks and licenses are registered across the 4 museums?',
        'Which are the oldest Formativo temprano ceramics?',
      ];
    }
    return [
      `What other ${first.culture} artworks exist across the 4 museums?`,
      'Compare the 4 museums across the 3 publication channels and their open licenses',
      'Which pieces represent the Caribbean or Mesoamerica?',
    ];
  }

  if (intent === 'stats') {
    return [
      'Compara la completitud de metadatos entre Rietberg, Cleveland, Birmingham y MCHAP (Santiago)',
      '¿Cuáles son las piezas más antiguas fechadas en Amatohtli?',
      '¿Qué piezas de oro conserva el Cleveland Museum of Art?',
    ];
  }
  if (!first) {
    return [
      '¿Qué obras de MCHAP (Santiago) o del Birmingham Museum of Art están disponibles en Amatohtli?',
      '¿Cuántas obras, vías de ingesta y licencias hay entre los 4 museos?',
      '¿Cuáles son las figurillas más antiguas del Formativo temprano?',
    ];
  }
  return [
    `¿Qué otras obras de la cultura ${first.culture} existen en los 4 museos del archivo?`,
    'Compara las 3 vías de publicación entre Rietberg, Cleveland, Birmingham y MCHAP (Santiago)',
    '¿Qué piezas representan al Caribe o Mesoamérica en el catálogo abierto?',
  ];
}

function buildVerifiedLocalAnswer(question, intent, matched, allArtworks, lang) {
  if (intent === 'stats') {
    return synthesizeStatsAnswer(allArtworks, lang);
  }
  if (intent === 'comparison') {
    return synthesizeComparisonAnswer(allArtworks, matched, lang);
  }
  if (intent === 'chronology') {
    return synthesizeChronologyAnswer(matched, allArtworks, lang);
  }

  if (!matched.length) {
    if (lang === 'en') {
      return (
        `No verified record in Amatohtli matches "${question.trim()}". ` +
        `The catalog currently holds ${allArtworks.length} verified pre-Columbian artworks from Museum Rietberg (Zürich), ` +
        `Cleveland Museum of Art, Birmingham Museum of Art, and Museo Chileno de Arte Precolombino (Santiago). ` +
        `Try querying by culture (Maya, Chancay, Nasca, Mapuche, Diaguita, Zapoteca, Taíno, Inca), ` +
        `material (gold, ceramic, textile, stone), or museum.`
      );
    }
    return (
      `No consta en el registro verificado de Amatohtli ninguna obra que coincida directamente con "${question.trim()}". ` +
      `Actualmente el catálogo reúne ${allArtworks.length} obras precolombinas verificadas de Museum Rietberg (Zúrich), ` +
      `Cleveland Museum of Art, Birmingham Museum of Art y Museo Chileno de Arte Precolombino (Santiago). ` +
      `Intenta consultar por cultura (Maya, Chancay, Nasca, Mapuche, Diaguita, Zapoteca, Taíno, Inca), ` +
      `material (oro, cerámica, textil, jade) o museo.`
    );
  }

  const lines = matched.slice(0, 5).map((art) => {
    const channelLabel = art.ingestion_channel === 'catalog_api'
      ? (lang === 'en' ? 'Open API' : 'API abierta')
      : art.ingestion_channel === 'commons_only'
        ? 'Wikimedia Commons'
        : 'Wikidata + Commons';
    return (
      `• ${art.title_es} (${art.culture}, ${art.place_of_origin}, ${art.date_label}) — ` +
      `${art.material}; ${art.museum?.name} [${art.inventory_number ? `Inv. ${art.inventory_number}, ` : ''}${channelLabel}, ${art.license}].`
    );
  });

  const museumsInvolved = [...new Set(matched.map((m) => m.museum?.name).filter(Boolean))];
  const header = lang === 'en'
    ? (matched.length === 1
        ? `Verified record found at ${museumsInvolved[0] || 'the archive'}:`
        : `Found ${matched.length} verified matches across ${museumsInvolved.join(', ')} (top citations):`)
    : (matched.length === 1
        ? `Registro verificado encontrado en ${museumsInvolved[0] || 'el archivo'}:`
        : `Se encontraron ${matched.length} coincidencias verificadas en ${museumsInvolved.join(', ')} (citas principales):`);

  const footer = lang === 'en'
    ? 'Curatorial note: every statement comes strictly from harmonized museum records and persistent links (100% local deterministic engine).'
    : 'Nota curatorial: cada afirmación proviene exclusivamente de las fichas armonizadas y enlaces permanentes citados (motor determinista 100% local).';

  return `${header}\n\n${lines.join('\n')}\n\n${footer}`;
}

async function askCuratorialGuide(input, artworks = []) {
  const question = String(input?.question || '').trim();
  const lang = String(input?.lang || 'es').toLowerCase() === 'en' ? 'en' : 'es';
  const filters = {
    artworkId: input?.artworkId ? String(input.artworkId).trim() : null,
    museum: input?.museum ? String(input.museum).trim().toLowerCase() : null,
    region: input?.region ? String(input.region).trim() : null,
  };

  const intent = detectIntent(question);
  const tokens = tokenizeQuery(question);
  const corpus = buildSearchCorpus(artworks);
  const wordCount = new Set(tokenizeWords(question).filter(t => !STOPWORDS.has(t))).size;
  let matched = scoreCorpusBM25(corpus, tokens, filters, wordCount).slice(0, 6);

  if (intent === 'chronology') {
    const pool = matched.length >= 2 ? matched : artworks;
    matched = pool
      .filter((a) => typeof a.date_start === 'number')
      .sort((a, b) => a.date_start - b.date_start)
      .slice(0, 6);
  } else if ((intent === 'stats' || intent === 'comparison') && matched.length < 3) {
    matched = pickRepresentatives(artworks, 6);
  }

  return {
    answer: buildVerifiedLocalAnswer(question, intent, matched, artworks, lang),
    mode: 'verified-local',
    intent,
    citations: matched.map(toCitation),
    followUpQuestions: buildFollowUpQuestions(intent, matched, lang),
  };
}

module.exports = {
  askCuratorialGuide,
  buildSearchCorpus,
  detectIntent,
  tokenizeQuery,
};
