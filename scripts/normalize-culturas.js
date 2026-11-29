#!/usr/bin/env node
'use strict';

// Limpia los valores de `objetos.estilo_cultura` en PostgreSQL para agrupar
// variantes canónicas sin duplicados en filtros y estadísticas.
//
// Uso:
//   bun run scripts/normalize-culturas.js          # dry-run (solo lectura)
//   bun run scripts/normalize-culturas.js --apply  # aplica UPDATE parametrizados

const defaultDb = require('../config/db');
const { normalizeCulture } = require('../lib/cultures');

function parseArgs(argv = process.argv) {
  const args = { apply: false, help: false };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--apply') args.apply = true;
    else if (token === '--dry-run') args.apply = false;
    else if (token === '--help' || token === '-h') args.help = true;
    else throw new Error(`Argumento desconocido: ${token}`);
  }
  return args;
}

async function normalizeCulturasInDb({ apply = false, dbClient = defaultDb, log = console.log } = {}) {
  if (typeof dbClient.isDbConfigured === 'function' && !dbClient.isDbConfigured()) {
    throw new Error('Base de datos no configurada (define DB_HOST/DB_USER/DB_NAME antes de ejecutar)');
  }

  const { rows } = await dbClient.query(
    `SELECT estilo_cultura, COUNT(*)::int AS total
       FROM objetos
      WHERE estilo_cultura IS NOT NULL AND estilo_cultura <> ''
      GROUP BY estilo_cultura
      ORDER BY total DESC`
  );

  let cambios = 0;
  let piezas = 0;
  const mappings = [];

  for (const r of rows) {
    const nuevo = normalizeCulture(r.estilo_cultura);
    if (nuevo !== r.estilo_cultura) {
      cambios += 1;
      piezas += Number(r.total) || 0;
      mappings.push({ before: r.estilo_cultura, after: nuevo, count: Number(r.total) || 0 });
      log(`${JSON.stringify(r.estilo_cultura)} (${r.total}) -> ${JSON.stringify(nuevo)}`);
      if (apply) {
        await dbClient.query(
          'UPDATE objetos SET estilo_cultura = $1 WHERE estilo_cultura = $2',
          [nuevo, r.estilo_cultura]
        );
      }
    }
  }

  log(
    apply
      ? `Listo: ${cambios} valores actualizados (${piezas} piezas).`
      : `Dry-run: ${cambios} valores cambiarían (${piezas} piezas). Corre con --apply para aplicar.`
  );

  return { apply, cambios, piezas, mappings };
}

if (require.main === module) {
  (async () => {
    const args = parseArgs(process.argv);
    if (args.help) {
      console.log('Uso: bun run scripts/normalize-culturas.js [--dry-run] [--apply]');
      return;
    }
    await normalizeCulturasInDb({ apply: args.apply });
  })()
    .catch((err) => {
      console.error('Error en normalize-culturas:', err.message);
      process.exitCode = 1;
    })
    .finally(() => defaultDb.endPool());
}

module.exports = {
  normalizeCulturasInDb,
  parseArgs,
};
