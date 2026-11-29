'use strict';

process.env.NODE_ENV = 'test';
delete process.env.DB_HOST;

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  clampSyncFields,
  deduplicateByAccession,
  enrichWithCommonsArtwork,
  enrichWithWikidata,
  extractAccession,
  extractDimensions,
  extractFecha,
  isCroppedOrDetail,
  isLegacyGeneratedTitle,
  legacyGeneratedTitle,
  parseArgs: parseSyncCommonsArgs,
  parseInventory,
  cleanTitle,
  saveObject,
} = require('../scripts/sync-commons');
const { parseArgs: parseSyncAllArgs, validateCategory } = require('../scripts/sync-all');

function time(year) {
  const sign = year < 0 ? '-' : '+';
  return { time: `${sign}${String(Math.abs(year)).padStart(4, '0')}-00-00T00:00:00Z` };
}

function quantity(amount, unit) {
  return { mainsnak: { datavalue: { value: { amount: String(amount), unit } } } };
}

function fakePool(rows, updateRowCount = 1) {
  const calls = [];
  return {
    calls,
    async connect() {
      return {
        async query(sql, values) {
          calls.push({ sql, values });
          if (sql.trimStart().startsWith('SELECT id, coleccion_id')) {
            return { rows };
          }
          if (sql.startsWith('UPDATE objetos SET')) return { rowCount: updateRowCount };
          if (sql.startsWith('INSERT INTO objetos')) return { rowCount: 1 };
          return { rowCount: 0 };
        },
        release() {},
      };
    },
  };
}

const syncItem = {
  title: 'File:Inv.Nr.-2025.352.2-Object.jpg',
  pageid: 44,
  thumburl: 'https://commons.example/thumb.jpg',
  url: 'https://commons.example/image.jpg',
  width: 1200,
  height: 800,
  mime: 'image/jpeg',
  fecha: '1900 d. C.',
};

test('parseInventory retains dotted inventory subnumbers', () => {
  assert.equal(parseInventory('File:Inv.Nr.-2025.352.2-Object.jpg'), '2025.352.2');
  assert.equal(parseInventory('File:No inventory.jpg'), null);
});

test('cleanTitle removes Commons metadata and keeps the artifact name readable', () => {
  assert.equal(
    cleanTitle('File:Museum-Rietberg-Zürich-Inv.Nr.-2025.292-Figürchen.jpg'),
    'Figürchen'
  );
  assert.equal(
    cleanTitle('Museum_Rietberg_Zürich-Museum-Rietberg-Zürich_Inv.Nr.-2025.292.1_Figürchen.png'),
    'Figürchen'
  );
});

test('legacy title detection matches only the previous filename-derived format', () => {
  const commonsTitle = 'File:Museum-Rietberg-Zürich-Inv.Nr.-2025.292-Figürchen.jpg';
  const oldGeneratedTitle = 'Museum-Rietberg-Zürich-Inv.Nr.-2025.292-Figürchen';

  assert.equal(legacyGeneratedTitle(commonsTitle), oldGeneratedTitle);
  assert.equal(isLegacyGeneratedTitle(oldGeneratedTitle, commonsTitle), true);
  assert.equal(isLegacyGeneratedTitle('Figura ceremonial', commonsTitle), false);
  assert.equal(isLegacyGeneratedTitle(null, commonsTitle), false);
});

test('extractFecha prefers Wikidata date-range qualifiers over the main date', () => {
  const entity = {
    claims: {
      P571: [{
        mainsnak: { datavalue: { value: time(1900) } },
        qualifiers: {
          P1319: [{ datavalue: { value: time(1850) } }],
          P1326: [{ datavalue: { value: time(1920) } }],
        },
      }],
    },
  };

  assert.equal(extractFecha(entity), '1850 d. C. – 1920 d. C.');
});

test('extractFecha formats a single date qualifier when only one bound exists', () => {
  const entity = {
    claims: {
      P571: [{
        mainsnak: { datavalue: { value: time(1900) } },
        qualifiers: {
          P1319: [{ datavalue: { value: time(-200) } }],
        },
      }],
    },
  };

  assert.equal(extractFecha(entity), 'Desde 200 a. C.');
});

