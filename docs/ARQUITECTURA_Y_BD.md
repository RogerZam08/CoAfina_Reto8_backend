# Arquitectura Técnica, Modelo de Base de Datos y Política Curatorial (Amatohtli · CoAfina 2026)

> **Documentación técnica integral (`Variante 2` · Requisitos de BD de pág. 2 del PDF + `PUEDE` Escalabilidad Multi-temática `R9`)**
> Describe la arquitectura Full-Stack *Offline-First*, el pipeline de ingesta de las 3 vías, el esquema PostgreSQL idempotente, el contrato API REST/OpenAPI y la política de gobernanza curatorial.

---

## 1. Arquitectura General del Sistema

Amatohtli separa la **ingesta y armonización asíncrona** (ejecutada bajo demanda contra fuentes abiertas) de la **capa de lectura rápida y resiliente** (PostgreSQL en Supabase con respaldo automático en memoria vía `catalog-snapshot.json`), garantizando disponibilidad total durante demostraciones en vivo y navegación móvil de baja latencia.

### 1.1. Stack tecnológico, runtime y comandos principales
- **Runtime y gestor de paquetes principal:** **Bun 1.4+** (`bun install`, `bun run dev`, `bun test`, `bun run build`), manteniendo compatibilidad con **Node.js 22+** como respaldo estándar.
- **Frontend (`CoAfina_reto8_frontend`):** Vite 8 + React 19 + TypeScript (`strict: true`, `ES2023`) + Tailwind CSS v4 + React Router 8 + `@ui-sdk/react` + `motion`. Incluye soporte bilingüe **ES / EN** (`LanguageContext` + `lib/i18n.ts`), filtros avanzados (`year_min`, `year_max`, `sin_fecha`, colecciones cortas) y juegos educativos ampliados (*Guardián*, *Reto geográfico*, *Adivina la Cultura* y *¿De Dónde Es?*).
- **Backend (`CoAfina_reto8_backend`):** Express 5 + PostgreSQL (`pg`) + `helmet` + `compression` + `express-rate-limit`. **0% IA externa**: motor curatorial determinista 100% local (`lib/ai-guide.js`) basado en ranking BM25 ponderado por campo, diccionario trilingüe de sinónimos (`ES`/`EN`/`DE`) y detección de intenciones (`comparison`, `stats`, `chronology`, `catalog_search`), con latencia `< 5 ms`, cero alucinaciones, cero API keys propietarias y plena soberanía de datos.

```bash
# Backend (CoAfina_reto8_backend)
bun install
bun run dev      # bun --watch app.js en http://localhost:3001
bun test         # ejecuta suites en test/

# Frontend (CoAfina_reto8_frontend)
bun install
bun run dev      # servidor Vite con proxy /api -> http://localhost:3001
bun test         # ejecuta pruebas unitarias en lib/*.test.ts
bun run lint     # tsc --noEmit (strict: true)
bun run build    # vite build
```

### 1.2. Diagrama de Arquitectura (`flowchart LR`)

```mermaid
flowchart LR
  subgraph Sources["Fuentes Abiertas (3 Vías del Reto)"]
    V1["Vía 1: Catálogo API (Cleveland Open Access)"]
    V2["Vía 2: Wikimedia Commons (Birmingham)"]
    V3["Vía 3: Wikidata + Commons (Museum Rietberg)"]
  end

  subgraph Ingestion["Pipeline de Ingesta y Armonización (Backend CLI)"]
    SC["sync-cleveland.js"]
    SW["sync-commons.js"]
    NORM["Normalizadores (wikimedia-url.js MD5, german-normalizer.js, artwork-mapper.js)"]
    V1 --> SC --> NORM
    V2 --> SW --> NORM
    V3 --> SW
  end

  subgraph Storage["Persistencia Dual Resiliente (Supabase Live + Fallback)"]
    PG[("PostgreSQL en Supabase (colecciones, objetos, traducciones, aportes_comunitarios)")]
    SNAP["catalog-snapshot.json (Fallback automático Offline-First)"]
    NORM --> PG
    NORM --> SNAP
  end

  subgraph API["Backend API REST Express 5 (:3001)"]
    EP["/api/health, /api/colecciones, /api/filters, /api/artworks, /api/collections/readiness, /api/export/:format"]
    CONTRIB["GET/POST /api/artworks/:id/contributions"]
    PROXY["GET /api/proxy (Allowlist Anti-SSRF incl. thumb.wikimedia.org + Caché LRU)"]
    GUIDE["POST /api/ai/guide (Motor Determinista BM25 + Sinónimos + Intenciones, <5 ms)"]
    PG --> EP
    SNAP -.-> EP
    PG --> CONTRIB
    SNAP -.-> CONTRIB
    EP --> GUIDE
  end

  subgraph Client["Frontend SPA Vite + React (:3000)"]
    CURATED["data/objects.json (19 obras carga instantánea)"]
    CTX["CollectionContext + LanguageContext ES/EN (AbortController 6s)"]
    UI["4 Vistas, Filtros Año/Sin Fecha, Mapa, Línea Tiempo, /museums, Guía Verificable, Voces Plurales, Juegos"]
    CURATED --> CTX
    EP --> CTX
    CONTRIB --> UI
    GUIDE --> UI
    PROXY --> UI
    CTX --> UI
  end
```

