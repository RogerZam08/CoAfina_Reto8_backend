'use strict';

// Normalización canónica de `estilo_cultura` / `culture`.
//
// Colapsa variantes ortográficas, acentos omitidos, marcadores de incertidumbre
// ("Colima (?)") y duplicados entre "Cultura X" / "X" / sinónimos ("Nasca",
// "Nazca", "Cultura Nazca"; "Azteca (Mexica)" / "Azteca"; "Sicán (Lambayeque)" /
// "Cultura Sicán"; "Panama" / "Panamá Precolombino") preservando todas las
// convenciones verificadas del catálogo y pruebas T-076.

const ALIASES = new Map([
  ['cocle', 'Coclé'],
  ['cultura cocle', 'Coclé'],
  ['colima', 'Colima'],
  ['cultura colima', 'Colima'],
  ['chancay', 'Chancay'],
  ['cultura chancay', 'Chancay'],
  ['chavin', 'Chavín'],
  ['cultura chavin', 'Chavín'],
  ['chimu', 'Chimú'],
  ['cultura chimu', 'Chimú'],
  ['maya', 'Maya'],
  ['mayan', 'Maya'],
  ['cultura maya', 'Maya'],
  ['moche', 'Moche'],
  ['cultura moche', 'Moche'],
  ['inca', 'Inca'],
  ['incan', 'Inca'],
  ['cultura inca', 'Inca'],
  ['olmeca', 'Olmeca'],
  ['olmec', 'Olmeca'],
  ['cultura olmeca', 'Olmeca'],
  ['azteca', 'Azteca'],
  ['aztec', 'Azteca'],
  ['mexica', 'Azteca'],
  ['azteca (mexica)', 'Azteca'],
  ['cultura azteca', 'Azteca'],
  ['cultura mexica', 'Azteca'],
  ['teotihuacan', 'Teotihuacán'],
  ['cultura teotihuacan', 'Teotihuacán'],
  ['zapoteca', 'Zapoteca'],
  ['zapotec', 'Zapoteca'],
  ['cultura zapoteca', 'Zapoteca'],
  ['mixteca', 'Mixteca'],
  ['mixtec', 'Mixteca'],
  ['cultura mixteca', 'Mixteca'],
  ['tolteca', 'Tolteca'],
  ['toltec', 'Tolteca'],
  ['cultura tolteca', 'Tolteca'],
  ['tarasca', 'Tarasca'],
  ['cultura tarasca', 'Tarasca'],
  ['tlatilco', 'Tlatilco'],
  ['cultura tlatilco', 'Tlatilco'],
  ['tairona', 'Tairona'],
  ['cultura tairona', 'Tairona'],
  ['quimbaya', 'Quimbaya'],
  ['cultura quimbaya', 'Quimbaya'],
  ['calima', 'Calima'],
  ['cultura calima', 'Calima'],
  ['sinu', 'Sinú'],
  ['zenu', 'Sinú'],
  ['cultura sinu', 'Sinú'],
  ['cultura zenu', 'Sinú'],
  ['narino', 'Nariño'],
  ['cultura narino', 'Nariño'],
  ['taino', 'Taíno'],
  ['cultura taino', 'Taíno'],
  ['jalisco', 'Jalisco'],
  ['cultura jalisco', 'Jalisco'],
  ['nayarit', 'Nayarit'],
  ['cultura nayarit', 'Nayarit'],
  ['nicoya', 'Nicoya'],
  ['cultura nicoya', 'Nicoya'],
  ['cupisnique', 'Cupisnique'],
  ['cultura cupisnique', 'Cupisnique'],
  ['mapuche', 'Mapuche'],
  ['cultura mapuche', 'Mapuche'],
  ['diaguita', 'Diaguita'],
  ['cultura diaguita', 'Diaguita'],
  ['capuli', 'Capulí'],
  ['cultura capuli', 'Capulí'],
  ['michoacan', 'Michoacán'],
  ['huasteca', 'Huasteca'],
  ['huastec', 'Huasteca'],
  ['huaxtec', 'Huasteca'],
  ['valdivia', 'Cultura Valdivia'],
  ['cultura valdivia', 'Cultura Valdivia'],
  ['valdivia culture', 'Cultura Valdivia'],
  ['sican', 'Cultura Sicán'],
  ['cultura sican', 'Cultura Sicán'],
  ['sican (lambayeque)', 'Cultura Sicán'],
  ['lambayeque', 'Cultura Sicán'],
  ['sican culture', 'Cultura Sicán'],
  ['chupicuaro', 'Cultura Chupícuaro'],
  ['cultura chupicuaro', 'Cultura Chupícuaro'],
  ['mezcala', 'Cultura Mezcala'],
  ['cultura mezcala', 'Cultura Mezcala'],
  ['vicus', 'Cultura Vicús'],
  ['cultura vicus', 'Cultura Vicús'],
  ['paracas', 'Cultura Paracas'],
  ['cultura paracas', 'Cultura Paracas'],
  ['bahia', 'Cultura Bahía'],
  ['cultura bahia', 'Cultura Bahía'],
  ['chorrera', 'Cultura Chorrera'],
  ['cultura chorrera', 'Cultura Chorrera'],
  ['huari', 'Cultura Huari'],
  ['wari', 'Cultura Huari'],
  ['cultura huari', 'Cultura Huari'],
  ['cultura wari', 'Cultura Huari'],
  ['veracruz', 'Cultura Veracruz'],
  ['cultura veracruz', 'Cultura Veracruz'],
  ['veracruz clasico', 'Cultura Veracruz'],
  ['nazca', 'Cultura Nazca'],
  ['nasca', 'Cultura Nazca'],
  ['cultura nazca', 'Cultura Nazca'],
  ['cultura nasca', 'Cultura Nazca'],
  ['jama-coaque', 'Cultura Jama-Coaque'],
  ['cultura jama-coaque', 'Cultura Jama-Coaque'],
  ['mantena', 'Cultura Manteña'],
  ['cultura mantena', 'Cultura Manteña'],
  ['chontal', 'Cultura Chontal'],
  ['cultura chontal', 'Cultura Chontal'],
  ['ica', 'Cultura Ica'],
  ['cultura ica', 'Cultura Ica'],
  ['guangala', 'Cultura Guangala'],
  ['cultura guangala', 'Cultura Guangala'],
  ['machalilla', 'Cultura Machalilla'],
  ['cultura machalilla', 'Cultura Machalilla'],
  ['tuncahuan', 'Cultura Tuncahuán'],
  ['cultura tuncahuan', 'Cultura Tuncahuán'],
  ['panama', 'Panamá Precolombino'],
  ['panama precolombino', 'Panamá Precolombino'],
  ['cultura sin atribucion', 'Cultura sin atribución'],
  ['sin atribucion', 'Cultura sin atribución'],
]);

