'use strict';

const PHRASE_REPLACEMENTS = [
  [/\bmuseum[-\s_]+rietberg(?:[-\s_]+z(?:ü|u)rich)?\b/gi, ''],
  [/\binv\.?\s*nr\.?[-\s_]*\d{4}(?:\.\d+)+/gi, ''],
  [/^\s*\d{4}(?:\.\d+)+\s+/g, ''],
  [/\bvier\s+zusammengenähte\s+textilstücke\b/gi, 'Cuatro piezas textiles cosidas juntas'],
  [/\bgewebe\s+mit\s+tiermuster\b/gi, 'Tejido con motivos animales'],
  [/\bgewebe\s+mit\s+vogelmuster\b/gi, 'Tejido con motivos de ave'],
  [/\bwirkerei\s+mit\s+vogelmuster\b/gi, 'Tapicería con motivos de ave'],
  [/\bmännertunika\s*\(unku\)/gi, 'Túnica masculina (Unku)'],
  [/\bmännertunika\b/gi, 'Túnica masculina'],
  [/\bstein\s+mit\s+gesicht\b/gi, 'Piedra con rostro'],
  [/\bjaguar[-\s]+kopf\b/gi, 'Cabeza de jaguar'],
  [/\bohne\s+(?:montagetextil|montage)\b/gi, 'sin textil de montaje'],
  [/\bmit\s+(?:montagetextil|montage)\b/gi, 'con textil de montaje'],
  [/\bmontagetextil\b/gi, 'textil de montaje'],
  [/\bohne\s+sch(?:ü|u)ren\b/gi, 'sin cordones'],
  [/\bohne\s+schn(?:ü|u)re\b/gi, 'sin cordones'],
  [/\bmit\s+schn(?:ü|u)ren\b/gi, 'con cordones'],
  [/\bmit\s+kordeln\b/gi, 'con cordones'],
  [/\bohne\s+kordeln\b/gi, 'sin cordones'],
  [/\bmit\s+fransen\b/gi, 'con flecos'],
  [/\bohne\s+fransen\b/gi, 'sin flecos'],
  [/\beinzelne\s+steinperlen\b/gi, 'cuentas de piedra individuales'],
  [/\bgesamtmasse\b/gi, 'Medida total'],
  [/\bteilmasse\b/gi, 'Medida parcial'],
  [/\bgürt\b/gi, 'cinturón'],
];

const WORD_REPLACEMENTS = new Map([
  ['dreifussgefäss', 'Vasija trípode'],
  ['dreifussgefäß', 'Vasija trípode'],
  ['dreifußgefäß', 'Vasija trípode'],
  ['gefäss', 'Vasija'],
  ['gefäß', 'Vasija'],
  ['schale', 'Cuenco'],
  ['figur', 'Figura'],
  ['figürchen', 'Figurilla'],
  ['frauenfigur', 'Figura femenina'],
  ['männerfigur', 'Figura masculina'],
  ['tierfigur', 'Figura zoomorfa'],
  ['vogelfigur', 'Figura de ave'],
  ['gürtel', 'Cinturón'],
  ['gurt', 'Faja / cinturón'],
  ['kopf', 'Cabeza'],
  ['gewebe', 'Tejido'],
  ['doppelgewebe', 'Tejido doble'],
  ['netzgewebe', 'Tejido de red'],
  ['wirkerei', 'Tapicería'],
  ['stein', 'Piedra'],
  ['maske', 'Máscara'],
  ['mumienmaske', 'Máscara funeraria'],
  ['tuch', 'Paño'],
  ['kopftuch', 'Pañuelo de cabeza'],
  ['becher', 'Vaso'],
  ['puppe', 'Muñeca'],
  ['tasche', 'Bolsa'],
  ['stoffbeutel', 'Bolsa de tela'],
  ['schmuckborte', 'Borde ornamental'],
  ['borte', 'Borde'],
  ['bordüre', 'Borde'],
  ['fragment', 'Fragmento'],
  ['bruchstück', 'Fragmento'],
  ['hemdornament', 'Ornamento de camisa'],
  ['pektorale', 'Pectoral'],
  ['kette', 'Collar'],
  ['krug', 'Cántaro'],
  ['topf', 'Olla'],
  ['ohne', 'sin'],
  ['mit', 'con'],
  ['und', 'y'],
]);

function preserveSentenceCase(text) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return clean;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * Normaliza términos alemanes residuales en títulos y dimensiones de Rietberg hacia español.
 */
function normalizeGermanText(input, options = {}) {
  const original = input == null ? '' : String(input).trim();
  if (!original) {
    return { normalized: '', original: '', changed: false };
  }

  let current = original;
  for (const [pattern, replacement] of PHRASE_REPLACEMENTS) {
    current = current.replace(pattern, replacement);
  }

  current = current.replace(/[A-Za-zÀ-ÿß]+/g, (token) => {
    const mapped = WORD_REPLACEMENTS.get(token.toLowerCase());
    if (!mapped) return token;
    return token[0] === token[0].toLowerCase() && options.preserveLowercase
      ? mapped.toLowerCase()
      : mapped;
  });

  const normalized = options.preserveLowercase
    ? current.replace(/\s+/g, ' ').trim()
    : preserveSentenceCase(current);

  return {
    normalized: normalized || original,
    original,
    changed: normalized !== original,
  };
}

module.exports = {
  normalizeGermanText,
};
