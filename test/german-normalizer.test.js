'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { normalizeGermanText } = require('../lib/german-normalizer');

test('normalizeGermanText translates residual German artifact titles to Spanish', () => {
  const res1 = normalizeGermanText('2025.1209.1 Gewebe');
  assert.equal(res1.normalized, 'Tejido');
  assert.equal(res1.original, '2025.1209.1 Gewebe');
  assert.equal(res1.changed, true);

  const res2 = normalizeGermanText('Dreifussgefäss');
  assert.equal(res2.normalized, 'Vasija trípode');
  assert.equal(res2.changed, true);
});

test('normalizeGermanText translates residual German dimension notes', () => {
  const res = normalizeGermanText('Medida total: 147 x 11,5 cm ohne Schüren mit Montagetextil', {
    preserveLowercase: true,
  });
  assert.equal(res.normalized, 'Medida total: 147 x 11,5 cm sin cordones con textil de montaje');
  assert.equal(res.changed, true);
});

test('normalizeGermanText leaves already Spanish text unchanged', () => {
  const res = normalizeGermanText('Tapicería con patrón de ave');
  assert.equal(res.normalized, 'Tapicería con patrón de ave');
  assert.equal(res.changed, false);
});