const LOWERCASE_PARTICLES = new Set(['de', 'del', 'y', 'o', 'sin']);

function titleCaseSegment(str) {
  let seenWord = false;
  return str.toLowerCase().replace(/(^|[\s\-'(/])(\p{L}+)(?=$|[\s\-'()/])/gu, (_, prefix, word) => {
    const isFirst = !seenWord;
    seenWord = true;
    if (!isFirst && LOWERCASE_PARTICLES.has(word)) return prefix + word;
    return prefix + word[0].toUpperCase() + word.slice(1);
  });
}

function normalizeSegment(segment) {
  let s = String(segment).trim().replace(/\s+/g, ' ');
  s = s.replace(/\s*\(\?\)\s*$/, '').replace(/\s*\?$/, '').trim();
  if (!s) return '';
  const key = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (ALIASES.has(key)) return ALIASES.get(key);
  return titleCaseSegment(s);
}

function normalizeCulture(value) {
  if (value == null) return null;
  const str = String(value).trim();
  if (!str) return null;
  const seen = new Set();
  const parts = [];
  for (const rawPart of str.split(',')) {
    const normalized = normalizeSegment(rawPart);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      parts.push(normalized);
    }
  }
  return parts.length ? parts.join(', ') : null;
}

module.exports = {
  ALIASES,
  normalizeCulture,
  normalizeSegment,
};