---

## 2. Modelo de Base de Datos y Requisitos de Esquema (`Variante 2` + `R9`)

En la arquitectura original del prototipo BAM BUAP existía únicamente la tabla plana `objetos` (`museo_rietberg_pg.sql`) orientada a un solo museo. Para soportar las funcionalidades avanzadas de **CoAfina 2026** (multimuseo en 3 vías, auditoría de completitud, exclusión auditable de piezas fuera de ámbito, normalización bilingüe, voces plurales comunitarias y extensibilidad multi-temática), el esquema introduce las siguientes extensiones idempotentes (`scripts/init-schema.sql` y `scripts/migrate-colecciones.sql`).

### 2.1. Diagrama Entidad-Relación (`erDiagram`)

```mermaid
erDiagram
  COLECCIONES ||--o{ OBJETOS : "contiene (coleccion_id)"
  COLECCIONES ||--o{ COLECCION_TRADUCCIONES : "traduce (coleccion_id)"
  OBJETOS ||--o{ OBJETO_TRADUCCIONES : "traduce (objeto_id)"
  OBJETOS ||--o{ APORTES_COMUNITARIOS : "recibe (objeto_id)"

  COLECCIONES {
    int id PK
    text nombre
    text categoria_commons UK
    text slug UK
    text ingestion_channel "catalog_api, commons_only o wikidata_commons"
    text theme_slug "default: arte-precolombino"
    text city
    text country
    text dataset_url
    text dataset_format
    text dataset_size_approx
    text dataset_description
    text license
    timestamptz created_at
    timestamptz updated_at
  }

  COLECCION_TRADUCCIONES {
    int id PK
    int coleccion_id FK
    varchar idioma "es o en"
    text nombre
    text descripcion
  }

  OBJETOS {
    bigserial id PK
    int coleccion_id FK
    varchar url_objeto
    varchar titulo
    varchar titulo_es
    varchar autor
    varchar lugar_origen
    varchar estilo_cultura
    varchar fecha
    varchar tipo_objeto
    text material_tecnica
    varchar numero_inventario
    varchar dimensiones
    varchar creditos
    text otras_denominaciones
    text imagen_url
    varchar imagen_local
    varchar thumbnail_local
    text commons_title UK
    int commons_pageid
    text thumb_url
    int image_width
    int image_height
    text mime
    double lat
    double lon
    varchar wikidata_qid
    varchar license
    boolean is_precolombian "FALSE para Kuba 2025.336"
    text estilo_cultura_source "legacy o wikidata"
    text lugar_origen_source "legacy o wikidata"
  }

  OBJETO_TRADUCCIONES {
    bigserial id PK
    bigint objeto_id FK
    varchar idioma "es o en"
    varchar titulo
    varchar estilo_cultura
    varchar lugar_origen
    varchar tipo_objeto
    text material_tecnica
    text descripcion
  }

  APORTES_COMUNITARIOS {
    bigserial id PK
    bigint objeto_id FK
    text artwork_external_id "ID compuesto legible ej. rietberg-2025-614"
    varchar autor_nombre
    varchar comunidad_o_rol
    varchar tipo "contexto_cultural, nombre_originario, correccion_ficha o memoria_oral"
    varchar idioma
    text contenido
    text referencia_url
    timestamptz created_at
  }
```

