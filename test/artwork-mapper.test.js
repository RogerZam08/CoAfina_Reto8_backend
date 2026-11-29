'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  cleanDateLabel,
  mapRowToArtwork,
  parseDateRange,
  resolveMuseum,
  resolveRegion,
} = require('../lib/artwork-mapper');

test('parseDateRange handles German Jh centuries, BC ranges, and Birmingham QS:P571 dates', () => {
  assert.deepEqual(parseDateRange('Periodo Intermedio Tardío, alrededor de 11.-15. Jh'), [1001, 1500]);
  assert.deepEqual(parseDateRange('3000 a. C.'), [-3000, -3000]);
  assert.deepEqual(parseDateRange('siglo VII a. C. – siglo I d. C.'), [-700, 100]);
  assert.deepEqual(parseDateRange('900–200 a. C.'), [-900, -200]);
  assert.deepEqual(parseDateRange('200BCE-100CE'), [-200, 100]);
  assert.deepEqual(parseDateRange('between 600 and 900  AD'), [600, 900]);
  assert.deepEqual(parseDateRange('5th century CE, Middle Nazca Period'), [401, 500]);
  assert.deepEqual(parseDateRange('circa 750 CE'), [750, 750]);
  assert.deepEqual(parseDateRange('200  BC  – 750  AD'), [-200, 750]);
  assert.deepEqual(parseDateRange('18 th  century date QS:P571,+1750-00-00T00:00:00Z/7'), [1701, 1800]);
  assert.equal(cleanDateLabel('18 th  century date QS:P571,+1750-00-00T00:00:00Z/7'), '18th century');
});

test('resolveRegion avoids blind Andes fallback for non-Andean or unknown origins', () => {
  assert.equal(resolveRegion('República Democrática del Congo', 'Kuba'), 'África Central');
  assert.equal(resolveRegion('Panamá', 'Parita'), 'Mesoamérica');
  assert.equal(resolveRegion('Sinú, Colombia', 'Sinú'), 'Andes');
  assert.equal(resolveRegion('Antillas Mayores', 'Taíno'), 'Caribe');
  assert.equal(resolveRegion('Origen sin especificar', 'Cultura sin atribución'), 'Región por definir');
});

test('resolveMuseum maps Rietberg, Cleveland, Birmingham, MCHAP, and unknown collections safely', () => {
  assert.equal(resolveMuseum({ coleccion_slug: 'cleveland-museum-of-art' }).id, 'cleveland');
  assert.equal(resolveMuseum({ coleccion_slug: 'pre-columbian-art-in-the-birmingham-museum-of-art' }).id, 'birmingham');
  const mchap = resolveMuseum({ coleccion_slug: 'museo-chileno-de-arte-precolombino' });
  assert.equal(mchap.id, 'mchap');
  assert.equal(mchap.country, 'Chile');
  assert.equal(mchap.city, 'Santiago');
  const unknown = resolveMuseum({ coleccion_slug: 'museo-nacional-mexico', coleccion_nombre: 'MNA México' });
  assert.equal(unknown.id, 'museo-nacional-mexico');
  assert.equal(unknown.name, 'MNA México');
});

test('mapRowToArtwork maps MCHAP Chilean museum works with deterministic IDs and missing license', () => {
  const mchapItem = mapRowToArtwork({
    id: 739,
    coleccion_id: 4,
    coleccion_slug: 'museo-chileno-de-arte-precolombino',
    external_id: 'mchap-93192695',
    titulo: 'Chemamüll (escultura funeraria mapuche)',
    estilo_cultura: 'Mapuche',
    lugar_origen: 'Araucanía / Centro-Sur de Chile',
    fecha: 'Siglos XVI – XIX (tradición prehispánica mapuche)',
    imagen_url: 'https://upload.wikimedia.org/wikipedia/commons/7/71/Santiago_museo_de_arte_precolombino_chemamull_mapuche.jpg',
    lat: -33.4389,
    lon: -70.6524,
  });
  assert.equal(mchapItem.id, 'mchap-93192695');
  assert.equal(mchapItem.museum.id, 'mchap');
  assert.equal(mchapItem.ingestion_channel, 'commons_only');
  assert.equal(mchapItem.license, 'Licencia ausente');
  assert.equal(mchapItem.region, 'Andes');
  assert.equal(resolveRegion('Valle del Ulúa, Honduras', 'Maya-Ulúa'), 'Mesoamérica');
});

