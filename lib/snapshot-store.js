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

function ensureMemoryContributions() {
  if (!memoryContributions) {
    const snap = loadSnapshot();
    memoryContributions = snap.contributions.map(c => ({ ...c }));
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
  DEFAULT_SNAPSHOT_PATH,
  addMemoryContribution,
  getContributionsForArtwork,
  loadSnapshot,
  resetSnapshotStore,
};
