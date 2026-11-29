'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_SNAPSHOT_PATH = path.resolve(__dirname, '../data/catalog-snapshot.json');
const MAX_MEMORY_CONTRIBUTIONS = 500;

let cachedSnapshot = null;
let memoryContributions = null;
let nextContributionSeq = 1000;

function loadSnapshot(snapshotPath = process.env.SNAPSHOT_PATH || DEFAULT_SNAPSHOT_PATH) {
  if (cachedSnapshot && snapshotPath === (process.env.SNAPSHOT_PATH || DEFAULT_SNAPSHOT_PATH)) {
    return cachedSnapshot;
  }
  const raw = fs.readFileSync(snapshotPath, 'utf8');
  const parsed = JSON.parse(raw);
  const normalized = {
    generated_at: parsed.generated_at || new Date().toISOString(),
    collections: Array.isArray(parsed.collections) ? parsed.collections : [],
    artworks: Array.isArray(parsed.artworks) ? parsed.artworks : [],
    contributions: Array.isArray(parsed.contributions) ? parsed.contributions : [],
  };
  if (snapshotPath === (process.env.SNAPSHOT_PATH || DEFAULT_SNAPSHOT_PATH)) {
    cachedSnapshot = normalized;
  }
  return normalized;
}

const DEFAULT_ORIGIN_LANGUAGE_SEEDS = [
  {
    id: 901,
    objeto_id: null,
    artwork_external_id: 'birmingham-bma-1962-cocijo',
    autor_nombre: 'Xóchitl Martínez',
    comunidad_o_rol: 'Promotora cultural zapoteca, Valles Centrales de Oaxaca',
    tipo: 'nombre_originario',
    idioma: 'zap',
    contenido:
      'Pitao Cocijo / Guzii — En zapoteco (diidxazá), Cocijo nombra al rayo y la lluvia fertilizadora que enlaza los linajes de Monte Albán con el ciclo agrícola del maíz.',
    referencia_url: 'https://commons.wikimedia.org/wiki/File:Cocijo.jpg',
    created_at: '2026-11-24T11:05:00.000Z',
  },
  {
    id: 902,
    objeto_id: null,
    artwork_external_id: 'birmingham-bma-qero-inca',
    autor_nombre: 'Marisol Quispe Huamán',
    comunidad_o_rol: 'Investigadora quechuahablante de cultura material andina, Cusco',
    tipo: 'nombre_originario',
    idioma: 'qu',
    contenido:
      'Qiru (Qero) — En quechua (runasimi), nombra al vaso ceremonial de madera tallada empleado en pares (yanantin) para brindar con chicha (aqha) en rituales de reciprocidad.',
    referencia_url: 'https://commons.wikimedia.org/wiki/File:Cup_(Qero).jpg',
    created_at: '2026-11-25T10:15:00.000Z',
  },
  {
    id: 903,
    objeto_id: null,
    artwork_external_id: 'birmingham-bma-huehueteotl',
    autor_nombre: 'Citlali Hernández Téllez',
    comunidad_o_rol: 'Traductora náhuatl y divulgadora de iconografía mesoamericana',
    tipo: 'nombre_originario',
    idioma: 'nah',
    contenido:
      'Huehueteotl (Xiuhtecuhtli) — En náhuatl clásico significa literalmente "Dios Viejo" (huehue = anciano, teotl = deidad/energía sagrada), patrono del fuego del hogar y del centro del mundo.',
    referencia_url: 'https://commons.wikimedia.org/wiki/File:Head_of_Old_God,_Huehueteotl.jpg',
    created_at: '2026-11-25T16:40:00.000Z',
  },
  {
    id: 904,
    objeto_id: null,
    artwork_external_id: 'mchap-93192695',
    autor_nombre: 'Millaray Nahuelpán',
    comunidad_o_rol: 'Mediadora cultural mapuche (Ngulumapu / Santiago)',
    tipo: 'nombre_originario',
    idioma: 'arn',
    contenido:
      'Chemamüll (che = persona, mamüll = madera) — En mapudungun designa a la "persona de madera" tallada en roble pellín que señaliza y acompaña el descanso espiritual en los eltun (cementerios mapuches).',
    referencia_url: 'https://commons.wikimedia.org/wiki/File:Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg',
    created_at: '2026-11-27T12:20:00.000Z',
  },
];

function ensureMemoryContributions() {
  if (!memoryContributions) {
    const snap = loadSnapshot();
    const list = snap.contributions.map((c) => ({ ...c }));
    for (const seed of DEFAULT_ORIGIN_LANGUAGE_SEEDS) {
      const exists = list.some(
        (item) =>
          item.artwork_external_id === seed.artwork_external_id &&
          item.tipo === seed.tipo &&
          String(item.idioma || '').toLowerCase() === seed.idioma
      );
      if (!exists) {
        list.push({ ...seed });
      }
    }
    memoryContributions = list;
  }
  return memoryContributions;
}

function getContributionsForArtwork(artworkId, filters = {}) {
  const list = ensureMemoryContributions();
  const tipo = typeof filters.tipo === 'string' ? filters.tipo.trim().toLowerCase() : '';
  const idioma = typeof filters.idioma === 'string' ? filters.idioma.trim().toLowerCase() : '';

  return list
    .filter((c) => {
      if (c.artwork_external_id !== artworkId) return false;
      if (tipo && String(c.tipo || '').trim().toLowerCase() !== tipo) return false;
      if (idioma && String(c.idioma || '').trim().toLowerCase() !== idioma) return false;
      return true;
    })
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function addMemoryContribution(artworkId, payload) {
  const list = ensureMemoryContributions();
  nextContributionSeq += 1;
  const item = {
    id: nextContributionSeq,
    objeto_id: null,
    artwork_external_id: artworkId,
    autor_nombre: payload.autor_nombre,
    comunidad_o_rol: payload.comunidad_o_rol || null,
    tipo: payload.tipo,
    idioma: payload.idioma || 'es',
    contenido: payload.contenido,
    referencia_url: payload.referencia_url || null,
    created_at: new Date().toISOString(),
  };
  list.unshift(item);
  if (list.length > MAX_MEMORY_CONTRIBUTIONS) {
    list.length = MAX_MEMORY_CONTRIBUTIONS;
  }
  return item;
}

function resetSnapshotStore() {
  cachedSnapshot = null;
  memoryContributions = null;
}

module.exports = {
  DEFAULT_ORIGIN_LANGUAGE_SEEDS,
  DEFAULT_SNAPSHOT_PATH,
  addMemoryContribution,
  getContributionsForArtwork,
  loadSnapshot,
  resetSnapshotStore,
};
