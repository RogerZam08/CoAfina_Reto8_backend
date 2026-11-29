'use strict';

const crypto = require('crypto');

const DOCS_INLINE_CSS = `
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 980px; margin: 2rem auto; padding: 0 1.25rem; background: #faf8f5; color: #1f1b16; }
    h1 { font-size: 1.75rem; margin-bottom: .25rem; }
    .meta { color: #5c5349; margin-bottom: 1.5rem; }
    table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e4ddd3; border-radius: 8px; overflow: hidden; }
    th, td { text-align: left; padding: .75rem 1rem; border-bottom: 1px solid #eee7dd; vertical-align: top; }
    th { background: #f2ece3; font-size: .85rem; text-transform: uppercase; letter-spacing: .04em; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9rem; background: #f5f1ea; padding: .15rem .35rem; border-radius: 4px; }
    .badge { display: inline-block; font-size: .75rem; font-weight: 700; padding: .2rem .5rem; border-radius: 4px; color: #fff; }
    .badge-get { background: #1d6f42; }
    .badge-post { background: #8f3d2b; }
    a { color: #8f3d2b; }
  `;

const DOCS_STYLE_SHA256 = crypto.createHash('sha256').update(DOCS_INLINE_CSS, 'utf8').digest('base64');

function buildOpenApiSpec(serverUrl = 'http://localhost:3001') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Amatohtli API — Exploración Abierta Multimuseo (CoAfina 2026)',
      version: '2.2.0',
      description:
        'API REST de armonización patrimonial precolombina con soporte PostgreSQL (Supabase) y respaldo snapshot offline-first, ' +
        'integrando 4 museos (Museum Rietberg, Cleveland Museum of Art, Birmingham Museum of Art y Museo Chileno de Arte Precolombino), ' +
        'arquitectura multi-temática (AnexoAma26) y motor curatorial determinista 100% local.',
      license: { name: 'CC0 1.0 / CC BY 3.0 / CC BY-SA 4.0 / ISC' },
    },
    servers: [{ url: serverUrl }],
    paths: {
      '/api/health': {
        get: {
          summary: 'Estado del servidor, conectividad PostgreSQL o modo snapshot',
          responses: { 200: { description: 'Estado saludable' } },
        },
      },
      '/api/colecciones': {
        get: {
          summary: 'Lista las colecciones museísticas activas y su vía de ingesta',
          parameters: [{ name: 'lang', in: 'query', schema: { type: 'string', enum: ['es', 'en'], default: 'es' } }],
          responses: { 200: { description: 'Colecciones con conteo de obras' } },
        },
      },
      '/api/filters': {
        get: {
          summary: 'Facetas dinámicas y rango cronológico real para poblar filtros de exploración',
          parameters: [
            { name: 'coleccion_id', in: 'query', schema: { type: 'string' } },
            { name: 'museum', in: 'query', schema: { type: 'string' } },
            { name: 'lang', in: 'query', schema: { type: 'string', enum: ['es', 'en'], default: 'es' } },
          ],
          responses: { 200: { description: 'Facetas, year_min, year_max y total_sin_fecha' } },
        },
      },
      '/api/artworks': {
        get: {
          summary: 'Lista obras armonizadas con filtros, traducción ES/EN, ordenamiento y paginación opcional',
          parameters: [
            { name: 'coleccion_id', in: 'query', schema: { type: 'string' } },
            { name: 'museum', in: 'query', schema: { type: 'string' } },
            { name: 'region', in: 'query', schema: { type: 'string' } },
            { name: 'culture', in: 'query', schema: { type: 'string' } },
            { name: 'era', in: 'query', schema: { type: 'string' } },
            { name: 'channel', in: 'query', schema: { type: 'string', enum: ['catalog_api', 'commons_only', 'wikidata_commons'] } },
            { name: 'year_min', in: 'query', schema: { type: 'integer' } },
            { name: 'year_max', in: 'query', schema: { type: 'integer' } },
            { name: 'sin_fecha', in: 'query', schema: { type: 'boolean' } },
            { name: 'lang', in: 'query', schema: { type: 'string', enum: ['es', 'en'], default: 'es' } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'sort', in: 'query', schema: { type: 'string', enum: ['date_asc', 'date_desc', 'title', 'completeness'] } },
            { name: 'includeNonPrecolumbian', in: 'query', schema: { type: 'boolean', default: false } },
            { name: 'paginated', in: 'query', schema: { type: 'boolean' } },
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200 } },
          ],
          responses: { 200: { description: 'Arreglo ArtworkObject[] o respuesta paginada' } },
        },
      },
      '/api/artworks/{id}': {
        get: {
          summary: 'Obtiene una obra individual armonizada por su ID',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'lang', in: 'query', schema: { type: 'string', enum: ['es', 'en'], default: 'es' } },
          ],
          responses: {
            200: { description: 'Obra encontrada' },
            404: { description: 'Obra no encontrada' },
          },
        },
      },
      '/api/collections/readiness': {
        get: {
          summary: 'Diagnóstico de completitud de metadatos, fichas de datasets y recomendaciones institucionales',
          responses: { 200: { description: 'Reporte de apertura y armonización por museo' } },
        },
      },
      '/api/themes': {
        get: {
          summary: 'PoC multi-temática (AnexoAma26): colección activa arte-precolombino y temas extensibles PoC',
          parameters: [{ name: 'lang', in: 'query', schema: { type: 'string', enum: ['es', 'en'], default: 'es' } }],
          responses: { 200: { description: 'Catálogo de temas curatoriales activos y PoC' } },
        },
      },
      '/api/export/{format}': {
        get: {
          summary: 'Exportación de datos abiertos en JSON, CSV o GeoJSON',
          parameters: [
            { name: 'format', in: 'path', required: true, schema: { type: 'string', enum: ['json', 'csv', 'geojson'] } },
            { name: 'coleccion_id', in: 'query', schema: { type: 'string' } },
            { name: 'museum', in: 'query', schema: { type: 'string' } },
            { name: 'region', in: 'query', schema: { type: 'string' } },
            { name: 'culture', in: 'query', schema: { type: 'string' } },
            { name: 'year_min', in: 'query', schema: { type: 'integer' } },
            { name: 'year_max', in: 'query', schema: { type: 'integer' } },
            { name: 'sin_fecha', in: 'query', schema: { type: 'boolean' } },
            { name: 'lang', in: 'query', schema: { type: 'string', enum: ['es', 'en'] } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            200: { description: 'Archivo descargable en formato abierto' },
            400: { description: 'Formato no soportado' },
          },
        },
      },
      '/api/artworks/{id}/contributions': {
        get: {
          summary: 'Lista aportes comunitarios y notas curatoriales asociadas a una obra',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'tipo', in: 'query', schema: { type: 'string', enum: ['contexto_cultural', 'nombre_originario', 'correccion_ficha', 'memoria_oral'] } },
            { name: 'idioma', in: 'query', schema: { type: 'string', description: 'Código BCP-47/ISO (es, en, zap, qu, nah, arn, etc.)' } },
          ],
          responses: { 200: { description: 'Aportes comunitarios' }, 404: { description: 'Obra no encontrada' } },
        },
        post: {
          summary: 'Registra un nuevo aporte comunitario o corrección de ficha',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['autor_nombre', 'tipo', 'contenido'],
                  properties: {
                    autor_nombre: { type: 'string' },
                    comunidad_o_rol: { type: 'string' },
                    tipo: { type: 'string', enum: ['contexto_cultural', 'nombre_originario', 'correccion_ficha', 'memoria_oral'] },
                    idioma: { type: 'string' },
                    contenido: { type: 'string' },
                    referencia_url: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            201: { description: 'Aporte creado' },
            400: { description: 'Datos inválidos' },
            404: { description: 'Obra no encontrada' },
          },
        },
      },
      '/api/ai/guide': {
        post: {
          summary: 'Guía curatorial verificable 100% local (ranking BM25, sinónimos ES/EN/DE e intenciones)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['question'],
                  properties: {
                    question: { type: 'string' },
                    artworkId: { type: 'string' },
                    museum: { type: 'string' },
                    region: { type: 'string' },
                    lang: { type: 'string', enum: ['es', 'en'], default: 'es' },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'Respuesta determinista fundamentada con citas verificadas e intención' },
            400: { description: 'Pregunta vacía o inválida' },
          },
        },
      },
      '/api/proxy': {
        get: {
          summary: 'Proxy seguro de imágenes con allowlist HTTPS anti-SSRF y caché LRU',
          parameters: [{ name: 'url', in: 'query', required: true, schema: { type: 'string' } }],
          responses: {
            200: { description: 'Imagen binaria' },
            400: { description: 'URL inválida' },
            403: { description: 'Dominio o IP bloqueada por seguridad' },
          },
        },
      },
      '/api/openapi.json': {
        get: { summary: 'Especificación OpenAPI 3.1 en JSON', responses: { 200: { description: 'OpenAPI JSON' } } },
      },
      '/api/docs': {
        get: { summary: 'Visor HTML de documentación interactiva', responses: { 200: { description: 'Documentación HTML' } } },
      },
    },
  };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSwaggerHtml(spec) {
  const rows = Object.entries(spec.paths)
    .flatMap(([route, methods]) =>
      Object.entries(methods).map(([method, def]) => ({
        method: method.toUpperCase(),
        route,
        summary: def.summary || '',
      }))
    );

  const itemsHtml = rows
    .map(
      (r) =>
        `<tr><td><span class="badge badge-${escapeHtml(r.method.toLowerCase())}">${escapeHtml(r.method)}</span></td>` +
        `<td><code>${escapeHtml(r.route)}</code></td><td>${escapeHtml(r.summary)}</td></tr>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Amatohtli API — Documentación OpenAPI</title>
  <style>${DOCS_INLINE_CSS}</style>
</head>
<body>
  <h1>${escapeHtml(spec.info.title)}</h1>
  <p class="meta">Versión ${escapeHtml(spec.info.version)} · Especificación JSON: <a href="/api/openapi.json">/api/openapi.json</a></p>
  <p>${escapeHtml(spec.info.description)}</p>
  <table>
    <thead><tr><th>Método</th><th>Ruta</th><th>Descripción</th></tr></thead>
    <tbody>${itemsHtml}</tbody>
  </table>
</body>
</html>`;
}

module.exports = {
  DOCS_STYLE_SHA256,
  buildOpenApiSpec,
  escapeHtml,
  renderSwaggerHtml,
};
