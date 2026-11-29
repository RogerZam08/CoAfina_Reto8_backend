# Amatohtli — Backend API, Armonización Multimuseo e Ingesta Abierta (CoAfina 2026 · Reto 08)

API REST en **Bun 1.4+ / Node.js + Express 5 + PostgreSQL (Supabase)** con respaldo **snapshot offline-first** automático, diseñada para integrar colecciones precolombinas procedentes de **4 museos reales** bajo **tres vías de publicación abierta**:

1. **Vía 1 (`catalog_api`) — Cleveland Museum of Art**: API Open Access oficial (`CC0 1.0`).
2. **Vía 2 (`commons_only`) — Birmingham Museum of Art & Museo Chileno de Arte Precolombino (`mchap`, Santiago de Chile)**: Wikimedia Commons directo con plantilla `{{Artwork}}` y `extmetadata` (`CC BY 3.0` / `CC BY-SA 4.0`).
3. **Vía 3 (`wikidata_commons`) — Museum Rietberg, Zürich**: Colección Anne-Marie y Caspar Reinhart vía Wikidata (`P195 Q668300`) + Wikimedia Commons (`CC0 1.0`).

---

## Arquitectura y Resiliencia

- **Modo dual PostgreSQL → Snapshot (`config/db.js` + `lib/snapshot-store.js`)**: Conecta a Supabase/PostgreSQL vivo cuando `DB_HOST` está configurado, y cae automáticamente al snapshot `data/catalog-snapshot.json` ante ausencia de credenciales o fallos de red (`0` errores 500 en demostración).
- **Motor Curatorial Determinista 100% Local (`lib/ai-guide.js`)**: Búsqueda ponderada estilo BM25 por campo, diccionario de sinónimos trilingüe (`ES`/`EN`/`DE`), detección de intenciones (`comparison`, `stats`, `chronology`, `catalog_search`) y respuesta bilingüe (`es`/`en`) sin llamadas externas ni llaves propietarias (`mode: "verified-local"`).
- **Paridad Bilingüe y Traducciones (`lib/translator.js`)**: Traducción determinista `ES ↔ EN` para regiones, eras, materiales, tipos y etiquetas de fecha (`?lang=es|en`), con lectura opcional de `objeto_traducciones` y `coleccion_traducciones` en PostgreSQL.
- **Reparación Wikimedia MD5 (`lib/wikimedia-url.js`) y Normalización (`lib/german-normalizer.js`, `lib/artwork-mapper.js`)**: Corrige hashes `/7/78/` rotos, limpia parámetros `?utm_*` en `upload.wikimedia.org` y `thumb.wikimedia.org`, limpia fechas `QS:P571` de Wikimedia/Birmingham y traduce términos alemanes residuales preservando `title_original`.
- **Seguridad Express 5 (`lib/create-app.js`, `views/api-view.js`)**: `helmet`, `compression`, `express-rate-limit`, CORS configurable (`CORS_ORIGINS`), anti-SSRF con allowlist HTTPS (`thumb.wikimedia.org`, `upload.wikimedia.org`, `res.cloudinary.com`, `openaccess-cdn.clevelandart.org`), caché LRU acotada en `/api/proxy`, protección `ADMIN_TOKEN` en `/api/check-urls` y errores JSON unificados.

---

## Requisitos y Arranque Rápido con Bun

- **Bun v1.4.5+** (compatible también con Node.js 22+)
- PostgreSQL 14+ / Supabase *(opcional gracias al snapshot offline-first)*

```bash
# 1. Instalar dependencias
bun install

# 2. Copiar variables de entorno (opcional; sin DB_HOST arranca en modo snapshot)
cp .env.example .env

# 3. Ejecutar suite completa de pruebas (aisladas en modo snapshot/mock, nunca mutan Supabase)
bun test

# 4. Levantar servidor (puerto 3001 por defecto)
bun run start
# o con recarga en desarrollo:
bun run dev
```

---

## Inicialización de PostgreSQL y Conectores de Ingesta

```bash
# Esquema unificado, aditivo e idempotente (colecciones, objetos, aportes_comunitarios, traducciones e índices GIN/FTS)
bun run init-schema

# Documentación técnica y de datasets consolidada en la raíz del workspace (../docs/)

# Vía 1: Ingesta desde Cleveland Open Access API (prueba sin escritura y real)
bun run sync-cleveland -- --dry-run --limit 20
bun run sync-cleveland -- --limit 44

# Vía 2 / Vía 3: Ingesta desde Wikimedia Commons + Wikidata
bun run sync-mchap -- --dry-run
bun run sync-mchap
bun run sync-commons -- --category "Category:Pre-Columbian art in the Birmingham Museum of Art" --dry-run
bun run sync-commons -- --category "Category:Anne-Marie und Caspar Reinhart Collection at Museum Rietberg, Zürich"

# Regenerar snapshot offline desde SQL + APIs abiertas
bun run build-snapshot

# Auditoría de culturas en solo lectura (BEGIN READ ONLY)
bun run audit-cultures
```

---

## Referencia de Endpoints API

| Método y Ruta | Descripción |
| :--- | :--- |
| `GET /api/health` | Estado de la API, modo (`postgres` \| `snapshot`), conteo y colecciones activas. |
| `GET /api/colecciones` | Lista colecciones activas (`?lang=es\|en`) con `short_name`, vía y conteo. |
| `GET /api/filters` | Facetas dinámicas (`regiones`, `culturas`, `materiales`, `tipos`, `year_min`, `year_max`, `total_sin_fecha`). |
| `GET /api/artworks` | Catálogo armonizado con filtros (`coleccion_id`, `museum`, `region`, `culture`, `era`, `channel`, `year_min`, `year_max`, `sin_fecha`, `lang`, `q`, `sort`, `includeNonPrecolumbian`) y proyección de tarjetas () con paginación opcional (`paginated=true&page=&limit=`). |
| `GET /api/artworks/:id` | Ficha individual completa de una obra (`?lang=es\|en`, `404` JSON si no existe). |
| `GET /api/collections/readiness` | Cobertura porcentual de metadatos por museo, fichas de datasets abiertos y recomendaciones institucionales. |
| `GET /api/themes` | PoC multi-temática (`AnexoAma26`, `?lang=es\|en`): colección activa `arte-precolombino` y temas PoC (`textiles-etnograficos`, `ceramica-tradicional-latam`). |
| `GET /api/export/:format` | Descarga Open Access en `json`, `csv` o `geojson` con los mismos filtros de `/api/artworks`. |
| `GET /api/artworks/:id/contributions` | Lista aportes comunitarios / nombres originarios / correcciones de ficha (soporta `?tipo=` e `?idioma=` con semillas `zap`, `qu`, `nah`, `arn`). |
| `POST /api/artworks/:id/contributions` | Registra un nuevo aporte comunitario validado (`201`). |
| `POST /api/ai/guide` | Guía curatorial determinista 100% local (`mode: "verified-local"`, `intent`, `citations`, `followUpQuestions`). |
| `GET /api/proxy?url=...` | Proxy seguro de imágenes con allowlist HTTPS anti-SSRF y caché LRU. |
| `GET /api/openapi.json` y `GET /api/docs` | Especificación OpenAPI 3.1 y documentación HTML interactiva. |
