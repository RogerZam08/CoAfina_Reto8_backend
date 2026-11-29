'use strict';

require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const { endPool } = require('../config/db');
const { DOCS_STYLE_SHA256 } = require('./openapi');

function buildCorsOptions() {
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (configured.includes('*') || configured.includes(origin)) return callback(null, true);
      if (process.env.NODE_ENV !== 'production') {
        if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) {
          return callback(null, true);
        }
      }
      const err = new Error(`Origen CORS no permitido: ${origin}`);
      err.status = 403;
      return callback(err);
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    exposedHeaders: ['X-Total-Count', 'X-Data-Source'],
  };
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');

  if (process.env.TRUST_PROXY !== undefined && process.env.TRUST_PROXY.trim() !== '') {
    const raw = process.env.TRUST_PROXY.trim();
    app.set('trust proxy', raw === 'true' ? 1 : raw === 'false' ? false : Number(raw) || raw);
  } else {
    app.set('trust proxy', false);
  }

  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'same-origin' },
    xFrameOptions: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: process.env.NODE_ENV === 'production'
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", `'sha256-${DOCS_STYLE_SHA256}'`],
        imgSrc: ["'self'", 'data:'],
      },
    },
  }));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
    next();
  });
  app.use(compression());
  app.use(cors(buildCorsOptions()));
  app.use(express.json({ limit: '256kb' }));

  if (process.env.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      max: Number(process.env.RATE_LIMIT_MAX) || 240,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too Many Requests', message: 'Demasiadas peticiones; intenta nuevamente en un minuto.' },
    })
  );

  app.use(
    '/images',
    express.static(path.join(__dirname, '..', 'public', 'images'), {
      maxAge: '7d',
      immutable: true,
      etag: true,
      lastModified: true,
      setHeaders(res) {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    })
  );

  app.use('/api', require('../routes/api'));

  // 404 unificado en JSON (nunca HTML por defecto)
  app.use((req, res) => {
    res.status(404).json({
      error: 'Not Found',
      message: `Ruta no encontrada: ${req.method} ${req.originalUrl}`,
    });
  });

  // Error handler global Express 5 en JSON sin filtrar stack traces
  app.use((err, req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Bad Request', message: 'Cuerpo JSON malformado.' });
    }
    const status = Number(err.status || err.statusCode) || 500;
    if (status >= 500) {
      console.error('[server] Error interno:', err.message);
    }
    return res.status(status).json({
      error: status >= 500 ? 'Internal Server Error' : 'Request Error',
      message: status >= 500 ? 'Error interno del servidor' : err.message,
    });
  });

  return app;
}

function startServer(port = Number(process.env.PORT) || 3001) {
  const app = createApp();
  const server = app.listen(port, () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    console.log(`Servidor Amatohtli escuchando en http://localhost:${actualPort}`);
    console.log(`Documentación OpenAPI: http://localhost:${actualPort}/api/docs`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await endPool().catch(() => {});
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return server;
}

module.exports = {
  buildCorsOptions,
  createApp,
  startServer,
};
