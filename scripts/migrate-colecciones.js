#!/usr/bin/env node
/**
 * Ejecuta la migración multi-colección de forma transaccional y aditiva.
 *
 * Uso: bun run scripts/migrate-colecciones.js
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { getPool, endPool } = require('../config/db');

async function migrate(pool = getPool()) {
  const client = await pool.connect();
  try {
    const sqlPath = path.join(__dirname, 'migrate-colecciones.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await client.query(sql);
    console.log('Migración multi-colección y aportes comunitarios completada sin borrar datos.');
  } finally {
    client.release();
  }
}

if (require.main === module) {
  migrate()
    .catch((err) => {
      console.error('\nError en la migración:', err.message);
      process.exitCode = 1;
    })
    .finally(() => endPool());
}

module.exports = { migrate };