### 2.2. Especificación de tablas e índices

1. **Tabla `colecciones`:**
   - Almacena cada institución/colección semilla (`rietberg`, `cleveland`, `birmingham`) y soporta futuras colecciones sin colisiones de `numero_inventario`.
   - Columnas clave añadidas:
     - `ingestion_channel`: registra explícitamente la vía de publicación (`'catalog_api'`, `'commons_only'`, `'wikidata_commons'`).
     - `theme_slug`: habilita la extensibilidad multi-temática (`'arte-precolombino'` por defecto; permite añadir otras temáticas de `AnexoAma26`).
     - `city`, `country`, `license`, `dataset_url`, `dataset_format`, `dataset_size_approx`, `dataset_description`: metadatos institucionales y de licencia para cumplir `RT2` desde la propia BD y servir `GET /api/collections/readiness`.

2. **Tabla `objetos`:**
   - Extiende el volcado inicial de 681 filas con columnas de Wikimedia (`commons_title`, `commons_pageid`, `thumb_url`, `image_width`, `image_height`, `mime`), geografía (`lat`, `lon`), procedencia de edición (`estilo_cultura_source`, `lugar_origen_source`) y las columnas nuevas del reto:
     - `wikidata_qid` (`VARCHAR(32)`): identificador Wikidata (`Q...`) preservado durante `sync-commons.js`.
     - `license` (`VARCHAR(100)`): licencia explícita por obra (`CC0 1.0`, `CC BY 3.0`, `CC BY 4.0`, `CC BY-SA 4.0`).
     - `is_precolombian` (`BOOLEAN NOT NULL DEFAULT TRUE`): bandera de alcance curatorial; permite marcar piezas no precolombinas (como la copa africana **Kuba `2025.336`**) en `FALSE` sin eliminar evidencia histórica.
     - `titulo_es` (`VARCHAR(512)`): título normalizado al español preservando el título original en `titulo` (`title_original`).
   - **Índices estratégicos:**
     - Índice único compuesto `uk_inventario_coleccion ON objetos (coleccion_id, numero_inventario)` (permite mismos números de inventario entre distintos museos).
     - Índice único parcial `objetos_commons_title_unique ON objetos (commons_title) WHERE commons_title IS NOT NULL`.
     - Índices B-tree sobre `coleccion_id` (`idx_objetos_coleccion_id`), `is_precolumbian` (`idx_objetos_precolumbian`), `estilo_cultura`, `lugar_origen`, `tipo_objeto`.
     - Índice `GIN` (`idx_objetos_search_fts`) de búsqueda de texto completo en español (`to_tsvector('spanish', ...)`).

3. **Tablas `coleccion_traducciones` y `objeto_traducciones` (paridad bilingüe `ES`/`EN`):**
   - `coleccion_traducciones` (`id`, `coleccion_id`, `idioma`, `nombre`, `descripcion`, clave única `(coleccion_id, idioma)`).
   - `objeto_traducciones` (`id`, `objeto_id`, `idioma`, `titulo`, `estilo_cultura`, `lugar_origen`, `tipo_objeto`, `material_tecnica`, `descripcion`, clave única `(objeto_id, idioma)`).
   - Se consultan de forma opcional desde `lib/translator.js` y se combinan con el traductor determinista `ES ↔ EN` para etiquetas, regiones, eras, materiales y tipos sin llamadas externas.

4. **Tabla `aportes_comunitarios` (requisito de BD para Variante 3 / Voces Plurales):**
   - Permite que comunidades de origen, hablantes de lenguas originarias e investigadores aporten contexto cultural, nombres originarios, memorias orales o sugerencias de corrección **sin sobrescribir** la ficha institucional original.
   - Indexada por `objeto_id` (`idx_aportes_objeto_id`) y `artwork_external_id` (`idx_aportes_artwork_ext_id`) para consulta rápida en la ficha de detalle.

