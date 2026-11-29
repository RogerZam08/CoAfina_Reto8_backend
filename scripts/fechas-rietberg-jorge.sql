-- Rangos documentados en docs/CORRECCIONES-FUENTES-2026-11-28.md.
UPDATE objetos o SET date_start = f.inicio, date_end = f.fin
FROM (VALUES ('rietberg-2025-275', -2000, -1), ('rietberg-2025-276', -2000, -1),
             ('rietberg-2025-473', 1, 500), ('rietberg-2025-1210', 1, 500),
             ('rietberg-2025-618', -3200, -2800)) AS f(id, inicio, fin)
WHERE o.external_id = f.id AND o.date_start IS NULL AND o.date_end IS NULL;
