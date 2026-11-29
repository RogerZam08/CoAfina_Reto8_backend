#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { getPool, endPool } = require('../config/db');

async function initSchema(pool = getPool()) {
  const sqlPath = path.join(__dirname, 'init-schema.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  const client = await pool.connect();
  try {
    await client.query(sql);
  } finally {
    client.release();
  }
}

if (require.main === module) {
  initSchema()
    .then(() => {
      console.log('Esquema unificado Amatohtli inicializado correctamente.');
    })
    .catch((err) => {
      console.error('Error al inicializar esquema:', err.message);
      process.exitCode = 1;
    })
    .finally(() => endPool());
}

module.exports = { initSchema };
