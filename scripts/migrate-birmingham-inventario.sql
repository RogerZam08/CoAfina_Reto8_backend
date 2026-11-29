-- Birmingham (Commons): BMA-* eran identificadores internos, no inventarios del museo.
-- El `id` público sale de objetos.external_id y no cambia. Sin inventario confirmado, queda NULL (ausente).
-- Único inventario confirmado: urna de Cocijo, "Museum purchase, 1965.33" (artsbma.org).
BEGIN;
UPDATE objetos o
   SET numero_inventario = NULL
  FROM colecciones c
 WHERE c.id = o.coleccion_id AND c.slug LIKE '%birmingham%'
   AND o.numero_inventario LIKE 'BMA-%';

UPDATE objetos
   SET numero_inventario = '1965.33',
       url_objeto = 'https://www.artsbma.org/collection/urn-representing-cosijo-the-god-of-rain/'
 WHERE external_id = 'birmingham-bma-1962-cocijo';
COMMIT;