test('mapRowToArtwork emits coordinates, channel, completeness, and excludes Kuba', () => {
  const kuba = mapRowToArtwork({
    id: 172,
    titulo: 'Vaso de madera con asa',
    lugar_origen: 'República Democrática del Congo',
    estilo_cultura: 'Kuba',
    numero_inventario: '2025.336',
    imagen_url: 'https://upload.wikimedia.org/wikipedia/commons/7/78/Museum-Rietberg-Z%C3%BCrich-Inv.Nr.-2025.336-Henkelbecher.jpg',
    coleccion_slug: 'anne-marie-und-caspar-reinhart-collection-at-museum-rietberg-zurich',
  });
  assert.equal(kuba.is_precolumbian, false);
  assert.equal(kuba.region, 'África Central');
  assert.equal(kuba.ingestion_channel, 'wikidata_commons');
  assert.ok(kuba.coordinates && typeof kuba.coordinates.lat === 'number');
  assert.equal(typeof kuba.completeness_score, 'number');
  assert.equal(kuba.image_full.includes('/7/78/'), false);
});

test('mapRowToArtwork unifies canonical Birmingham IDs with snapshot and strips utm_* params', () => {
  const bma = mapRowToArtwork({
    id: 685,
    coleccion_id: 2,
    coleccion_slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
    titulo: 'Cup (Qero)',
    numero_inventario: null,
    estilo_cultura: 'Inca',
    fecha: '18 th  century date QS:P571,+1750-00-00T00:00:00Z/7',
    imagen_url: 'https://upload.wikimedia.org/wikipedia/commons/a/ac/Cup_%28Qero%29.jpg?utm_source=commons.wikimedia.org&utm_content=original',
    thumb_url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ac/Cup_%28Qero%29.jpg/960px-Cup_%28Qero%29.jpg?utm_source=commons.wikimedia.org&utm_content=thumbnail',
  });
  assert.equal(bma.id, 'birmingham-bma-qero-inca');
  assert.equal(bma.db_id, 685);
  assert.equal(bma.inventory_number, '');
  assert.equal(bma.title_es, 'Vaso ceremonial inca (Qero)');
  assert.equal(bma.date_label, '18th century');
  assert.deepEqual([bma.date_start, bma.date_end], [1701, 1800]);
  assert.equal(bma.image_full.includes('utm_source'), false);
  assert.equal(bma.image_thumb_400.includes('utm_source'), false);

  const unmapped = mapRowToArtwork({
    id: 999,
    coleccion_id: 2,
    coleccion_slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
    titulo: 'Uncatalogued Piece',
    numero_inventario: null,
    imagen_url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Unknown_piece_example.jpg',
  });
  assert.equal(unmapped.id, 'birmingham-db-999');
  assert.equal(unmapped.db_id, 999);
});

test('Birmingham sin inventario institucional queda ausente (no se fabrica COMMONS-/BMA-)', () => {
  const bma = mapRowToArtwork({
    id: 16278188,
    external_id: 'birmingham-bma-1962-cocijo',
    coleccion_slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
    titulo: 'Urna del dios zapoteca Cocijo',
    numero_inventario: null,
    url_objeto: 'https://commons.wikimedia.org/wiki/File:Cocijo.jpg',
    commons_pageid: 16278188,
    imagen_url: 'https://upload.wikimedia.org/wikipedia/commons/2/29/Cocijo.jpg',
  });
  assert.equal(bma.id, 'birmingham-bma-1962-cocijo');
  assert.equal(bma.inventory_number, '');
  assert.equal(bma.license, 'CC BY 3.0');
});

test('Birmingham con inventario confirmado conserva número y enlace del museo', () => {
  const bma = mapRowToArtwork({
    id: 16278188,
    external_id: 'birmingham-bma-1962-cocijo',
    coleccion_slug: 'pre-columbian-art-in-the-birmingham-museum-of-art',
    titulo: 'Urna del dios zapoteca Cocijo',
    numero_inventario: '1965.33',
    url_objeto: 'https://www.artsbma.org/collection/urn-representing-cosijo-the-god-of-rain/',
    commons_url: 'https://commons.wikimedia.org/wiki/File:Cocijo.jpg',
    imagen_url: 'https://upload.wikimedia.org/wikipedia/commons/2/29/Cocijo.jpg',
  });
  assert.equal(bma.inventory_number, '1965.33');
  assert.equal(bma.source_url, 'https://www.artsbma.org/collection/urn-representing-cosijo-the-god-of-rain/');
  assert.equal(bma.commons_url, 'https://commons.wikimedia.org/wiki/File:Cocijo.jpg');
});
