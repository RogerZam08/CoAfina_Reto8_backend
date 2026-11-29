# Correcciones de la revisión de fuentes — 28-11-2026

Aporte de Jorge Ortega (rol: revisión de fuentes y datos abiertos), CoAfina 2026, Reto 08.

## 1. Fechas recuperadas en `data/catalog-snapshot.json` (5 objetos)

Cinco objetos del Museum Rietberg traían la fecha escrita en la etiqueta
(`date_label`) pero con `date_start`/`date_end` en nulo, así que el sistema los
contaba como «Fecha desconocida» y no aparecían en la línea de tiempo. Se
rellenó el rango numérico desde la propia etiqueta y la cultura de cada pieza,
se asignó la `era` con el vocabulario que ya usa el snapshot y se quitó
`fecha_rango` de `metadata_gaps`:

| Objeto | Etiqueta original | Rango aplicado | Era |
|---|---|---|---|
| rietberg-2025-275 (Olmeca) | «2.–primer milenio a. C.» | −2000 / −1 | Preclásico y Formativo tardío |
| rietberg-2025-276 (Olmeca) | «2.–primer milenio a. C.» | −2000 / −1 | Preclásico y Formativo tardío |
| rietberg-2025-473 (Teotihuacán) | «primera mitad primer milenio» | 1 / 500 | Intermedio temprano |
| rietberg-2025-1210 (Andes) | «Periodo Intermedio Temprano, primera mitad del primer milenio» | 1 / 500 | Intermedio temprano |
| rietberg-2025-618 (Valdivia) | «alrededor de 3000» | −3200 / −2800 | Formativo temprano |

Los rangos son lecturas conservadoras de la etiqueta de la fuente; si el
equipo prefiere otro criterio, basta revertir estas 5 fichas.

## 2. Fuentes evaluadas y no integradas (`lib/readiness.js`)

El Anexo §1.1 del reto preselecciona 6 museos, pero el catálogo integrado solo
tiene 3. Se agregó `evaluated_sources` a la respuesta de
`/api/collections/readiness` (campo nuevo, no altera `collections` ni
`overall`) con el estado honesto de cada fuente faltante:

- **The Met** — CC0 + API pública; integrable, pendiente (255 objetos en la
  versión anterior de Amatohtli).
- **LACMA** — libre solo el subconjunto marcado «Public Domain High Resolution
  Image Available»; **no** es CC0 general (33 objetos en la versión anterior).
- **Bernisches Historisches Museum** — sin dataset abierto verificado; **no**
  presentarlo como datos abiertos; licencia por confirmar foto por foto
  (9 objetos en la versión anterior).

Las mismas tres fichas se agregaron a la tabla de datasets del Portal Open
Data del frontend (`lib/api.ts`, `OPEN_DATASETS_SPECS`) y la columna de
The Met a la tabla de equivalencias de metadatos.

## 3. Lo que ya estaba correcto en este código (verificado, no se tocó)

- El sello Manteño y los pectorales Yotoco/Calima ya están en Ecuador/Colombia
  en este snapshot (el error era de la web vieja publicada).
- No hay números de inventario duplicados en el snapshot.
- El objeto Kuba (rietberg-2025-336, Congo) ya está marcado
  `is_precolumbian: false` y la API lo excluye por defecto.