test('extractDimensions skips unsupported units instead of labeling them as cm', () => {
  const entity = {
    claims: {
      P2048: [quantity(2, 'http://www.wikidata.org/entity/Q11573')],
      P2049: [quantity(35, 'http://www.wikidata.org/entity/Q174728')],
      P2043: [quantity(8, 'http://www.wikidata.org/entity/Q174789')],
      P2386: [quantity(3, 'http://www.wikidata.org/entity/Q999999')],
    },
  };

  assert.equal(extractDimensions(entity), 'Alto: 2 m, Ancho: 35 cm, Largo: 8 mm');
});

test('saveObject updates a legacy inventory row without replacing curated columns', async () => {
  const pool = fakePool([{
    id: 8,
    coleccion_id: 3,
    commons_title: null,
    numero_inventario: '2025.352.2',
  }]);

  assert.equal(await saveObject(pool, 3, syncItem), 'updated');
  const update = pool.calls.find(call => call.sql.startsWith('UPDATE objetos SET'));
  assert.ok(update);
  assert.doesNotMatch(update.sql, /(?:^|,)\s*(?:coleccion_id|autor|creditos|imagen_local)\s*=/);
  assert.match(update.sql, /titulo = CASE WHEN \$3::boolean THEN \$8::varchar ELSE titulo END/);
  assert.equal(pool.calls.some(call => call.sql.startsWith('INSERT INTO objetos')), false);
});

test('saveObject reports unchanged when no source-owned fields differ', async () => {
  const pool = fakePool([{
    id: 8,
    coleccion_id: 3,
    commons_title: syncItem.title,
    numero_inventario: '2025.352.2',
  }], 0);

  assert.equal(await saveObject(pool, 3, syncItem), 'unchanged');
});

test('saveObject repairs an exactly matched legacy-generated title', async () => {
  const legacyTitle = legacyGeneratedTitle(syncItem.title);
  const pool = fakePool([{
    id: 8,
    coleccion_id: 3,
    commons_title: syncItem.title,
    numero_inventario: '2025.352.2',
    titulo: legacyTitle,
  }]);

  assert.equal(await saveObject(pool, 3, syncItem), 'updated');
  const update = pool.calls.find(call => call.sql.startsWith('UPDATE objetos SET'));
  assert.equal(update.values[2], true);
  assert.equal(update.values[7], cleanTitle(syncItem.title));
});

test('saveObject does not repair a curated title', async () => {
  const pool = fakePool([{
    id: 8,
    coleccion_id: 3,
    commons_title: syncItem.title,
    numero_inventario: '2025.352.2',
    titulo: 'Figura ceremonial',
  }], 0);

  assert.equal(await saveObject(pool, 3, syncItem), 'unchanged');
  const update = pool.calls.find(call => call.sql.startsWith('UPDATE objetos SET'));
  assert.equal(update.values[2], false);
  assert.equal(update.values[7], cleanTitle(syncItem.title));
});

test('saveObject binds nullable page IDs with an explicit PostgreSQL type', async () => {
  const pool = fakePool([{
    id: 8,
    coleccion_id: 3,
    commons_title: syncItem.title,
    numero_inventario: '2025.352.2',
    titulo: 'Figura ceremonial',
  }], 0);

  assert.equal(await saveObject(pool, 3, { ...syncItem, pageid: null }), 'unchanged');
  const update = pool.calls.find(call => call.sql.startsWith('UPDATE objetos SET'));
  assert.equal(update.values[3], null);
  assert.match(update.sql, /COALESCE\(\$4::integer, commons_pageid\)/);
  assert.match(update.sql, /\$4::integer IS NOT NULL/);

  const usedParameters = new Set([...update.sql.matchAll(/\$(\d+)/g)].map(match => Number(match[1])));
  assert.equal(Math.max(...usedParameters), update.values.length);
  for (let parameter = 1; parameter <= update.values.length; parameter++) {
    assert.equal(usedParameters.has(parameter), true);
  }
});

