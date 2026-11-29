'use strict';

const dns = require('dns').promises;
const net = require('net');
const { repairWikimediaUrl } = require('./wikimedia-url');

const MAX_IMAGE_CACHE_SIZE = 200;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB hard cap per proxy fetch
const MAX_CACHEABLE_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB max buffer per cached item
const MAX_IMAGE_CACHE_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB total RAM cache budget
const CACHE_TTL_OK = 24 * 60 * 60 * 1000;
const CACHE_TTL_ERR = 10 * 60 * 1000;
const IMAGE_CACHE = new Map();
let currentCacheBytes = 0;

const ALLOWED_IMAGE_HOSTS = new Set([
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'thumb.wikimedia.org',
  'res.cloudinary.com',
  'openaccess-cdn.clevelandart.org',
]);

const ALLOWED_RASTER_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

function getAllowedCloudinaryClouds() {
  return (process.env.CLOUDINARY_CLOUD_NAMES || 'dknjjknco')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeProxyQuery(parsed, host) {
  if (host === 'commons.wikimedia.org') {
    const w = parsed.searchParams.get('width');
    parsed.search = '';
    if (w && /^\d+$/.test(w)) {
      const widthNum = Number(w);
      if (widthNum >= 16 && widthNum <= 4096) {
        parsed.searchParams.set('width', String(widthNum));
      }
    }
    return;
  }
  parsed.search = '';
}

function hasValidRasterMagicBytes(buffer, baseMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 3) return false;
  if (baseMime === 'image/jpeg' || baseMime === 'image/jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (baseMime === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (baseMime === 'image/gif') {
    if (buffer.length < 6) return false;
    const hdr = buffer.subarray(0, 6).toString('ascii');
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  if (baseMime === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (baseMime === 'image/avif') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(4, 8).toString('ascii') === 'ftyp' &&
      /^(?:avif|avis|mif1|msf1)$/.test(buffer.subarray(8, 12).toString('ascii'))
    );
  }
  return false;
}

function deleteLruEntry(key) {
  const existing = IMAGE_CACHE.get(key);
  if (!existing) return;
  currentCacheBytes = Math.max(0, currentCacheBytes - (existing.bytes || 0));
  IMAGE_CACHE.delete(key);
}

function clearImageCache() {
  IMAGE_CACHE.clear();
  currentCacheBytes = 0;
}

function setLruCache(key, entry) {
  deleteLruEntry(key);
  const bytes = entry.buffer ? entry.buffer.length : 0;
  const stored = { ...entry, bytes };
  IMAGE_CACHE.set(key, stored);
  currentCacheBytes += bytes;

  while (
    IMAGE_CACHE.size > MAX_IMAGE_CACHE_SIZE ||
    currentCacheBytes > MAX_IMAGE_CACHE_TOTAL_BYTES
  ) {
    const oldestKey = IMAGE_CACHE.keys().next().value;
    if (oldestKey === undefined) break;
    deleteLruEntry(oldestKey);
  }
}

function getLruCache(key) {
  const entry = IMAGE_CACHE.get(key);
  if (!entry) return null;
  IMAGE_CACHE.delete(key);
  IMAGE_CACHE.set(key, entry);
  return entry;
}

function isPrivateIpAddress(ip) {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (/^fe[89a-f]/i.test(lower) || lower.startsWith('ff')) return true;
    return false;
  }
  return true;
}

async function validateProxyUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, status: 400, message: 'URL inválida' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, status: 403, message: 'Solo se permiten URLs HTTPS hacia repositorios autorizados' };
  }
  if (parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) {
    return { ok: false, status: 403, message: 'URL no permitida por política de seguridad' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || net.isIP(host)) {
    return { ok: false, status: 403, message: 'Acceso denegado a direcciones internas o IP directa' };
  }
  if (!ALLOWED_IMAGE_HOSTS.has(host)) {
    return { ok: false, status: 403, message: `Dominio no autorizado en proxy de imágenes: ${host}` };
  }
  if (host === 'res.cloudinary.com') {
    const allowedPrefixes = getAllowedCloudinaryClouds().map((c) => `/${c}/image/upload/`);
    if (!allowedPrefixes.some((prefix) => parsed.pathname.startsWith(prefix))) {
      return { ok: false, status: 403, message: 'Ruta de Cloudinary fuera del repositorio autorizado' };
    }
  }

  normalizeProxyQuery(parsed, host);

  // Validación pre-fetch de todas las IPs resueltas + redirect: 'manual' en cada salto.
  // Nota: fetch() de Bun/Undici no expone socket pinning custom por DNS lookup, por lo que
  // mantenemos TTL acotado, allowlist estricta de CDN públicos y rechazo de redirecciones privadas.
  try {
    const resolved = await dns.lookup(host, { all: true });
    if (!resolved.length || resolved.some((r) => isPrivateIpAddress(r.address))) {
      return { ok: false, status: 403, message: 'Destino resuelto a una red privada no permitida' };
    }
  } catch {
    return { ok: false, status: 502, message: 'No se pudo resolver el host remoto' };
  }

  return { ok: true, url: repairWikimediaUrl(parsed.toString()) };
}

