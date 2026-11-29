#!/usr/bin/env node
/**
 * AMATOHTLI — Sincroniza secuencialmente las colecciones Wikimedia Commons
 * registradas en la tabla `colecciones` (`categoria_commons IS NOT NULL`).
 *
 * Uso:
 *   bun run scripts/sync-all.js
 *   bun run scripts/sync-all.js --dry-run
 *   bun run scripts/sync-all.js --dry-run --limit 20
 */

'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const defaultDb = require('../config/db');

const SAFE_CATEGORY_RE = /^Category:[^\r\n\0]{1,200}$/;

function parseArgs(argv = process.argv) {
  const args = { dryRun: false, limit: null, help: false };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--limit') {
      const raw = argv[i + 1];
      i += 1;
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 5000) {
        throw new Error('--limit debe ser un entero positivo entre 1 y 5000');
      }
      args.limit = parsed;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else {
      throw new Error(`Argumento desconocido: ${token}`);
    }
  }
  return args;
}

function validateCategory(category) {
  if (typeof category !== 'string') {
    throw new Error('categoria_commons inválida: se esperaba cadena de texto');
  }
  const clean = category.trim();
  if (!SAFE_CATEGORY_RE.test(clean)) {
    throw new Error(`categoria_commons inválida (debe iniciar con "Category:"): ${clean.slice(0, 80)}`);
  }
  return clean;
}

function runSync(category, { dryRun = false, limit = null } = {}, spawnImpl = spawn) {
  const validCategory = validateCategory(category);
  return new Promise((resolve) => {
    const scriptPath = path.resolve(__dirname, 'sync-commons.js');
    const args = [scriptPath, '--category', validCategory];
    if (dryRun) args.push('--dry-run');
    if (limit !== null && limit !== undefined) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000) {
        resolve(1);
        return;
      }
      args.push('--limit', String(limit));
    }
    const child = spawnImpl(process.execPath, args, {
      stdio: 'inherit',
      cwd: path.resolve(__dirname, '..'),
      shell: false,
    });
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', (err) => {
      console.error(`Error al ejecutar sync-commons para ${validCategory}:`, err.message);
      resolve(1);
    });
  });
}

async function runAll({ dryRun = false, limit = null, dbClient = defaultDb, runner = runSync } = {}) {
  if (typeof dbClient.isDbConfigured === 'function' && !dbClient.isDbConfigured()) {
    throw new Error('Base de datos no configurada (define DB_HOST/DB_USER/DB_NAME antes de ejecutar)');
  }

  const { rows } = await dbClient.query(
    `SELECT id, nombre, categoria_commons
       FROM colecciones
      WHERE categoria_commons IS NOT NULL AND BTRIM(categoria_commons) <> ''
      ORDER BY id ASC`
  );

  if (!rows.length) {
    console.log('No hay colecciones Commons registradas en la tabla `colecciones`.');
    return { total: 0, ok: 0, failed: 0 };
  }

  console.log(`\nSincronizando ${rows.length} colecciones Commons${dryRun ? ' (dry-run)' : ''}...\n`);
  let ok = 0;
  let failed = 0;
  for (const row of rows) {
    console.log(`\n===== ${row.nombre} =====`);
    let code = 1;
    try {
      const cat = validateCategory(row.categoria_commons);
      code = await runner(cat, { dryRun, limit });
    } catch (err) {
      console.warn(`Colección omitida (${row.id}): ${err.message}`);
    }
    if (code === 0) ok += 1;
    else failed += 1;
  }

  console.log(`\nTerminado: ${ok} colecciones OK, ${failed} con error.`);
  return { total: rows.length, ok, failed };
}

if (require.main === module) {
  (async () => {
    const args = parseArgs(process.argv);
    if (args.help) {
      console.log('Uso: bun run scripts/sync-all.js [--dry-run] [--limit N]');
      return;
    }
    const summary = await runAll(args);
    if (summary.failed > 0) process.exitCode = 1;
  })()
    .catch((err) => {
      console.error('Error en sync-all:', err.message);
      process.exitCode = 1;
    })
    .finally(() => defaultDb.endPool());
}

module.exports = {
  SAFE_CATEGORY_RE,
  parseArgs,
  runAll,
  runSync,
  validateCategory,
};
