# Documentación de Datasets Abiertos y Cobertura de Datos (Amatohtli · CoAfina 2026)

> **Entregable obligatorio del Reto (`DEBE` · Requisitos `RT1` y `RT2` del PDF, pág. 2)**
> Inventario formal de todos los datasets vinculados a **Amatohtli**, verificando cumplimiento de **Acceso Abierto (Open Access)**, licencias libres, formatos, tamaños aproximados, vías de ingesta y brechas conocidas bajo principio de honestidad metodológica.

---

## 1. Cumplimiento de Acceso Abierto (`RT1`)

Todos los conjuntos de datos integrados o referenciados en Amatohtli son **100% de Acceso Abierto (Open Access)** bajo licencias libres compatibles con reutilización educativa, académica, cultural y de repatriación digital (**CC0 1.0**, **CC BY 3.0 / 4.0** y **CC BY-SA 4.0**). Ningún dataset utiliza contenido privativo ni marcas de agua comerciales.

---

## 2. Ficha técnica obligatoria por dataset (`RT2`)

| # | Dataset / Colección | Enlace directo al repositorio | Descripción del contenido | Licencia libre | Formato(s) de archivo / API | Tamaño aproximado | Vía de ingesta (`ingestion_channel`) |
|---|---|---|---|---|---|---|---|
| **D1** | **Museum Rietberg — Colección Anne-Marie y Caspar Reinhart** | [Wikimedia Commons Category](https://commons.wikimedia.org/wiki/Category:Anne-Marie_und_Caspar_Reinhart_Collection_at_Museum_Rietberg,_Z%C3%BCrich) · [Mapa SPARQL Wikidata](https://w.wiki/QwUw) | Colección de artefactos arqueológicos y etnográficos donados por Anne-Marie y Caspar Reinhart al Museum Rietberg (Zúrich), mayoritariamente de culturas mesoamericanas y andinas (cerámica, lítica, textiles y orfebrería). | **CC0 1.0** (metadatos Wikidata y curaduría verificada) / **CC BY-SA 4.0 · CC0** (archivos Wikimedia Commons según plantilla). | MediaWiki Action API JSON, Wikidata Entity JSON, SPARQL JSON, volcado SQL (`museo_rietberg_pg.sql`) y snapshot JSON (`catalog-snapshot.json`). | **681 registros** originales (`680` activas precolombinas + `1` excluida Kuba `2025.336`; **`394 KB` / `~400 KB`** en `museo_rietberg_pg.sql` sin binarios; ~500 KB–9.5 MB por foto original en Commons). | `wikidata_commons` (Vía 3) |
| **D2** | **The Cleveland Museum of Art — Open Access (`Art of the Americas`)** | [API REST Open Access](https://openaccess-api.clevelandart.org/api/artworks/?department=Art+of+the+Americas&has_image=1&cc0=1) · [Repo GitHub OpenAccess](https://github.com/ClevelandMuseumArt/openaccess) | Subconjunto de arte precolombino y de las Américas del Cleveland Museum of Art (EE. UU.) con fotografía de alta resolución e información curatorial estructurada (cultura, datación, procedencia, medidas, enlace permanente). | **CC0 1.0 Universal** (Dedicación al Dominio Público). | API REST **JSON** + archivos oficiales CSV/JSON en GitHub + imágenes JPEG en `openaccess-cdn.clevelandart.org` y Wikimedia Commons. | **949 obras CC0** con imagen disponibles en el departamento *Art of the Americas* de la API; **`44` obras sincronizadas** en **Supabase vivo** y en `data/catalog-snapshot.json` (`6` en la muestra inicial `data/objects.json`). | `catalog_api` (Vía 1) |
| **D3** | **Birmingham Museum of Art — Arte Precolombino y de las Américas** | [Categoría Pre-Columbian Art en Commons](https://commons.wikimedia.org/wiki/Category:Pre-Columbian_art_in_the_Birmingham_Museum_of_Art) · [Categoría Art of the Americas en Commons](https://commons.wikimedia.org/wiki/Category:Art_of_the_Americas_in_the_Birmingham_Museum_of_Art) | Fotografías y fichas descriptivas en plantilla Wikitext/`extmetadata` de piezas precolombinas (Mesoamérica y Andes) custodiadas por el Birmingham Museum of Art (Alabama, EE. UU.) y publicadas directamente en Wikimedia Commons sin grafo completo en Wikidata. | **CC BY 3.0** (y licencias libres Wikimedia declaradas por archivo en Commons). | MediaWiki Action API **JSON** (`prop=imageinfo&iiprop=url\|size\|mime\|extmetadata`), Wikitext y JPEG en `upload.wikimedia.org` / `thumb.wikimedia.org`. | **`13` archivos** en Wikimedia Commons (**`13` filas activas en Supabase vivo** / **`12` piezas únicas curadas** en `data/catalog-snapshot.json`, `~25 KB` metadatos). | `commons_only` (Vía 2) |
| **D4** | **Directorio Wiki Loves Collective Memories & AnexoAma26** | [Campaña Wiki Loves Collective Memories](https://meta.wikimedia.org/wiki/Wiki_Loves_Collective_Memories) · [Instituciones con contenido libre](https://meta.wikimedia.org/wiki/Wiki_Loves_Collective_Memories/Institutions_with_Freely_Licensed_Content#Institutions_with_Freely_Licensed_Content) · [Preselección AnexoAma26](https://tinyurl.com/AnexoAma26) | Base colaborativa de instituciones museísticas internacionales con colecciones etnográficas y patrimoniales bajo licencias libres, junto con la preselección temática y de colecciones candidatas para escalar Amatohtli. | **CC BY-SA 4.0** (contenido editorial de Meta-Wiki). | Wikitext / HTML / Tablas estructuradas colaborativas (y enlaces a categorías Commons / SPARQL). | Catálogo vivo de referencia multi-institucional (< 1 MB de texto/metadatos). | Referencia para expansión multi-museo y multi-temática (`R9`) |
| **D5** | **Exportación Abierta Armonizada de Amatohtli (Derivado)** | Endpoints locales/API: `GET /api/export/json`, `GET /api/export/csv`, `GET /api/export/geojson` | Conjunto consolidado, deduplicado y armonizado bajo esquema `ArtworkObject` (**`737` activas / `738` filas totales en Supabase vivo**; **`736` activas / `737` totales en `catalog-snapshot.json`**), enriquecido con `completeness_score`, vía de ingesta, enlaces permanentes y coordenadas verificadas. | **CC0 1.0 / CC BY 3.0** (atribución y licencia por obra preservadas en campo `license`). | **JSON**, **CSV** (UTF-8 con BOM opcional) y **GeoJSON** (RFC 7946 `FeatureCollection`). | ~500 KB–2 MB según formato y filtros aplicados. | Salida abierta unificada (`RT1`/`RT2`) |

---

## 3. Detalle por colección y honestidad metodológica (Cobertura y Brechas)

### 3.1. Dataset D1 — Museum Rietberg, Zúrich (`wikidata_commons`)
- **Fuente original:** Donación Anne-Marie y Caspar Reinhart (`https://rietberg.ch/sammlungen/...`), migrada desde el prototipo BAM BUAP en `museo_rietberg_pg.sql` (**681 filas**).
- **Auditoría real de completitud (sobre las 681 filas SQL):**
  - `titulo`: 681/681 (100%), aunque **233 títulos** contenían vocabulario alemán sin traducir (`Figur`, `Gefäss`, `Schale`, `Gürtel`, `Gurt`, `Kopf`, `Gewebe`, `Stein`), normalizado por el diccionario determinista (`lib/german-normalizer.js`) preservando `title_original`.
  - `numero_inventario`: 681/681 (100%).
  - `url_objeto`: **678/681** (3 valores `NULL`, con respaldo a ficha de Wikimedia Commons).
  - `material_tecnica`: **678/681** (3 `NULL`).
  - `estilo_cultura`: **599/681** (**82 `NULL`**; 47 culturas distintas). La auditoría de solo lectura (`scripts/audit-cultures.js`) detectó **4 contradicciones cruzadas** en piezas `Cultura Calima` etiquetadas en Wikidata `P1071` como México (3 casos, p. ej. `2025.418`) o Perú (1 caso) en lugar de Colombia.
  - `lugar_origen`: **643/681** (**38 `NULL`**).
  - `fecha`: **631/681** (**50 `NULL`**; 308 con indicación `a. C.` y 2 en notación alemana `Jh`, p. ej. `"11.-15. Jh"`). En los registros heredados de Wikidata se detectaron **65 fechas `a. C.`** mal convertidas por el parser antiguo `CAST_YEAR_NATIVO` y rangos anómalos en dos figurillas Valdivia (`2025.614` y `2025.616`, originalmente `-2300..+2000` en Wikidata) y en la vasija Chimú (`2025.424`, `100..1470` en Q140161440 frente a `900..1470` histórico), corregidos en la capa curatorial.
  - `autor`: **0/681** (100% `NULL`, habitual en arte precolombino no atribuido individualmente).
  - **Exclusión curatorial documentada:** la pieza **ID 172 (`2025.336`, *Vaso de madera con asa*, cultura `Kuba`, `República Democrática del Congo`)** pertenece al acervo africano de la misma donación y no al patrimonio precolombino americano; se marca con `is_precolumbian = FALSE` en BD/snapshot para excluirla de la exploración por defecto sin borrar su rastro de auditoría.
  - **Integridad de imágenes:** **275 de 681 URLs (40.4%)** de `imagen_url` en el volcado original contenían un directorio MD5 `/7/78/` erróneo en `upload.wikimedia.org` (que provocaba `HTTP 404` en la descarga directa). Todas son reparables determinísticamente recalculando el hash MD5 del nombre de archivo (`lib/wikimedia-url.js`) y cuentan con respaldo secundario hacia `Special:FilePath` / Cloudinary de caché.

### 3.2. Dataset D2 — The Cleveland Museum of Art (`catalog_api`)
- **Fuente original:** API Open Access oficial (`https://openaccess-api.clevelandart.org/api/artworks/?department=Art+of+the+Americas&has_image=1&cc0=1`), sin necesidad de clave de API ni autenticación privativa.
- **Fortalezas:**
  - Licencia **CC0 1.0** explícita a nivel de API y CDN (`openaccess-cdn.clevelandart.org`).
  - Rangos cronológicos numéricos limpios (`creation_date_earliest` / `creation_date_latest`), medidas estructuradas, línea de crédito e historial de procedencia (`provenance`).
  - URLs permanentes estables (`https://www.clevelandart.org/art/<accession_number>`).
- **Brechas conocidas:**
  - Metadatos exclusivamente en **inglés**, requiriendo armonización y traducción al español conservando `title_original` (`title_original_lang: 'en'`).
  - Las piezas del conjunto curado inicial (p. ej. `1962.32`, `1940.509`, `1990.181`, `1990.180`, `1954.588`, `1995.244`) presentan **`wikidata_qid: null`** en la respuesta nativa de la API, evidenciando una oportunidad de vinculación hacia Wikidata para instituciones con catálogo propio.

### 3.3. Dataset D3 — Birmingham Museum of Art (`commons_only`)
- **Fuente original:** Categorías abiertas de Wikimedia Commons (`Category:Pre-Columbian_art_in_the_Birmingham_Museum_of_Art` / `Art_of_the_Americas_in_the_Birmingham_Museum_of_Art`), representativo de museos cuya puerta de entrada al ecosistema abierto es únicamente Wikimedia Commons.
- **Fortalezas:**
  - Fotografías de libre acceso hospedadas en la infraestructura de Wikimedia Commons (`upload.wikimedia.org` / `thumb.wikimedia.org`) con buckets Thumbor verificados (`500/960/1280/1920`).
  - Integración mediante pipeline de respaldo en capas (`sync-commons.js`: Wikidata → plantilla Wikitext → `extmetadata` y categorías) e ID estable `birmingham-db-<id>` cuando `numero_inventario` es `null`.
- **Brechas conocidas:**
  - Ausencia de ítems Wikidata vinculados en la mayoría de archivos (`wikidata_qid: null`), lo que reduce el soporte multilingüe automático.
  - Metadatos heterogéneos incrustados en texto libre dentro de descripciones HTML/Wikitext (p. ej. fechas `18 th century date QS:P571,+1750-00-00T00:00:00Z/7`, `200BCE-100CE`, `between 600 and 900 AD`, `circa 750 CE`, normalizadas determinísticamente en `lib/artwork-mapper.js`), parámetros de seguimiento `?utm_*` limpiados en ingesta/proxy, ausencia ocasional de `url_objeto` directo al catálogo institucional y variabilidad de licencias (`CC BY 3.0`, etc.).

---

## 4. Transparencia frente a ausencias: caso Amazonía y muestras verificadas

En el conjunto piloto curado (`data/objects.json`: **19 obras** = 13 Rietberg + 6 Cleveland), el mapa cultural exhibe **4 grandes áreas** (`Mesoamérica`, `Andes`, `Caribe`, `Amazonía`). Durante la curaduría inicial de las colecciones con licencia `CC0` y URL permanente verificada no se forzó la inclusión de piezas amazónicas con atribución dudosa o sin respaldo documental:

- En la muestra curada de 19 obras (`data/objects.json`), **Amazonía muestra `0` piezas de forma explícita y transparente** (*vitrina honesta*).
- En el archivo vivo en **PostgreSQL / Supabase** (**`737` obras activas precolombinas** = `680` Rietberg + `44` Cleveland + `13` Birmingham, más `1` excluida Kuba `2025.336` = **`738` totales**; con `54` piezas sin fecha y rango cronológico `-3500` a `1800`) y en el respaldo offline (`data/catalog-snapshot.json`: **`736` activas** = `680` Rietberg + `44` Cleveland + `12` Birmingham, `737` totales), las obras activas del snapshot se distribuyen en **`385` Mesoamérica**, **`329` Andes**, **`1` Caribe**, **`1` Amazonía** (`2025.447`, Brasil) y **`20` en `'Región por definir'`** (sin asignación ciega a `'Andes'`). Así se preservan con honestidad tanto las ausencias de la muestra inicial como el inventario real del catálogo ampliado.

---

## 5. Reproducibilidad de la ingesta y verificación

Todos los datasets pueden auditarse o sincronizarse localmente usando **Bun 1.4+** (o Node.js 22+ como respaldo) desde `/mnt/titi/Proyects/coafina/CoAfina_reto8_backend/`:

```bash
# Aplicar esquema aditivo/idempotente (sin DROP/TRUNCATE/DELETE) sobre Supabase vivo
bun run init-schema

# Ingesta Vía 1: Cleveland Museum of Art Open Access API (dry-run seguro o sincronización real)
bun run sync-cleveland -- --dry-run --limit 44
bun run sync-cleveland -- --limit 44

# Ingesta Vía 2: Birmingham Museum of Art en Wikimedia Commons (dry-run)
bun run scripts/sync-commons.js --category "Category:Pre-Columbian art in the Birmingham Museum of Art" --dry-run

# Auditoría de solo lectura de conflictos cultura ↔ lugar de origen (Wikidata)
bun run audit-cultures -- --culture Calima

# Reconstrucción determinista del snapshot offline-first (repara hashes MD5 + normaliza alemán)
bun run build-snapshot
```

Y mediante HTTP en el backend en ejecución:
- **Estado vivo (Supabase vs snapshot):** `GET /api/health`
- **Colecciones y facetas reales:** `GET /api/colecciones`, `GET /api/filters`
- **Auditoría de disponibilidad y fichas de datasets:** `GET /api/collections/readiness`
- **Descarga abierta armonizada:** `GET /api/export/json`, `GET /api/export/csv`, `GET /api/export/geojson`