function getFilenameFromWikimediaUrl(rawUrl) {
  try {
    const pathname = new URL(rawUrl).pathname;
    let name = pathname.split('/').pop();
    for (let i = 0; i < 3; i++) {
      const next = decodeURIComponent(name);
      if (next === name) break;
      name = next;
    }
    return name;
  } catch {
    return null;
  }
}

async function queryCommonsApiUrl(filename) {
  if (!filename) return null;
  const apiUrl =
    'https://commons.wikimedia.org/w/api.php?' +
    new URLSearchParams({
      action: 'query',
      format: 'json',
      prop: 'imageinfo',
      iiprop: 'url',
      titles: `File:${filename}`,
      origin: '*',
    });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const resp = await fetch(apiUrl, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'AMATOHTLI-bot/2.0 (coafina2026)' },
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const pages = data?.query?.pages;
    if (!pages) return null;
    const page = Object.values(pages)[0];
    return page?.imageinfo?.[0]?.url ? repairWikimediaUrl(page.imageinfo[0].url) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readResponseWithLimit(resp, ctrl, maxBytes) {
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > maxBytes) {
      return { errorStatus: 413, errorMessage: 'La imagen descargada supera 10 MB' };
    }
    return { ok: true, buffer: buf };
  }

  const reader = resp.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        ctrl.abort();
        return { errorStatus: 413, errorMessage: 'La imagen descargada supera 10 MB' };
      }
      chunks.push(Buffer.from(value));
    }
    return { ok: true, buffer: Buffer.concat(chunks, totalBytes) };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore already released stream lock
    }
  }
}

async function safeFetchImage(startUrl, maxRedirects = 3) {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validation = await validateProxyUrl(currentUrl);
    if (!validation.ok) return { errorStatus: validation.status, errorMessage: validation.message };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const resp = await fetch(validation.url, {
        signal: ctrl.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'AMATOHTLI-proxy/2.0 (coafina2026)',
          Accept: 'image/webp,image/apng,image/*,*/*;q=0.8',
          Referer: 'https://commons.wikimedia.org/',
        },
      });
      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const loc = resp.headers.get('location');
        if (!loc) return { errorStatus: 502, errorMessage: 'Redirección sin destino' };
        currentUrl = new URL(loc, validation.url).toString();
        continue;
      }
      if (!resp.ok) return { errorStatus: resp.status, errorMessage: `HTTP ${resp.status}` };

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      const baseMime = contentType.split(';')[0].trim();
      if (!ALLOWED_RASTER_MIMES.has(baseMime)) {
        return { errorStatus: 415, errorMessage: 'El recurso remoto no es una imagen raster válida' };
      }

      const contentLength = Number(resp.headers.get('content-length') || '0');
      if (contentLength > MAX_IMAGE_BYTES) {
        return { errorStatus: 413, errorMessage: 'La imagen supera el tamaño máximo permitido (10 MB)' };
      }

      const bodyResult = await readResponseWithLimit(resp, ctrl, MAX_IMAGE_BYTES);
      if (!bodyResult.ok) return bodyResult;
      if (!hasValidRasterMagicBytes(bodyResult.buffer, baseMime)) {
        return { errorStatus: 415, errorMessage: 'Firma binaria incompatible con imagen raster declarada' };
      }

      return { ok: true, contentType: baseMime, buffer: bodyResult.buffer, resolvedUrl: validation.url };
    } catch (err) {
      return { errorStatus: 502, errorMessage: err.message };
    } finally {
      clearTimeout(timer);
    }
  }
  return { errorStatus: 502, errorMessage: 'Demasiadas redirecciones' };
}

const PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
  <rect width="400" height="300" fill="#f0ece2"/>
  <rect x="150" y="90" width="100" height="80" rx="8" fill="#d9d0bc" opacity="0.6"/>
  <circle cx="175" cy="115" r="12" fill="#a09080" opacity="0.5"/>
  <polygon points="150,170 200,120 250,170" fill="#a09080" opacity="0.4"/>
  <text x="200" y="215" text-anchor="middle" font-family="serif" font-size="13" fill="#7a6e5f">Imagen no disponible</text>
  <text x="200" y="235" text-anchor="middle" font-family="serif" font-size="10" fill="#a09080">Amatohtli · Archivo Abierto</text>
</svg>`;

function setSandboxHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

function sendPlaceholder(res) {
  setSandboxHeaders(res);
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('X-Image-Source', 'placeholder');
  return res.send(PLACEHOLDER_SVG);
}

async function imageProxy(req, res) {
  const rawUrl = req.query.url;
  if (!rawUrl || typeof rawUrl !== 'string') {
    return res.status(400).json({ error: 'Bad Request', message: 'Parámetro url requerido' });
  }

  const initialValidation = await validateProxyUrl(rawUrl);
  if (!initialValidation.ok) {
    return res.status(initialValidation.status).json({
      error: initialValidation.status === 403 ? 'Forbidden' : 'Bad Request',
      message: initialValidation.message,
    });
  }

  const cacheKey = initialValidation.url;
  const cached = getLruCache(cacheKey);
  if (cached) {
    const age = Date.now() - cached.ts;
    const ttl = cached.ok ? CACHE_TTL_OK : CACHE_TTL_ERR;
    if (age < ttl) {
      if (!cached.ok) return sendPlaceholder(res);
      if (cached.buffer) {
        setSandboxHeaders(res);
        res.setHeader('Content-Type', cached.contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('X-Image-Source', cached.resolvedUrl);
        res.setHeader('X-Image-Cache', 'HIT');
        return res.send(cached.buffer);
      }
    } else {
      deleteLruEntry(cacheKey);
    }
  }

  let fetched = await safeFetchImage(initialValidation.url);
  if (fetched.errorStatus === 403 || fetched.errorStatus === 400 || fetched.errorStatus === 413 || fetched.errorStatus === 415) {
    return res.status(fetched.errorStatus).json({ error: 'Proxy Rejected', message: fetched.errorMessage });
  }

  let resolvedUrl = fetched.resolvedUrl || initialValidation.url;
  if (!fetched.ok) {
    const filename = getFilenameFromWikimediaUrl(initialValidation.url);
    if (filename) {
      const commonsUrl = await queryCommonsApiUrl(filename);
      if (commonsUrl && commonsUrl !== initialValidation.url) {
        const retry = await safeFetchImage(commonsUrl);
        if (retry.ok) {
          fetched = retry;
          resolvedUrl = retry.resolvedUrl;
        }
      }
    }
  }

  if (fetched.ok) {
    const cacheable = fetched.buffer.length <= MAX_CACHEABLE_IMAGE_BYTES;
    if (cacheable) {
      setLruCache(cacheKey, {
        ok: true,
        contentType: fetched.contentType,
        buffer: fetched.buffer,
        resolvedUrl,
        ts: Date.now(),
      });
    }
    setSandboxHeaders(res);
    res.setHeader('Content-Type', fetched.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Image-Source', resolvedUrl);
    res.setHeader('X-Image-Cache', cacheable ? 'MISS' : 'BYPASS');
    return res.send(fetched.buffer);
  }

  setLruCache(cacheKey, { ok: false, resolvedUrl: null, buffer: null, ts: Date.now() });
  return sendPlaceholder(res);
}

module.exports = {
  ALLOWED_IMAGE_HOSTS,
  ALLOWED_RASTER_MIMES,
  IMAGE_CACHE,
  MAX_CACHEABLE_IMAGE_BYTES,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_CACHE_SIZE,
  MAX_IMAGE_CACHE_TOTAL_BYTES,
  clearImageCache,
  hasValidRasterMagicBytes,
  imageProxy,
  isPrivateIpAddress,
  readResponseWithLimit,
  safeFetchImage,
  validateProxyUrl,
};
