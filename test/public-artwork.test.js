'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { localizeArtwork, toPublicArtwork } = require('../lib/translator');

const internal = { id: 'x-1', db_id: 42, inventory_number: '1', title_es: 'Vaso', museum: { id: 'mchap', name: 'MCHAP', country: 'Chile' } };

test('la respuesta pública no incluye db_id en español ni en inglés, y no muta la pieza interna', () => {
  assert.equal('db_id' in localizeArtwork(internal, 'es'), false);
  assert.equal('db_id' in localizeArtwork(internal, 'en'), false);
  assert.equal(internal.db_id, 42);
  assert.equal(localizeArtwork(internal, 'es').id, 'x-1');
});

test('toPublicArtwork tolera piezas sin db_id y valores vacíos', () => {
  const sin = { id: 'y' };
  assert.equal(toPublicArtwork(sin), sin);
  assert.equal(toPublicArtwork(null), null);
});
