'use strict';

const crypto = require('crypto');

/**
 * Decodifica un segmento URI de forma iterativa sin lanzar excepciones.
 */
function safeDecode(value) {
  let current = String(value || '');
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

/**
 * Normaliza un nombre de archivo de Commons al formato canónico usado para el hash MD5.
 */
function normalizeCommonsFilename(filename) {
  return safeDecode(filename)
    .replace(/^File:/i, '')
    .trim()
    .replace(/ /g, '_')
    .normalize('NFC');
}

/**
 * Calcula los dos niveles de carpeta MD5 usados por upload.wikimedia.org (`a/ab`).
 */
function computeCommonsHashPath(filename) {
  const canonical = normalizeCommonsFilename(filename);
  if (!canonical) return null;
  const hash = crypto.createHash('md5').update(canonical, 'utf8').digest('hex');
  return `${hash[0]}/${hash.slice(0, 2)}`;
}

/**
 * Codifica un nombre de archivo de Commons para ruta URL preservando caracteres válidos.
 */
function encodeCommonsFilename(filename) {
  const canonical = normalizeCommonsFilename(filename);
  return encodeURIComponent(canonical).replace(/%20/g, '_');
}

/**
 * Extrae el nombre de archivo de Commons desde una URL de upload/thumb/commons.
 */
function extractCommonsFilename(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    const pathname = parsed.pathname;
    const thumbMatch = pathname.match(/\/wikipedia\/commons\/thumb\/[0-9a-f]+\/[0-9a-f]+\/([^/]+)\/[^/]+$/i);
    if (thumbMatch) return normalizeCommonsFilename(thumbMatch[1]);

    const fullMatch = pathname.match(/\/wikipedia\/commons\/[0-9a-f]+\/[0-9a-f]+\/([^/]+)$/i);
    if (fullMatch) return normalizeCommonsFilename(fullMatch[1]);

    const wikiMatch = pathname.match(/\/wiki\/File:(.+)$/i);
    if (wikiMatch) return normalizeCommonsFilename(wikiMatch[1]);
  } catch {
    return null;
  }
  return null;
}

/**
 * Repara determinísticamente rutas de Wikimedia Commons con hash MD5 incorrecto (ej. `/7/78/`)
 * y elimina parámetros de rastreo `utm_*`. No altera URLs externas (Cloudinary, Cleveland, etc.).
 */
function repairWikimediaUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl || '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed.replace(/ /g, '%20');
  }

  if (!parsed.hostname.endsWith('wikimedia.org')) {
    return trimmed;
  }

  for (const key of [...parsed.searchParams.keys()]) {
    if (key.startsWith('utm_')) parsed.searchParams.delete(key);
  }

  const thumbMatch = parsed.pathname.match(/^(\/wikipedia\/commons\/thumb)\/([0-9a-f]+)\/([0-9a-f]+)\/([^/]+)\/([^/]+)$/i);
  if (thumbMatch) {
    const filename = normalizeCommonsFilename(thumbMatch[4]);
    const hashPath = computeCommonsHashPath(filename);
    const encodedName = encodeCommonsFilename(filename);
    const thumbTailRaw = safeDecode(thumbMatch[5]);
    const widthMatch = thumbTailRaw.match(/^(\d+px)-/i);
    const encodedTail = widthMatch
      ? `${widthMatch[1]}-${encodedName}`
      : encodeCommonsFilename(thumbTailRaw);
    if (hashPath) {
      parsed.pathname = `${thumbMatch[1]}/${hashPath}/${encodedName}/${encodedTail}`;
    }
    return parsed.toString();
  }

  const fullMatch = parsed.pathname.match(/^(\/wikipedia\/commons)\/([0-9a-f]+)\/([0-9a-f]+)\/([^/]+)$/i);
  if (fullMatch) {
    const filename = normalizeCommonsFilename(fullMatch[4]);
    const hashPath = computeCommonsHashPath(filename);
    const encodedName = encodeCommonsFilename(filename);
    if (hashPath) {
      parsed.pathname = `${fullMatch[1]}/${hashPath}/${encodedName}`;
    }
    return parsed.toString();
  }

  return parsed.toString();
}

/**
 * Construye una URL de miniatura Wikimedia de ancho `width` usando el hash MD5 reparado.
 */
function toWikimediaThumbUrl(rawUrl, width = 500) {
  const repaired = repairWikimediaUrl(rawUrl);
  if (!repaired) return '';
  try {
    const parsed = new URL(repaired);
    if (!parsed.hostname.endsWith('wikimedia.org')) return repaired;
    const fullMatch = parsed.pathname.match(/^\/wikipedia\/commons\/([0-9a-f]\/[0-9a-f]{2})\/([^/]+)$/i);
    if (fullMatch) {
      return `https://upload.wikimedia.org/wikipedia/commons/thumb/${fullMatch[1]}/${fullMatch[2]}/${width}px-${fullMatch[2]}`;
    }
    return repaired;
  } catch {
    return repaired;
  }
}

module.exports = {
  computeCommonsHashPath,
  encodeCommonsFilename,
  extractCommonsFilename,
  normalizeCommonsFilename,
  repairWikimediaUrl,
  toWikimediaThumbUrl,
};