test('saveObject rejects conflicting legacy matches and rolls back', async () => {
  const pool = fakePool([
    { id: 8, coleccion_id: 4, commons_title: syncItem.title, numero_inventario: null },
    { id: 9, coleccion_id: 3, commons_title: null, numero_inventario: '2025.352.2' },
  ]);

  await assert.rejects(
    saveObject(pool, 3, syncItem),
    /apuntan a objetos distintos/
  );
  assert.equal(pool.calls.some(call => call.sql.trim() === 'ROLLBACK'), true);
  assert.equal(pool.calls.some(call => call.sql.startsWith('UPDATE objetos SET')), false);
});

test('saveObject inserts a new item', async () => {
  const pool = fakePool([]);

  assert.equal(await saveObject(pool, 3, { ...syncItem, wikidataQid: 'Q999' }), 'inserted');
  const insert = pool.calls.find(call => call.sql.startsWith('INSERT INTO objetos'));
  assert.ok(insert);
  assert.match(insert.sql, /estilo_cultura_source, lugar_origen_source/);
  assert.equal(insert.values[21], 'wikidata');
  assert.equal(insert.values[22], 'wikidata');
});

test('saveObject uses COALESCE curation guard so existing non-empty origen/cultura are never overwritten', async () => {
  const pool = fakePool([{
    id: 8,
    coleccion_id: 3,
    commons_title: syncItem.title,
    numero_inventario: '2025.352.2',
    titulo: 'Título curado',
  }], 0);

  assert.equal(await saveObject(pool, 3, { ...syncItem, estilo_cultura: 'Nasca', lugar_origen: 'Perú' }), 'unchanged');
  const update = pool.calls.find(call => call.sql.startsWith('UPDATE objetos SET'));
  assert.match(update.sql, /lugar_origen = COALESCE\(NULLIF\(lugar_origen, ''\), \$13::varchar\)/);
  assert.match(update.sql, /estilo_cultura = COALESCE\(NULLIF\(estilo_cultura, ''\), \$14::varchar\)/);
  assert.match(update.sql, /\(lugar_origen IS NULL OR lugar_origen = ''\) AND \$13::varchar IS NOT NULL/);
  assert.match(update.sql, /\(estilo_cultura IS NULL OR estilo_cultura = ''\) AND \$14::varchar IS NOT NULL/);
  assert.equal(update.values[13], 'Cultura Nazca');
});

test('parseInventory y enrichWithWikidata extraen P217 sin pisar metadatos existentes', async () => {
  assert.equal(parseInventory('File:Clevelandart 1962.32.jpg'), '1962.32');

  const items = [
    { title: 'File:Test.jpg', wikidataQid: 'Q100', lugar_origen: 'Oaxaca, México', estilo_cultura: null },
  ];
  const enriched = await enrichWithWikidata(items, async (ids) => {
    if (ids.includes('Q100')) {
      return {
        Q100: {
          claims: {
            P217: [{ mainsnak: { datavalue: { value: '1980.127' } } }],
            P1071: [{ mainsnak: { datavalue: { value: { id: 'Q200' } } } }],
            P2596: [{ mainsnak: { datavalue: { value: { id: 'Q300' } } } }],
          },
        },
      };
    }
    return {
      Q200: { labels: { es: { value: 'Perú' } } },
      Q300: { labels: { es: { value: 'Nasca' } } },
    };
  });

  assert.equal(enriched[0].numero_inventario, '1980.127');
  assert.equal(enriched[0].lugar_origen, 'Oaxaca, México');
  assert.equal(enriched[0].estilo_cultura, 'Cultura Nazca');
});

