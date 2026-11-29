-- =============================================================================
-- Amatohtli (CoAfina 2026 - Reto 08) — Esquema SQL Unificado, Aditivo e Idempotente
-- Compatible con PostgreSQL 14+ / Supabase (CERO DROP / TRUNCATE / DELETE)
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS colecciones (
  id                  SERIAL PRIMARY KEY,
  nombre              TEXT NOT NULL,
  categoria_commons   TEXT UNIQUE,
  slug                TEXT NOT NULL UNIQUE,
  ingestion_channel   TEXT NOT NULL DEFAULT 'wikidata_commons'
    CHECK (ingestion_channel IN ('catalog_api', 'commons_only', 'wikidata_commons')),
  theme_slug          TEXT NOT NULL DEFAULT 'arte-precolombino',
  city                TEXT,
  country             TEXT,
  dataset_url         TEXT,
  dataset_format      TEXT,
  dataset_size_approx TEXT,
  dataset_description TEXT,
  license             TEXT,
  created_at          TIMESTAMPTZ DEFAULT now(),
  updated_at          TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE colecciones ALTER COLUMN categoria_commons DROP NOT NULL;
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS ingestion_channel TEXT NOT NULL DEFAULT 'wikidata_commons';
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS theme_slug TEXT NOT NULL DEFAULT 'arte-precolombino';
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS country TEXT;
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS dataset_url TEXT;
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS dataset_format TEXT;
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS dataset_size_approx TEXT;
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS dataset_description TEXT;
ALTER TABLE colecciones ADD COLUMN IF NOT EXISTS license TEXT;

CREATE TABLE IF NOT EXISTS objetos (
  id                    BIGSERIAL PRIMARY KEY,
  coleccion_id          INT REFERENCES colecciones(id) ON DELETE RESTRICT,
  url_objeto            varchar(512) DEFAULT NULL,
  titulo                varchar(512) DEFAULT NULL,
  titulo_es             varchar(512) DEFAULT NULL,
  autor                 varchar(255) DEFAULT NULL,
  lugar_origen          varchar(255) DEFAULT NULL,
  estilo_cultura        varchar(255) DEFAULT NULL,
  fecha                 varchar(255) DEFAULT NULL,
  tipo_objeto           varchar(255) DEFAULT NULL,
  material_tecnica      text,
  numero_inventario     varchar(100) DEFAULT NULL,
  dimensiones           varchar(512) DEFAULT NULL,
  creditos              varchar(512) DEFAULT NULL,
  otras_denominaciones  text,
  imagen_url            text,
  imagen_local          varchar(255) DEFAULT NULL,
  thumbnail_local       varchar(255) DEFAULT NULL,
  commons_title         TEXT,
  commons_pageid        INT,
  thumb_url             TEXT,
  image_width           INT,
  image_height          INT,
  mime                  TEXT,
  lat                   DOUBLE PRECISION,
  lon                   DOUBLE PRECISION,
  wikidata_qid          VARCHAR(32),
  license               VARCHAR(100),
  is_precolumbian       BOOLEAN NOT NULL DEFAULT TRUE,
  estilo_cultura_source TEXT NOT NULL DEFAULT 'legacy',
  lugar_origen_source   TEXT NOT NULL DEFAULT 'legacy',
  descripcion           TEXT
);

ALTER TABLE objetos ADD COLUMN IF NOT EXISTS coleccion_id INT REFERENCES colecciones(id) ON DELETE RESTRICT;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS commons_title TEXT;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS commons_pageid INT;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS thumb_url TEXT;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS image_width INT;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS image_height INT;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS mime TEXT;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS lon DOUBLE PRECISION;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS estilo_cultura_source TEXT NOT NULL DEFAULT 'legacy';
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS lugar_origen_source TEXT NOT NULL DEFAULT 'legacy';
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS wikidata_qid VARCHAR(32);
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS license VARCHAR(100);
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS is_precolumbian BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS titulo_es VARCHAR(512);
ALTER TABLE objetos ADD COLUMN IF NOT EXISTS descripcion TEXT;

CREATE TABLE IF NOT EXISTS aportes_comunitarios (
  id                  BIGSERIAL PRIMARY KEY,
  objeto_id           BIGINT REFERENCES objetos(id) ON DELETE CASCADE,
  artwork_external_id TEXT NOT NULL,
  autor_nombre        VARCHAR(120) NOT NULL,
  comunidad_o_rol     VARCHAR(150),
  tipo                VARCHAR(40) NOT NULL
    CHECK (tipo IN ('contexto_cultural', 'nombre_originario', 'correccion_ficha', 'memoria_oral')),
  idioma              VARCHAR(32) NOT NULL DEFAULT 'es',
  contenido           TEXT NOT NULL,
  referencia_url      TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS coleccion_traducciones (
  id             SERIAL PRIMARY KEY,
  coleccion_id   INT NOT NULL REFERENCES colecciones(id) ON DELETE CASCADE,
  idioma         VARCHAR(10) NOT NULL,
  nombre         TEXT NOT NULL,
  descripcion    TEXT,
  source_hash    CHAR(64),
  proveedor      VARCHAR(50),
  estado         VARCHAR(20) NOT NULL DEFAULT 'automatica'
    CHECK (estado IN ('automatica', 'revisada')),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (coleccion_id, idioma)
);

ALTER TABLE coleccion_traducciones ADD COLUMN IF NOT EXISTS source_hash CHAR(64);
ALTER TABLE coleccion_traducciones ADD COLUMN IF NOT EXISTS proveedor VARCHAR(50);
ALTER TABLE coleccion_traducciones ADD COLUMN IF NOT EXISTS estado VARCHAR(20) NOT NULL DEFAULT 'automatica'
  CHECK (estado IN ('automatica', 'revisada'));
ALTER TABLE coleccion_traducciones ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS objeto_traducciones (
  id               BIGSERIAL PRIMARY KEY,
  objeto_id        BIGINT NOT NULL REFERENCES objetos(id) ON DELETE CASCADE,
  idioma           VARCHAR(10) NOT NULL,
  titulo           VARCHAR(512),
  estilo_cultura   VARCHAR(255),
  lugar_origen     VARCHAR(255),
  tipo_objeto      VARCHAR(255),
  material_tecnica TEXT,
  descripcion      TEXT,
  source_hash      CHAR(64),
  proveedor        VARCHAR(50),
  estado           VARCHAR(20) NOT NULL DEFAULT 'automatica'
    CHECK (estado IN ('automatica', 'revisada')),
  actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (objeto_id, idioma)
);

ALTER TABLE objeto_traducciones ADD COLUMN IF NOT EXISTS source_hash CHAR(64);
ALTER TABLE objeto_traducciones ADD COLUMN IF NOT EXISTS proveedor VARCHAR(50);
ALTER TABLE objeto_traducciones ADD COLUMN IF NOT EXISTS estado VARCHAR(20) NOT NULL DEFAULT 'automatica'
  CHECK (estado IN ('automatica', 'revisada'));
ALTER TABLE objeto_traducciones ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_objeto_traducciones_idioma ON objeto_traducciones(idioma);

-- Sincronización segura y sin duplicados de las 4 colecciones / 3 vías
DO $$
BEGIN
  -- 1. Museum Rietberg (wikidata_commons)
  IF EXISTS (SELECT 1 FROM colecciones WHERE slug ILIKE '%rietberg%') THEN
    UPDATE colecciones
    SET ingestion_channel = 'wikidata_commons',
        theme_slug = 'arte-precolombino',
        city = 'Zúrich',
        country = 'Suiza',
        dataset_url = 'https://commons.wikimedia.org/wiki/Category:Anne-Marie_und_Caspar_Reinhart_Collection_at_Museum_Rietberg,_Z%C3%BCrich',
        dataset_format = 'MediaWiki JSON API + Wikidata SPARQL/Wikibase',
        dataset_size_approx = '681 objetos (680 precolombinos + 1 excluido Kuba 2025.336), ~400 KB metadatos',
        dataset_description = 'Colección Anne-Marie y Caspar Reinhart en el Museum Rietberg de Zúrich con fichas vinculadas en Wikidata y Wikimedia Commons.',
        license = 'CC0 1.0',
        updated_at = now()
    WHERE slug ILIKE '%rietberg%';
  ELSE
    INSERT INTO colecciones (
      nombre, categoria_commons, slug, ingestion_channel, theme_slug,
      city, country, dataset_url, dataset_format, dataset_size_approx, dataset_description, license
    ) VALUES (
      'Museum Rietberg, Zürich (Anne-Marie und Caspar Reinhart Collection)',
      'Category:Anne-Marie und Caspar Reinhart Collection at Museum Rietberg, Zürich',
      'anne-marie-und-caspar-reinhart-collection-at-museum-rietberg-zurich',
      'wikidata_commons',
      'arte-precolombino',
      'Zúrich',
      'Suiza',
      'https://commons.wikimedia.org/wiki/Category:Anne-Marie_und_Caspar_Reinhart_Collection_at_Museum_Rietberg,_Z%C3%BCrich',
      'MediaWiki JSON API + Wikidata SPARQL/Wikibase',
      '681 objetos (680 precolombinos + 1 excluido Kuba 2025.336), ~400 KB metadatos',
      'Colección Anne-Marie y Caspar Reinhart en el Museum Rietberg de Zúrich con fichas vinculadas en Wikidata y Wikimedia Commons.',
      'CC0 1.0'
    );
  END IF;

  -- 2. Birmingham Museum of Art (commons_only)
  IF EXISTS (SELECT 1 FROM colecciones WHERE slug ILIKE '%birmingham%') THEN
    UPDATE colecciones
    SET ingestion_channel = 'commons_only',
        theme_slug = 'arte-precolombino',
        city = 'Birmingham',
        country = 'Estados Unidos',
        dataset_url = 'https://commons.wikimedia.org/wiki/Category:Pre-Columbian_art_in_the_Birmingham_Museum_of_Art',
        dataset_format = 'MediaWiki JSON API + Plantilla Artwork Wikitext/extmetadata',
        dataset_size_approx = '13 archivos Wikimedia Commons, ~25 KB metadatos',
        dataset_description = 'Obras precolombinas del Birmingham Museum of Art publicadas directamente en Wikimedia Commons sin ítems enlazados en Wikidata.',
        license = 'CC BY 3.0',
        updated_at = now()
    WHERE slug ILIKE '%birmingham%';
  ELSE
    INSERT INTO colecciones (
      nombre, categoria_commons, slug, ingestion_channel, theme_slug,
      city, country, dataset_url, dataset_format, dataset_size_approx, dataset_description, license
    ) VALUES (
      'Pre-Columbian art in the Birmingham Museum of Art',
      'Category:Pre-Columbian art in the Birmingham Museum of Art',
      'pre-columbian-art-in-the-birmingham-museum-of-art',
      'commons_only',
      'arte-precolombino',
      'Birmingham',
      'Estados Unidos',
      'https://commons.wikimedia.org/wiki/Category:Pre-Columbian_art_in_the_Birmingham_Museum_of_Art',
      'MediaWiki JSON API + Plantilla Artwork Wikitext/extmetadata',
      '13 archivos Wikimedia Commons, ~25 KB metadatos',
      'Obras precolombinas del Birmingham Museum of Art publicadas directamente en Wikimedia Commons sin ítems enlazados en Wikidata.',
      'CC BY 3.0'
    );
  END IF;

  -- 3. Cleveland Museum of Art (catalog_api)
  IF EXISTS (SELECT 1 FROM colecciones WHERE slug ILIKE '%cleveland%') THEN
    UPDATE colecciones
    SET ingestion_channel = 'catalog_api',
        theme_slug = 'arte-precolombino',
        city = 'Cleveland',
        country = 'Estados Unidos',
        dataset_url = 'https://openaccess-api.clevelandart.org/api/artworks/?department=Art+of+the+Americas&has_image=1&cc0=1',
        dataset_format = 'REST JSON Open Access API + IIIF/CDN',
        dataset_size_approx = '949 obras CC0 con imagen en Art of the Americas (subconjunto precolombino curado)',
        dataset_description = 'API abierta oficial del Cleveland Museum of Art con licencia CC0, datación numérica, dimensiones, procedencia e imágenes web/print.',
        license = 'CC0 1.0',
        updated_at = now()
    WHERE slug ILIKE '%cleveland%';
  ELSE
    INSERT INTO colecciones (
      nombre, categoria_commons, slug, ingestion_channel, theme_slug,
      city, country, dataset_url, dataset_format, dataset_size_approx, dataset_description, license
    ) VALUES (
      'Cleveland Museum of Art (Art of the Americas)',
      NULL,
      'cleveland-museum-of-art',
      'catalog_api',
      'arte-precolombino',
      'Cleveland',
      'Estados Unidos',
      'https://openaccess-api.clevelandart.org/api/artworks/?department=Art+of+the+Americas&has_image=1&cc0=1',
      'REST JSON Open Access API + IIIF/CDN',
      '949 obras CC0 con imagen en Art of the Americas (subconjunto precolombino curado)',
      'API abierta oficial del Cleveland Museum of Art con licencia CC0, datación numérica, dimensiones, procedencia e imágenes web/print.',
      'CC0 1.0'
    );
  END IF;

  -- 4. Museo Chileno de Arte Precolombino (commons_only, Santiago, Chile)
  IF EXISTS (SELECT 1 FROM colecciones WHERE slug ILIKE '%chileno%' OR slug ILIKE '%mchap%') THEN
    UPDATE colecciones
    SET nombre = 'Museo Chileno de Arte Precolombino',
        categoria_commons = 'Category:Museo_Chileno_de_Arte_Precolombino',
        slug = 'museo-chileno-de-arte-precolombino',
        ingestion_channel = 'commons_only',
        theme_slug = 'arte-precolombino',
        city = 'Santiago',
        country = 'Chile',
        dataset_url = 'https://commons.wikimedia.org/wiki/Category:Museo_Chileno_de_Arte_Precolombino',
        dataset_format = 'MediaWiki JSON API (imageinfo + extmetadata)',
        dataset_size_approx = '15 piezas precolombinas verificadas (de 64 archivos en categoría Commons), ~35 KB metadatos',
        dataset_description = 'Piezas precolombinas americanas y andinas del Museo Chileno de Arte Precolombino (Santiago, Chile) publicadas en Wikimedia Commons bajo licencias CC BY-SA.',
        license = 'CC BY-SA 4.0',
        updated_at = now()
    WHERE slug ILIKE '%chileno%' OR slug ILIKE '%mchap%';
  ELSE
    INSERT INTO colecciones (
      nombre, categoria_commons, slug, ingestion_channel, theme_slug,
      city, country, dataset_url, dataset_format, dataset_size_approx, dataset_description, license
    ) VALUES (
      'Museo Chileno de Arte Precolombino',
      'Category:Museo_Chileno_de_Arte_Precolombino',
      'museo-chileno-de-arte-precolombino',
      'commons_only',
      'arte-precolombino',
      'Santiago',
      'Chile',
      'https://commons.wikimedia.org/wiki/Category:Museo_Chileno_de_Arte_Precolombino',
      'MediaWiki JSON API (imageinfo + extmetadata)',
      '15 piezas precolombinas verificadas (de 64 archivos en categoría Commons), ~35 KB metadatos',
      'Piezas precolombinas americanas y andinas del Museo Chileno de Arte Precolombino (Santiago, Chile) publicadas en Wikimedia Commons bajo licencias CC BY-SA.',
      'CC BY-SA 4.0'
    );
  END IF;
END
$$;

-- Vincular objetos huérfanos a Rietberg solo si coleccion_id IS NULL
UPDATE objetos
SET coleccion_id = (
  SELECT id FROM colecciones WHERE slug ILIKE '%rietberg%' ORDER BY id LIMIT 1
)
WHERE coleccion_id IS NULL;

-- Backfill de licencia explícita por colección donde falte
UPDATE objetos
SET license = 'CC BY 3.0'
WHERE license IS NULL
  AND coleccion_id IN (SELECT id FROM colecciones WHERE slug ILIKE '%birmingham%');

UPDATE objetos
SET license = 'CC0 1.0'
WHERE license IS NULL
  AND coleccion_id IN (SELECT id FROM colecciones WHERE slug ILIKE '%rietberg%');

-- Exclusión curatorial explícita de pieza africana no precolombina
UPDATE objetos
SET is_precolumbian = FALSE
WHERE numero_inventario = '2025.336'
  AND is_precolumbian IS DISTINCT FROM FALSE;

-- Índices aditivos de consulta y búsqueda
CREATE INDEX IF NOT EXISTS idx_inventario ON objetos(numero_inventario);
CREATE INDEX IF NOT EXISTS idx_tipo ON objetos(tipo_objeto);
CREATE INDEX IF NOT EXISTS idx_lugar ON objetos(lugar_origen);
CREATE INDEX IF NOT EXISTS idx_cultura ON objetos(estilo_cultura);
CREATE INDEX IF NOT EXISTS idx_objetos_coleccion_id ON objetos(coleccion_id);
CREATE INDEX IF NOT EXISTS idx_objetos_precolumbian ON objetos(is_precolumbian);
CREATE INDEX IF NOT EXISTS idx_objetos_catalogo_active ON objetos (coleccion_id, id) WHERE is_precolumbian IS NOT FALSE;
CREATE INDEX IF NOT EXISTS idx_aportes_objeto_id ON aportes_comunitarios(objeto_id);
CREATE INDEX IF NOT EXISTS idx_aportes_artwork_ext_id ON aportes_comunitarios(artwork_external_id);

CREATE INDEX IF NOT EXISTS idx_objetos_search_fts ON objetos USING GIN (
  to_tsvector(
    'spanish',
    COALESCE(titulo_es, '') || ' ' ||
    COALESCE(titulo, '') || ' ' ||
    COALESCE(estilo_cultura, '') || ' ' ||
    COALESCE(lugar_origen, '') || ' ' ||
    COALESCE(material_tecnica, '') || ' ' ||
    COALESCE(tipo_objeto, '')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_inventario_coleccion
  ON objetos (coleccion_id, numero_inventario)
  WHERE coleccion_id IS NOT NULL AND numero_inventario IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS objetos_commons_title_unique
  ON objetos (commons_title)
  WHERE commons_title IS NOT NULL;

-- Semilla idempotente de aportes comunitarios en lenguas originarias (zap, qu, nah, arn)
INSERT INTO aportes_comunitarios (
  objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
)
SELECT
  o.id,
  CASE
    WHEN o.numero_inventario IS NOT NULL THEN 'birmingham-' || REGEXP_REPLACE(o.numero_inventario, '[^a-zA-Z0-9]+', '-', 'g')
    ELSE 'birmingham-db-' || o.id
  END,
  'Xóchitl Martínez',
  'Promotora cultural zapoteca, Valles Centrales de Oaxaca',
  'nombre_originario',
  'zap',
  'Pitao Cocijo / Guzii — En zapoteco (diidxazá), Cocijo nombra al rayo y la lluvia fertilizadora que enlaza los linajes de Monte Albán con el ciclo agrícola del maíz.',
  'https://commons.wikimedia.org/wiki/File:Cocijo.jpg'
FROM objetos o
WHERE o.commons_title = 'File:Cocijo.jpg'
  AND NOT EXISTS (
    SELECT 1 FROM aportes_comunitarios a
    WHERE a.tipo = 'nombre_originario'
      AND LOWER(a.idioma) = 'zap'
      AND a.referencia_url = 'https://commons.wikimedia.org/wiki/File:Cocijo.jpg'
  )
LIMIT 1;

INSERT INTO aportes_comunitarios (
  objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
)
SELECT
  o.id,
  CASE
    WHEN o.numero_inventario IS NOT NULL THEN 'birmingham-' || REGEXP_REPLACE(o.numero_inventario, '[^a-zA-Z0-9]+', '-', 'g')
    ELSE 'birmingham-db-' || o.id
  END,
  'Marisol Quispe Huamán',
  'Investigadora quechuahablante de cultura material andina, Cusco',
  'nombre_originario',
  'qu',
  'Qiru (Qero) — En quechua (runasimi), nombra al vaso ceremonial de madera tallada empleado en pares (yanantin) para brindar con chicha (aqha) en rituales de reciprocidad.',
  'https://commons.wikimedia.org/wiki/File:Cup_(Qero).jpg'
FROM objetos o
WHERE o.commons_title = 'File:Cup (Qero).jpg'
  AND NOT EXISTS (
    SELECT 1 FROM aportes_comunitarios a
    WHERE a.tipo = 'nombre_originario'
      AND LOWER(a.idioma) = 'qu'
      AND a.referencia_url = 'https://commons.wikimedia.org/wiki/File:Cup_(Qero).jpg'
  )
LIMIT 1;

INSERT INTO aportes_comunitarios (
  objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
)
SELECT
  o.id,
  CASE
    WHEN o.numero_inventario IS NOT NULL THEN 'birmingham-' || REGEXP_REPLACE(o.numero_inventario, '[^a-zA-Z0-9]+', '-', 'g')
    ELSE 'birmingham-db-' || o.id
  END,
  'Citlali Hernández Téllez',
  'Traductora náhuatl y divulgadora de iconografía mesoamericana',
  'nombre_originario',
  'nah',
  'Huehueteotl (Xiuhtecuhtli) — En náhuatl clásico significa literalmente "Dios Viejo" (huehue = anciano, teotl = deidad/energía sagrada), patrono del fuego del hogar y del centro del mundo.',
  'https://commons.wikimedia.org/wiki/File:Head_of_Old_God,_Huehueteotl.jpg'
FROM objetos o
WHERE o.commons_title = 'File:Head of Old God, Huehueteotl.jpg'
  AND NOT EXISTS (
    SELECT 1 FROM aportes_comunitarios a
    WHERE a.tipo = 'nombre_originario'
      AND LOWER(a.idioma) = 'nah'
      AND a.referencia_url = 'https://commons.wikimedia.org/wiki/File:Head_of_Old_God,_Huehueteotl.jpg'
  )
LIMIT 1;

INSERT INTO aportes_comunitarios (
  objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
)
SELECT
  o.id,
  'mchap-' || COALESCE(NULLIF(REGEXP_REPLACE(o.numero_inventario, '[^a-zA-Z0-9]+', '-', 'g'), ''), 'db-' || o.id),
  'Millaray Nahuelpán',
  'Mediadora cultural mapuche (Ngulumapu / Santiago)',
  'nombre_originario',
  'arn',
  'Chemamüll (che = persona, mamüll = madera) — En mapudungun designa a la "persona de madera" tallada en roble pellín que señaliza y acompaña el descanso espiritual en los eltun (cementerios mapuches).',
  'https://commons.wikimedia.org/wiki/File:Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg'
FROM objetos o
WHERE o.commons_title = 'File:Santiago museo de arte precolombino chemamull mapuche.jpg'
  AND NOT EXISTS (
    SELECT 1 FROM aportes_comunitarios a
    WHERE a.tipo = 'nombre_originario'
      AND LOWER(a.idioma) = 'arn'
      AND a.referencia_url = 'https://commons.wikimedia.org/wiki/File:Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg'
  )
LIMIT 1;

INSERT INTO aportes_comunitarios (
  objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
)
SELECT
  o.id,
  'rietberg-2025-1171',
  'Colectivo Textil Qhapaq',
  'Tejedoras e investigadoras textiles andinas, Cusco',
  'contexto_cultural',
  'es',
  'En los textiles compuestos del Horizonte Tardío, la unión de cuatro paños responde tanto a técnicas de telar de cintura como a una lógica ceremonial de dualidad y complementariedad (yanantin).',
  'https://rietberg.ch/sammlungen/2025-1171'
FROM objetos o
WHERE o.numero_inventario = '2025.1171'
  AND NOT EXISTS (
    SELECT 1 FROM aportes_comunitarios a
    WHERE a.artwork_external_id = 'rietberg-2025-1171'
      AND a.tipo = 'contexto_cultural'
  )
LIMIT 1;

INSERT INTO aportes_comunitarios (
  objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
)
SELECT
  o.id,
  'cleveland-1962-32',
  'Proyecto Epigráfico Usumacinta',
  'Epigrafistas e historiadores mayas',
  'nombre_originario',
  'es',
  'Los glifos del panel registran el nombre de los escultores K’in Lakam Chahk y Jun Nat Omootz, evidenciando el reconocimiento nominal de artistas cortesanos del Clásico tardío en el río Usumacinta.',
  'https://clevelandart.org/art/1962.32'
FROM objetos o
WHERE o.numero_inventario = '1962.32'
  AND NOT EXISTS (
    SELECT 1 FROM aportes_comunitarios a
    WHERE a.artwork_external_id = 'cleveland-1962-32'
      AND a.tipo = 'nombre_originario'
  )
LIMIT 1;

INSERT INTO aportes_comunitarios (
  objeto_id, artwork_external_id, autor_nombre, comunidad_o_rol, tipo, idioma, contenido, referencia_url
)
SELECT
  o.id,
  'rietberg-2025-336',
  'Mesa Curatorial Amatohtli',
  'Auditoría de colecciones abiertas',
  'correccion_ficha',
  'es',
  'Nota de curaduría abierta: esta pieza de cultura Kuba (República Democrática del Congo) aparece incluida en la categoría de la Colección Reinhart en Wikimedia, pero se excluye del catálogo precolombino americano por coherencia geográfica y cultural.',
  'https://rietberg.ch/sammlungen/2025-336'
FROM objetos o
WHERE o.numero_inventario = '2025.336'
  AND NOT EXISTS (
    SELECT 1 FROM aportes_comunitarios a
    WHERE a.artwork_external_id = 'rietberg-2025-336'
      AND a.tipo = 'correccion_ficha'
  )
LIMIT 1;

COMMIT;