### 2.3. Migración idempotente en Supabase vivo y modo fallback
- La ejecución de `scripts/init-schema.sql` (`bun run init-schema`) o `scripts/migrate-colecciones.js` es **100% aditiva e idempotente** sobre PostgreSQL en **Supabase vivo** (sin `DROP`, `TRUNCATE` ni `DELETE` sobre registros existentes): actualiza las colecciones existentes (`rietberg` y `birmingham`) por `slug ILIKE`, inserta `cleveland` solo si no existe, añade columnas e índices con `IF NOT EXISTS`, crea `aportes_comunitarios`, `coleccion_traducciones` y `objeto_traducciones`, y deja en vivo **738 filas / 737 obras activas** (`680` Rietberg + `13` Birmingham + `44` Cleveland + `1` excluida Kuba `2025.336`).
- Si `DB_HOST` no está configurado o PostgreSQL no responde durante una demo (o en suite `bun test` aislada), `lib/snapshot-store.js` activa automáticamente `data/catalog-snapshot.json` en modo `snapshot` (**737 filas / 736 activas**), manteniendo operativos todos los endpoints (incluyendo filtros `year_min`/`year_max`/`sin_fecha`/`lang`, exportación, aportes comunitarios en memoria y la guía curatorial determinista local).

---

## 3. Referencia de Endpoints API y Modelo `ArtworkObject`

### 3.1. Modelo `ArtworkObject` armonizado
Cada objeto retornado por `/api/artworks` y `/api/artworks/:id` mantiene compatibilidad 100% hacia atrás con `lib/schema.ts`:

- **Identidad y museo:** `id`, `inventory_number`, `museum: { id, name, city, country }`
- **Títulos bilingües:** `title_es` (compat. `title`), `title_original`, `title_original_lang` (`'de' | 'en' | 'es'`)
- **Contexto cultural y geográfico:** `culture`, `region` (`'Mesoamérica' | 'Andes' | 'Caribe' | 'Amazonía' | 'Región por definir'` — y `'África Central'` solo si se solicita explícitamente `includeNonPrecolumbian=true`), `place_of_origin`, `coordinates?: { lat: number; lon: number } | null`
- **Cronología:** `date_label` (compat. `date_display`), `date_start` (entero con signo o `null`), `date_end` (entero con signo o `null`), `era`
- **Materialidad y procedencia:** `object_type`, `material` (compat. `material_technique`), `dimensions`, `credits` (compat. `credit_line`), `description_es`
- **Trazabilidad abierta y media:** `source_url`, `wikidata_qid`, `license`, `image_full`, `image_thumb_400`, `image_fallback`
- **Campos enriquecidos CoAfina 2026:**
  - `ingestion_channel?: 'catalog_api' | 'commons_only' | 'wikidata_commons'`
  - `theme_slug?: string` (por defecto `'arte-precolombino'`)
  - `completeness_score?: number` (`0..100`)
  - `metadata_gaps?: string[]`

### 3.2. Catálogo completo de rutas REST (`http://localhost:3001`)