test('enrichWithCommonsArtwork repara accessions truncadas, normaliza culturas y acota VARCHAR(255)', () => {
  const longPlace = 'Lugar muy extenso '.repeat(30);
  const [out] = enrichWithCommonsArtwork([
    {
      title: 'File:Clevelandart_1996.4.jpg',
      numero_inventario: '1996.4',
      wikitext: [
        '{{Artwork',
        '|title=Gold Pendant',
        '|dimensions={{size|in|2|4}}',
        '|place of creation=Costa Rica',
        '|source=[https://clevelandart.org/art/1996.400 CMA]',
        '}}',
        '<metadata_mapped_json>{"Culture":"Azteca (Mexica)","Object_Name":"Pendant"}</metadata_mapped_json>',
      ].join('\n'),
    },
    {
      title: 'File:OverflowTest.jpg',
      lugar_origen: longPlace,
      estilo_cultura: 'Cultura chancay',
      numero_inventario: 'A'.repeat(150),
    },
  ]);

  assert.equal(out.numero_inventario, '1996.400');
  assert.equal(out.dimensiones, '5.08 × 10.16 cm');
  assert.equal(out.estilo_cultura, 'Azteca');
  assert.equal(out.tipo_objeto, 'Pendant');

  const clamped = clampSyncFields({
    lugar_origen: longPlace,
    estilo_cultura: 'Cultura Valdivia',
    numero_inventario: 'X'.repeat(140),
  });
  assert.equal(clamped.lugar_origen.length, 255);
  assert.equal(clamped.numero_inventario.length, 100);
});

test('deduplicateByAccession omite recortes y elige la foto principal .jpg por accession', () => {
  const { kept, skippedCropped, skippedDuplicates } = deduplicateByAccession([
    { title: 'File:Clevelandart 1967.155.1.jpg' },
    { title: 'File:Clevelandart 1967.155.1.tif' },
    { title: 'File:Clevelandart 1967.155.1 (cropped).jpg' },
    { title: 'File:Clevelandart 1967.155.2 Detail.jpg' },
    { title: 'File:Clevelandart 1967.155.2.jpg' },
  ]);

  assert.equal(isCroppedOrDetail('File:Piece (cropped).jpg'), true);
  assert.equal(isCroppedOrDetail('File:Piece Detail.jpg'), true);
  assert.equal(extractAccession('File:Clevelandart 1967.155.2.jpg'), '1967.155.2');
  assert.equal(skippedCropped.length, 2);
  assert.equal(skippedDuplicates.length, 1);
  assert.deepEqual(kept.map(x => x.title), [
    'File:Clevelandart 1967.155.1.jpg',
    'File:Clevelandart 1967.155.2.jpg',
  ]);
});

test('sync-all valida argumentos CLI y categorías Commons sin shell injection', () => {
  assert.deepEqual(parseSyncAllArgs(['node', 's', '--dry-run', '--limit', '15']), {
    dryRun: true,
    limit: 15,
    help: false,
  });
  assert.throws(() => parseSyncAllArgs(['node', 's', '--limit', '-3']), /--limit/);
  assert.throws(() => parseSyncAllArgs(['node', 's', '--evil']), /desconocido/);
  assert.equal(
    validateCategory('Category:Pre-Columbian art in the Metropolitan Museum of Art'),
    'Category:Pre-Columbian art in the Metropolitan Museum of Art'
  );
  assert.throws(() => validateCategory('NotACategory'), /Category:/);
  assert.throws(() => validateCategory('Category:Bad\nLine'), /Category:/);
});

test('sync-commons valida CLI directo (--limit entero y --category sin caracteres de control)', () => {
  assert.deepEqual(
    parseSyncCommonsArgs(['node', 's', '--category', 'Category:Museo_Chileno_de_Arte_Precolombino', '--dry-run', '--limit', '25']),
    {
      category: 'Category:Museo_Chileno_de_Arte_Precolombino',
      dryRun: true,
      limit: 25,
      help: false,
    }
  );
  assert.throws(() => parseSyncCommonsArgs(['node', 's', '--category', 'Category:OK', '--limit', 'abc']), /--limit/);
  assert.throws(() => parseSyncCommonsArgs(['node', 's', '--category', 'Category:OK', '--limit', '-5']), /--limit/);
  assert.throws(() => parseSyncCommonsArgs(['node', 's', '--category', 'Category:OK', '--limit', '5001']), /--limit/);
  assert.throws(() => parseSyncCommonsArgs(['node', 's', '--category', 'NotACategory']), /--category/);
  assert.throws(() => parseSyncCommonsArgs(['node', 's', '--category', 'Category:Bad\nLine']), /--category/);
  assert.throws(() => parseSyncCommonsArgs(['node', 's', '--category', 'Category:Zero\x00Byte']), /--category/);
});
