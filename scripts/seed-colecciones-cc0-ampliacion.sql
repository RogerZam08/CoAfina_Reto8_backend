-- Ampliación segura e idempotente de colecciones CC0 verificadas
-- Incluye ÚNICAMENTE las 2 colecciones con licencia abierta CC0 confirmada:
--   1. Pre-Columbian metalwork in the Cleveland Museum of Art (CC0 1.0)
--   2. Pre-Columbian art in the Metropolitan Museum of Art (CC0 1.0)
-- Excluye explícitamente LACMA (solo subconjunto parcial) y Bern (sin dataset abierto).

BEGIN;

INSERT INTO colecciones (
  nombre,
  categoria_commons,
  slug,
  ingestion_channel,
  theme_slug,
  city,
  country,
  dataset_url,
  dataset_format,
  dataset_description,
  license
)
VALUES
  (
    'Pre-Columbian metalwork in the Cleveland Museum of Art',
    'Category:Pre-Columbian metalwork in the Cleveland Museum of Art',
    'pre-columbian-metalwork-in-the-cleveland-museum-of-art',
    'commons_only',
    'arte-precolombino',
    'Cleveland',
    'Estados Unidos',
    'https://commons.wikimedia.org/wiki/Category:Pre-Columbian_metalwork_in_the_Cleveland_Museum_of_Art',
    'MediaWiki JSON API + Plantilla Artwork Wikitext/extmetadata',
    'Piezas precolombinas de metalurgia del Cleveland Museum of Art documentadas en Wikimedia Commons con licencia CC0.',
    'CC0 1.0'
  ),
  (
    'Pre-Columbian art in the Metropolitan Museum of Art',
    'Category:Pre-Columbian art in the Metropolitan Museum of Art',
    'pre-columbian-art-in-the-metropolitan-museum-of-art',
    'commons_only',
    'arte-precolombino',
    'Nueva York',
    'Estados Unidos',
    'https://commons.wikimedia.org/wiki/Category:Pre-Columbian_art_in_the_Metropolitan_Museum_of_Art',
    'MediaWiki JSON API + Plantilla Artwork Wikitext/extmetadata',
    'Obras precolombinas del Metropolitan Museum of Art documentadas bajo iniciativa Open Access CC0 en Wikimedia Commons.',
    'CC0 1.0'
  )
ON CONFLICT (categoria_commons) DO UPDATE
SET nombre              = EXCLUDED.nombre,
    slug                = EXCLUDED.slug,
    ingestion_channel   = EXCLUDED.ingestion_channel,
    theme_slug          = EXCLUDED.theme_slug,
    city                = EXCLUDED.city,
    country             = EXCLUDED.country,
    dataset_url         = EXCLUDED.dataset_url,
    dataset_format      = EXCLUDED.dataset_format,
    dataset_description = EXCLUDED.dataset_description,
    license             = EXCLUDED.license,
    updated_at          = NOW();

COMMIT;