| Método y Ruta | Descripción | Parámetros / Payload | Respuesta clave |
|---|---|---|---|
| `GET /api/health` | Estado de servicio, modo BD (`postgres` en Supabase vivo o `snapshot`) y conteo por colección. | — | `200` `{ status: "ok", mode, dbConnected, totalArtworks, collections: [{ slug, name, count, ingestion_channel }], timestamp }` |
| `GET /api/colecciones` | Listado de colecciones activas con nombres cortos y localización ES/EN (paridad upstream). | `?lang=es\|en` | `200` `{ total, colecciones: [{ id, slug, museum_id, nombre, short_name, categoria_commons, ingestion_channel, total_objetos }] }` |
| `GET /api/filters` | Facetas disponibles dinámicas y rango cronológico real para filtros en cliente (paridad upstream). | `?coleccion_id=&museum=&lang=es\|en` | `200` `{ colecciones, regiones, culturas, materiales, tipos, channels, year_min, year_max, total_sin_fecha }` |
| `GET /api/artworks` | Catálogo armonizado con filtrado multimuseo, rango temporal, idioma y paginación opcional. | `?museum=&coleccion_id=&region=&culture=&era=&channel=&year_min=&year_max=&sin_fecha=true\|false&lang=es\|en&q=&sort=date_asc\|date_desc\|title\|completeness&includeNonPrecolumbian=false&paginated=true&page=1&limit=20` | Sin paginar: `ArtworkObject[]` + headers `X-Total-Count`, `X-Data-Source`. Paginado: `{ items, total, page, limit, totalPages, source }`. |
| `GET /api/artworks/:id` | Ficha completa de una obra individual (soporta localización `?lang=es\|en`). | `:id` (ej. `rietberg-2025-614`, `birmingham-db-...`) | `200` `ArtworkObject` o `404` JSON. |
| `GET /api/collections/readiness` | Auditoría viva de cobertura, vías de ingesta, datasets `RT2` y recomendaciones institucionales. | — | `200` `{ overall, collections: [{ ..., coverage, dataset, recommendations }], institutional_recommendations }` |
| `GET /api/export/:format` | Descarga abierta del catálogo filtrado con licencia y atribución. | `:format` (`json` \| `csv` \| `geojson`) + mismos query params de `/api/artworks` | Archivo descargable `application/json`, `text/csv` o `application/geo+json`. |
| `GET /api/artworks/:id/contributions` | Lista de aportes comunitarios (Voces Plurales) asociados a una obra. | `:id` | `200` `{ artworkId, total, items: Contribution[] }` |
| `POST /api/artworks/:id/contributions` | Registra un aporte comunitario validado. | Body JSON: `{ autor_nombre, comunidad_o_rol?, tipo, idioma?, contenido, referencia_url? }` | `201` `{ item: Contribution }` (`400` si inválido o vacío). |
| `POST /api/ai/guide` | **Motor curatorial determinista 100% local** (BM25 ponderado + sinónimos ES/EN/DE + intenciones, 0 IA externa, `< 5 ms`). | Body JSON: `{ question, artworkId?, museum?, region?, lang?: "es"\|"en" }` | `200` `{ answer, mode: "verified-local", intent, citations: [...], followUpQuestions: [...] }` |
| `GET /api/proxy` | Proxy seguro de imágenes con caché LRU acotada y validación anti-SSRF. | `?url=https://...` (allowlist estricta: `upload.wikimedia.org`, `commons.wikimedia.org`, `thumb.wikimedia.org`, `res.cloudinary.com`, `openaccess-cdn.clevelandart.org`; limpia `?utm_*`) | Binario `image/*` (`400`/`403` ante URLs locales, privadas o fuera de allowlist). |
| `GET /api/openapi.json` y `GET /api/docs` | Especificación OpenAPI 3.1 y documentación interactiva ligera. | — | JSON OpenAPI 3.1 / HTML visor. |

### 3.3. Seguridad, normalización y confiabilidad implementadas
- **Anti-SSRF y anti-OOM en `/api/proxy`:** bloqueo de protocolos distintos de `https:`, bloqueo de IPs privadas/loopback/link-local (`127.0.0.1`, `169.254.169.254`, `10.0.0.0/8`), allowlist estricta (`upload.wikimedia.org`, `commons.wikimedia.org`, `thumb.wikimedia.org`, `res.cloudinary.com`, `openaccess-cdn.clevelandart.org`), limpieza automática de `?utm_*`, validación de `Content-Type: image/*`, tope de tamaño de 10 MB y caché LRU acotada a 200 entradas.
- **Normalización de fechas heterogéneas (`lib/artwork-mapper.js`):** limpieza de cadenas `QS:P571` y espacios múltiples, soporte para `18 th century date QS:P571,+1750...`, `200BCE-100CE`, `between 600 and 900 AD`, `5th century CE`, `circa 750 CE`, notación alemana `Jh` / `v. Chr.` e identificador estable `birmingham-db-<id>` cuando `numero_inventario` es `null`.
- **Protección de red, aislamiento de pruebas y errores:** `helmet` (con `crossOriginResourcePolicy: 'cross-origin'`), `compression`, `express-rate-limit`, allowlist CORS configurable (`CORS_ORIGINS`), protección por `ADMIN_TOKEN` en `/api/check-urls`, manejadores globales 404/error que responden siempre en **JSON**, y aislamiento estricto de `bun test` (`NODE_ENV='test'` fuerza mocks/snapshot para no mutar Supabase vivo).

---

## 4. Política Curatorial, Identidad de Marca y Escalabilidad Multi-temática (`R9`)

> **Cumplimiento de criterio `PUEDE` del Reto Principal y `DEBERÍA` de Variante 1 (pág. 4 del PDF)**

