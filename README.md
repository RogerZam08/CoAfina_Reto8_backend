# Amatohtli — Backend API & Ingesta Wikimedia (CoAfina 2026 · Reto 08)

API REST en **Node.js + Express + PostgreSQL (Supabase)** que actúa como caché persistente y capa de armonización de metadatos para la exploración de obras precolombinas procedentes de múltiples museos.

## Arquitectura y flujo de datos
1. **Base de datos (Supabase / PostgreSQL):** Almacena las tablas `colecciones` y `objetos` con soporte para múltiples museos, coordenadas geográficas (`lat`, `lon`) y miniaturas directas de Wikimedia Commons (`thumb_url`).
2. **Ingesta bajo demanda (`scripts/sync-commons.js`):** Consulta la API de Wikimedia Commons y Wikidata en lotes, con un sistema de respaldo en capas (Wikidata → plantilla Wikitext → `extmetadata` y categorías) para integrar instituciones con o sin fichas en Wikidata.
3. **API de lectura (`/api/artworks`):** Sirve los objetos armonizados al frontend en formato JSON sin consultar a Wikimedia en vivo durante la navegación.

## Requisitos
- Node.js v18+
- Base de datos PostgreSQL (Supabase o local)

## Configuración inicial

1. **Instalar dependencias:**
```bash
npm install
```

2. **Configurar variables de entorno:** Crea un archivo `.env` en la raíz del proyecto (usando el *Session Pooler* de Supabase si despliegas en la nube):
```env
DB_HOST=aws-0-us-east-2.pooler.supabase.com
DB_PORT=5432
DB_USER=postgres.TU_PROJECT_REF
DB_PASSWORD=TU_CONTRASENA
DB_NAME=postgres
DB_SSL=true
PORT=3001
```

3. **Inicializar la base de datos:**
- Ejecuta `museo_rietberg_pg.sql` en tu instancia de PostgreSQL (crea `objetos` y carga las 681 piezas base del Museum Rietberg).
- Aplica la migración multimuseo y de coordenadas:
```bash
node scripts/migrate-colecciones.js
```

## Ingesta de nuevas colecciones (Wikimedia Commons)

```bash
# Prueba sin escribir en la BD
node scripts/sync-commons.js --category "Category:Pre-Columbian art in the Birmingham Museum of Art" --dry-run

# Sincronización real hacia PostgreSQL
node scripts/sync-commons.js --category "Category:Pre-Columbian art in the Birmingham Museum of Art"
```

## Ejecución local

```bash
node app.js
```

El servidor escucha por defecto en `http://localhost:3001` (o el puerto definido en `PORT`).

## Endpoints principales

| Ruta | Descripción |
| :--- | :--- |
| `GET /api/artworks` | Devuelve todas las obras en el esquema armonizado que consume el frontend (`ArtworkObject[]`). |
| `GET /api/objects` | Endpoint heredado con el formato original de filas SQL. |
| `GET /api/objects/buscar?q=...` | Búsqueda por título, lugar, cultura o material. |
| `GET /api/regions` | Lista de lugares de origen registrados. |
| `GET /api/proxy?url=...` | Proxy con caché y reintentos para imágenes de Wikimedia. |
