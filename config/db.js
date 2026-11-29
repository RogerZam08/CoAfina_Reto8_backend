'use strict';

const path = require('path');
const { Pool } = require('pg');

let envLoaded = false;
function isTestRuntime() {
  return process.env.NODE_ENV === 'test' || process.env.DISABLE_LIVE_DB === 'true';
}

function loadEnvOnce() {
  if (envLoaded || isTestRuntime()) return;
  envLoaded = true;
  try {
    require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
  } catch {
    // Permite ejecutar en entornos sin .env o sin dotenv en tests aislados
  }
}

let poolInstance = null;

function isDbConfigured() {
  if (isTestRuntime() && process.env.ALLOW_LIVE_DB_IN_TESTS !== 'true') {
    return false;
  }
  loadEnvOnce();
  return Boolean(process.env.DB_HOST && process.env.DB_USER && process.env.DB_NAME);
}

function getSslConfig() {
  if (process.env.DB_SSL !== 'true') return false;
  return {
    rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
    ...(process.env.DB_SSL_CA ? { ca: process.env.DB_SSL_CA.replace(/\\n/g, '\n') } : {}),
  };
}

function createPool() {
  loadEnvOnce();
  const pool = new Pool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: Number(process.env.DB_PORT) || 5432,
    ssl: getSslConfig(),
    max: Number(process.env.DB_POOL_MAX) || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 4_000,
  });

  pool.on('error', (err) => {
    console.error('[db] Error inesperado en cliente inactivo de PostgreSQL:', err.message);
  });

  return pool;
}

function getPool() {
  if (!poolInstance) {
    poolInstance = createPool();
  }
  return poolInstance;
}

async function query(text, params) {
  return getPool().query(text, params);
}

async function connect() {
  return getPool().connect();
}

async function endPool() {
  if (poolInstance) {
    const closing = poolInstance;
    poolInstance = null;
    await closing.end();
  }
}

module.exports = {
  isDbConfigured,
  getPool,
  getSslConfig,
  query,
  connect,
  end: endPool,
  endPool,
};