### 4.1. Identidad de marca: *Amatohtli* y el sistema *Caliza y Obsidiana*
- **Significado y propósito:** Amatohtli articula la metáfora del códice abierto como espacio de encuentro entre la conservación material y las comunidades de origen. Su identidad visual (*Caliza y Obsidiana*, tipografía editorial `Newsreader` + `Plus Jakarta Sans` + `IBM Plex Mono`) evita la estética folclorizada o el catálogo técnico frío, tratando cada obra como documento histórico vivo.
- **Tono editorial:** riguroso en fechas/inventarios, transparente sobre vacíos y sesgos de origen, y respetuoso con la causa de **repatriación digital** y **datos abiertos**.

### 4.2. Gobernanza y escalabilidad multi-temática (`theme_slug` y `AnexoAma26`)
El PDF plantea si conviene combinar varias áreas temáticas en una sola instancia o adaptar el marco a otras colecciones del anexo `https://tinyurl.com/AnexoAma26`. La arquitectura soporta **ambos modelos mediante `theme_slug` en `colecciones`**:

1. **Modelo federado por portales temáticos (recomendado):** una sola plataforma/backend multi-colección segmentada por `theme_slug` (p. ej. `arte-precolombino`, `textiles-etnograficos`, `patrimonio-afrodescendiente`, `archivos-botanicos-historicos`). Cada temática define:
   - Su propio vocabulario controlado de regiones y eras cronológicas (evitando forzar categorías como `Formativo temprano` o `Mesoamérica` en colecciones de otra geografía o siglo).
   - Su propia identidad de portada y paleta de acento secundaria manteniendo el sistema base de accesibilidad (`WCAG AA >= 4.5:1`).
2. **Regla de no-mezcla silenciosa:** las consultas por defecto filtran por `theme_slug = 'arte-precolombino'`, impidiendo que colecciones de distinta naturaleza se mezclen sin contexto curatorial en el mismo mapa o línea de tiempo.

### 4.3. Política de selección, inclusión y exclusión (Caso Kuba `2025.336`)
Para admitir una colección o pieza en la vista activa se exigen cuatro criterios auditables:
1. **Licencia abierta verificable:** exclusivamente `CC0`, Dominio Público o `CC BY / CC BY-SA` explícitas.
2. **Trazabilidad mínima:** número de inventario institucional + URL permanente (`source_url` o ficha Wikimedia) + imagen legible.
3. **Pertinencia temática auditable (no borrado destructivo):**
   - En la categoría *Anne-Marie y Caspar Reinhart* del Museum Rietberg coexisten obras precolombinas con piezas africanas de la misma donación. En concreto, la pieza **`2025.336` (*Vaso de madera con asa*, cultura `Kuba`, República Democrática del Congo)** aparece en el volcado SQL (`id=172`).
   - **Política aplicada:** en lugar de borrar la fila de la base de datos (lo que rompería auditorías contra Wikimedia Commons), se marca **`is_precolombian = FALSE`**, excluyéndola por defecto de `GET /api/artworks` y del conteo público precolombino, pero conservando su trazabilidad con `?includeNonPrecolumbian=true`.
4. **Resolución conservadora de conflictos culturales:** ante discrepancias como las 4 piezas *Calima* anotadas con origen México/Perú en Wikidata (`audit-cultures.js`), se reporta la brecha antes de sobreescribir silenciosamente los datos de origen.

### 4.4. Moderación y pluralismo de aportes comunitarios (`aportes_comunitarios`)
- **Coexistencia no destructiva:** la ficha museográfica oficial (título original, inventario, créditos) nunca es borrada por un aporte comunitario; los registros de `aportes_comunitarios` se muestran en paralelo bajo cuatro categorías claras (`contexto_cultural`, `nombre_originario`, `correccion_ficha`, `memoria_oral`).
- **Trazabilidad y salvaguarda:** cada aporte se almacena en `aportes_comunitarios` (`id`, `objeto_id`, `artwork_external_id`, `autor_nombre`, `comunidad_o_rol`, `tipo`, `idioma`, `contenido`, `referencia_url`, `created_at`) con validación estricta en `POST /api/artworks/:id/contributions`. Como **extensión futura recomendada para producción**, puede añadirse una columna `estado` (`publicado | pendiente | oculto`) para habilitar flujos de revisión por curadores comunitarios y capítulos locales de Wikimedia (*Wiki Loves Collective Memories*), evitando vandalismo o desinformación mientras se garantiza voz abierta a comunidades descendientes.
