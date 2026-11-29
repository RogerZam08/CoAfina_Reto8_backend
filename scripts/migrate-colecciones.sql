-- Migración aditiva e idempotente para colecciones multimuseo, traducciones,
-- aportes comunitarios e índices FTS (sin DROP, TRUNCATE ni DELETE).

BEGIN;

CREATE TABLE IF NOT EXISTS colecciones (
  id                  SERIAL PRIMARY KEY,
  nombre              TEXT NOT NULL,
  categoria_commons   TEXT UNIQUE,
  slug                TEXT UNIQUE,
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
  id            SERIAL PRIMARY KEY,
  coleccion_id  INT NOT NULL REFERENCES colecciones(id) ON DELETE CASCADE,
  idioma        VARCHAR(10) NOT NULL,
  nombre        TEXT NOT NULL,
  descripcion   TEXT,
  UNIQUE (coleccion_id, idioma)
);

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
  UNIQUE (objeto_id, idioma)
);

UPDATE objetos
SET estilo_cultura_source = COALESCE(estilo_cultura_source, 'legacy'),
    lugar_origen_source = COALESCE(lugar_origen_source, 'legacy'),
    is_precolumbian = CASE WHEN numero_inventario = '2025.336' THEN FALSE ELSE COALESCE(is_precolumbian, TRUE) END
WHERE estilo_cultura_source IS NULL
   OR lugar_origen_source IS NULL
   OR is_precolumbian IS NULL
   OR (numero_inventario = '2025.336' AND is_precolumbian = TRUE);

CREATE INDEX IF NOT EXISTS idx_objetos_coleccion_id ON objetos(coleccion_id);
CREATE INDEX IF NOT EXISTS idx_objetos_precolumbian ON objetos(is_precolumbian);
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

COMMIT;
