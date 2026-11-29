// Importación aditiva. Conserva las ediciones de registros ya existentes.
const db = require('../config/db');
const { loadSnapshot } = require('../lib/snapshot-store');

async function importSnapshot() {
  const { artworks, collections } = loadSnapshot();
  const rows = artworks.map(a => {
    const slugPart = a.museum.id === 'mchap' ? 'museo-chileno' : a.museum.id;
    const collection = collections.find(c => c.slug.includes(slugPart));
    if (!collection) throw new Error('Colección desconocida: ' + a.museum.id);
    return { ...a, slug: collection.slug };
  });
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE objetos IN SHARE ROW EXCLUSIVE MODE');
    await client.query(`
    INSERT INTO objetos (
      coleccion_id, url_objeto, titulo, titulo_es, lugar_origen, estilo_cultura,
      fecha, tipo_objeto, material_tecnica, numero_inventario, dimensiones,
      creditos, otras_denominaciones, imagen_url, thumb_url, license,
      wikidata_qid, lat, lon, is_precolumbian, external_id, date_start, date_end, featured, commons_url, image_fallback
    )
    SELECT c.id, a.source_url, a.title_original, a.title_es, a.place_of_origin, a.culture,
      a.date_label, a.object_type, a.material, NULLIF(a.inventory_number, ''), a.dimensions,
      a.credits, a.description_es, a.image_full, a.image_thumb_400, a.license,
      a.wikidata_qid, (a.coordinates->>'lat')::float, (a.coordinates->>'lon')::float,
      a.is_precolumbian AND a.inventory_number <> '2025.336', a.id, a.date_start, a.date_end, a.featured, a.commons_url, a.image_fallback
    FROM jsonb_to_recordset($1::jsonb) AS a(slug text, source_url text, title_original text,
      title_es text, place_of_origin text, culture text, date_label text, object_type text,
      material text, inventory_number text, dimensions text, credits text, description_es text,
      image_full text, image_thumb_400 text, license text, wikidata_qid text, coordinates jsonb,
      is_precolumbian boolean, id text, date_start integer, date_end integer, featured boolean, commons_url text, image_fallback text)
    JOIN colecciones c USING (slug)
    WHERE NULLIF(a.inventory_number, '') IS NOT NULL OR NOT EXISTS (SELECT 1 FROM objetos existing WHERE existing.external_id = a.id)
    ON CONFLICT (coleccion_id, numero_inventario) WHERE coleccion_id IS NOT NULL AND numero_inventario IS NOT NULL
    DO UPDATE SET commons_url = COALESCE(objetos.commons_url, excluded.commons_url),
      image_fallback = COALESCE(objetos.image_fallback, excluded.image_fallback)
    WHERE (objetos.commons_url IS NULL AND excluded.commons_url IS NOT NULL)
       OR (objetos.image_fallback IS NULL AND excluded.image_fallback IS NOT NULL)
    `, [JSON.stringify(rows)]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

importSnapshot().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(db.endPool);
