'use strict';

process.env.NODE_ENV = 'test';
delete process.env.DB_HOST;

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { normalizeCulture } = require('../lib/cultures');
const { normalizeCulturasInDb, parseArgs } = require('../scripts/normalize-culturas');

test('normalizeCulture quita marcadores de incertidumbre y agrupa variantes', () => {
  assert.equal(normalizeCulture('Colima (?)'), 'Colima');
  assert.equal(normalizeCulture('Colombia (?)'), 'Colombia');
  assert.equal(normalizeCulture('  Colima  '), 'Colima');
});

test('normalizeCulture unifica variantes duplicadas del catálogo y restaura acentos', () => {
  assert.equal(normalizeCulture('Cocle'), 'Coclé');
  assert.equal(normalizeCulture('cocle'), 'Coclé');
  assert.equal(normalizeCulture('Panama'), 'Panamá Precolombino');
  assert.equal(normalizeCulture('CULTURA CHAVÍN'), 'Chavín');
  assert.equal(normalizeCulture('Cultura chancay'), 'Chancay');
  assert.equal(normalizeCulture('Chancay'), 'Chancay');
  assert.equal(normalizeCulture('Valdivia'), 'Cultura Valdivia');
  assert.equal(normalizeCulture('Cultura Valdivia'), 'Cultura Valdivia');
  assert.equal(normalizeCulture('Nasca'), 'Cultura Nazca');
  assert.equal(normalizeCulture('Nazca'), 'Cultura Nazca');
  assert.equal(normalizeCulture('Cultura Nazca'), 'Cultura Nazca');
  assert.equal(normalizeCulture('Azteca (Mexica)'), 'Azteca');
  assert.equal(normalizeCulture('Sicán (Lambayeque)'), 'Cultura Sicán');
  assert.equal(normalizeCulture('Cultura Sicán'), 'Cultura Sicán');
  assert.equal(normalizeCulture('Huari'), 'Cultura Huari');
  assert.equal(normalizeCulture('Veracruz'), 'Cultura Veracruz');
  assert.equal(normalizeCulture('Veracruz Clásico'), 'Cultura Veracruz');
  assert.equal(normalizeCulture('Chorrera'), 'Cultura Chorrera');
  assert.equal(normalizeCulture('Condorhuasi-Alamito'), 'Condorhuasi-Alamito');
});

test('normalizeCulture normaliza y deduplica valores combinados por segmento', () => {
  assert.equal(normalizeCulture('Cultura chancay, Cultura chimú'), 'Chancay, Chimú');
  assert.equal(normalizeCulture('Nasca, Cultura Nazca'), 'Cultura Nazca');
  assert.equal(
    normalizeCulture('Cultura chavín, Cultura cupisnique, Cultura Salinar'),
    'Chavín, Cupisnique, Cultura Salinar'
  );
});

test('normalizeCulture maneja valores vacíos o desconocidos', () => {
  assert.equal(normalizeCulture(null), null);
  assert.equal(normalizeCulture(''), null);
  assert.equal(normalizeCulture('   '), null);
  assert.equal(normalizeCulture('(?)'), null);
});

test('el snapshot de catálogo está normalizado e idempotente', () => {
  const snap = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../data/catalog-snapshot.json'), 'utf8'));
  for (const artwork of snap.artworks) {
    assert.equal(
      normalizeCulture(artwork.culture),
      artwork.culture,
      `Cultura no canónica en snapshot (${artwork.id}): ${artwork.culture}`
    );
  }
});

test('normalize-culturas ejecuta dry-run por defecto y UPDATE parametrizados con --apply', async () => {
  assert.deepEqual(parseArgs(['node', 's']), { apply: false, help: false });
  assert.deepEqual(parseArgs(['node', 's', '--apply']), { apply: true, help: false });
  assert.throws(() => parseArgs(['node', 's', '--unknown']), /desconocido/i);

  const calls = [];
  const fakeDb = {
    isDbConfigured: () => true,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('GROUP BY estilo_cultura')) {
        return {
          rows: [
            { estilo_cultura: 'Colima (?)', total: 2 },
            { estilo_cultura: 'Maya', total: 10 },
          ],
        };
      }
      return { rowCount: 2 };
    },
  };

  const dry = await normalizeCulturasInDb({ apply: false, dbClient: fakeDb, log: () => {} });
  assert.equal(dry.cambios, 1);
  assert.equal(dry.piezas, 2);
  assert.equal(calls.some(c => c.sql.startsWith('UPDATE')), false);

  const applied = await normalizeCulturasInDb({ apply: true, dbClient: fakeDb, log: () => {} });
  assert.equal(applied.cambios, 1);
  const update = calls.find(c => c.sql.startsWith('UPDATE objetos SET'));
  assert.ok(update);
  assert.deepEqual(update.params, ['Colima', 'Colima (?)']);
});
