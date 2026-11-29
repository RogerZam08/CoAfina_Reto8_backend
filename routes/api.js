'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const APIVIEW = require('../views/api-view');

const expensiveLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too Many Requests', message: 'Límite temporal excedido; intenta en unos segundos.' },
});

const adminLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too Many Requests', message: 'Límite administrativo excedido; intenta nuevamente en 15 minutos.' },
});

// Salud, documentación, facetas y métricas institucionales
router.get('/', APIVIEW.inicio);
router.get('/health', APIVIEW.health);
router.get('/openapi.json', APIVIEW.openapiJson);
router.get('/docs', APIVIEW.docsHtml);
router.get('/colecciones', APIVIEW.colecciones);
router.get('/filters', APIVIEW.filters);
router.get('/themes', APIVIEW.themes);
router.get('/collections/readiness', APIVIEW.collectionsReadiness);
router.get('/export/:format', APIVIEW.exportDataset);

// Catálogo armonizado + participación comunitaria + guía curatorial
router.get('/artworks', APIVIEW.artworks);
router.get('/artworks/:id/contributions', APIVIEW.listContributions);
router.post('/artworks/:id/contributions', expensiveLimiter, APIVIEW.createContribution);
router.get('/artworks/:id', APIVIEW.artworkById);
router.post('/ai/guide', expensiveLimiter, APIVIEW.aiGuide);

// Rutas heredadas compatibles y endurecidas
router.get('/objects', APIVIEW.obtenerTodos);
router.get('/objects/anio/:year', APIVIEW.obtenerPorAnio);
router.get('/objects/desconocidos', APIVIEW.obtenerDesconocidos);
router.get('/objects/buscar', APIVIEW.buscar);
router.get('/wiki/:title', APIVIEW.wiki);
router.get('/regions', APIVIEW.regions);
router.get('/proxy', expensiveLimiter, APIVIEW.imageProxy);
router.get('/check-urls', adminLimiter, APIVIEW.checkUrls);

module.exports = router;
