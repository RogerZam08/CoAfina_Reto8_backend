'use strict';

const COUNTRY_NAMES = [
  ['República Democrática del Congo', ['republica democratica del congo', 'democratic republic of the congo', 'dr congo', 'congo']],
  ['Chile', ['chile', 'santiago', 'araucania', 'norte chico', 'coquimbo', 'arica']],
  ['Peru', ['peru']],
  ['Colombia', ['colombia']],
  ['Ecuador', ['ecuador']],
  ['Bolivia', ['bolivia']],
  ['Brazil', ['brazil', 'brasil']],
  ['Costa Rica', ['costa rica']],
  ['Guatemala', ['guatemala']],
  ['Honduras', ['honduras']],
  ['Belize', ['belize', 'belice']],
  ['El Salvador', ['el salvador']],
  ['Nicaragua', ['nicaragua']],
  ['Panama', ['panama']],
  ['Mexico', ['mexico']],
];

const REGION_COUNTRIES = [
  ['Chile', ['mapuche', 'diaguita', 'diaguita inca', 'inca diaguita', 'el vergel', 'gorbea', 'huentelauquen', 'chinchorro', 'atacama', 'llolleo', 'bato', 'pitren', 'chemamull', 'piedra clava']],
  ['Peru', ['chancay', 'ica', 'inca', 'chimu', 'moche', 'nazca', 'nasca', 'paracas', 'chavin', 'sican', 'lambayeque', 'vicus', 'cupisnique', 'huari', 'wari', 'tiwanaku', 'quipu']],
  ['Ecuador', ['valdivia', 'bahia', 'chorrera', 'guangala', 'jama coaque', 'machalilla', 'mantena', 'tuncahuan', 'carchi', 'la tolita', 'capuli']],
  ['Colombia', ['calima', 'quimbaya', 'tairona', 'narino', 'tumaco', 'sinu', 'zenu', 'piartal']],
  ['Costa Rica', ['guanacaste', 'vertiente atlantica', 'nicoya']],
  ['Guatemala', ['peten', 'usumacinta', 'tikal', 'waka', 'aguateca']],
  ['Honduras', ['ulua', 'maya ulua', 'copan']],
  ['Mexico', [
    'colima', 'guerrero', 'jalisco', 'michoacan', 'oaxaca', 'veracruz', 'guanajuato',
    'yucatan', 'campeche', 'chiapas', 'jaina', 'tlatilco', 'chupicuaro', 'teotihuacan',
    'olmeca', 'tarasca', 'purepecha', 'zapoteca', 'mixteca', 'tolteca', 'azteca',
    'mexica', 'mezcala', 'chontal', 'nayarit', 'huasteca', 'chochola', 'xipe totec',
  ]],
];

const CULTURE_COUNTRIES = new Map([
  ...['mapuche', 'diaguita', 'diaguita inca', 'inca diaguita', 'el vergel', 'gorbea', 'huentelauquen', 'chinchorro', 'atacama', 'llolleo', 'bato', 'pitren']
    .map(culture => [culture, 'Chile']),
  ...['chancay', 'inca', 'chimu', 'moche', 'nazca', 'nasca', 'paracas', 'chavin', 'sican', 'lambayeque', 'vicus', 'cupisnique', 'huari', 'wari', 'tiwanaku', 'ica', 'chimu inca', 'andes centrales']
    .map(culture => [culture, 'Peru']),
  ...['valdivia', 'bahia', 'chorrera', 'guangala', 'jama coaque', 'machalilla', 'mantena', 'tuncahuan', 'tumaco la tolita', 'la tolita', 'capuli']
    .map(culture => [culture, 'Ecuador']),
  ...['calima', 'quimbaya', 'tairona', 'narino', 'tumaco', 'sinu', 'zenu', 'piartal']
    .map(culture => [culture, 'Colombia']),
  ...['nicoya'].map(culture => [culture, 'Costa Rica']),
  ...['maya ulua'].map(culture => [culture, 'Honduras']),
  ...['taino'].map(culture => [culture, 'Caribe']),
  ...['maya'].map(culture => [culture, 'Guatemala']),
  ...[
    'azteca', 'mexica', 'mezcala', 'chontal', 'nayarit', 'olmeca', 'tarasca', 'purepecha',
    'colima', 'jalisco', 'veracruz', 'teotihuacan', 'chupicuaro', 'tlatilco', 'tolteca',
    'zapoteca', 'mixteca', 'chochola', 'huasteca', 'jaina',
  ].map(culture => [culture, 'Mexico']),
  ...['kuba'].map(culture => [culture, 'República Democrática del Congo']),
]);

const SUBREGION_COORDINATES = [
  ['yucatan', [-89.0943, 20.7099]],
  ['campeche', [-90.5349, 19.8301]],
  ['jaina', [-90.4833, 20.2067]],
  ['chiapas', [-92.6376, 16.7569]],
  ['oaxaca', [-96.7266, 17.0732]],
  ['veracruz', [-96.1342, 19.1738]],
  ['teotihuacan', [-98.8438, 19.6923]],
  ['estado de mexico', [-99.6557, 19.2826]],
  ['ciudad de mexico', [-99.1332, 19.4326]],
  ['guerrero', [-99.5058, 17.4392]],
  ['michoacan', [-101.7068, 19.5665]],
  ['guanajuato', [-101.2574, 21.0190]],
  ['jalisco', [-103.3496, 20.6597]],
  ['colima', [-103.7241, 19.2452]],
  ['nayarit', [-104.8455, 21.7514]],
  ['peten', [-89.8988, 16.9256]],
  ['usumacinta', [-91.2241, 17.2116]],
  ['ulua', [-87.9500, 15.3000]],
  ['guanacaste', [-85.4437, 10.4272]],
  ['carchi', [-77.9167, 0.6667]],
  ['capuli', [-77.6500, 0.8500]],
  ['chorrera', [-79.9000, -1.8500]],
  ['sinu', [-75.8814, 8.7480]],
  ['tairona', [-73.9200, 11.1600]],
  ['costa sur', [-75.1300, -14.8300]],
  ['costa central', [-77.0428, -12.0464]],
  ['costa norte', [-79.0286, -8.1116]],
  ['cupisnique', [-79.4100, -7.4100]],
  ['chancay', [-77.2672, -11.5625]],
  ['nazca', [-74.9389, -14.8310]],
  ['nasca', [-74.9389, -14.8310]],
  ['moche', [-79.0094, -8.1331]],
  ['chimu', [-79.0747, -8.1058]],
  ['paracas', [-76.2508, -13.8350]],
  ['chavin', [-77.1778, -9.5936]],
  ['cusco', [-71.9675, -13.5319]],
  ['inca', [-71.9675, -13.5319]],
  ['chinchorro', [-70.3126, -18.4783]],
  ['atacama', [-68.2000, -22.9100]],
  ['diaguita', [-71.2500, -29.9000]],
  ['norte chico', [-71.2500, -29.9000]],
  ['huentelauquen', [-71.5400, -31.5800]],
  ['el vergel', [-72.7100, -37.8000]],
  ['gorbea', [-72.6800, -39.1000]],
  ['mapuche', [-72.5904, -38.7359]],
  ['araucania', [-72.5904, -38.7359]],
  ['antillas', [-70.1627, 18.7357]],
  ['taino', [-69.9312, 18.4861]],
];

function normalizeLabel(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasPhrase(text, phrase) {
  const normalizedPhrase = normalizeLabel(phrase);
  return Boolean(normalizedPhrase) && ` ${text} `.includes(` ${normalizedPhrase} `);
}

function normalizeCulture(value) {
  return normalizeLabel(value)
    .replace(/^(?:cultura|culture)\s+/, '')
    .replace(/\s+(?:cultura|culture)$/, '')
    .trim();
}

function resolveMayaCountry(normalizedRegion) {
  if (hasPhrase(normalizedRegion, 'mexico') || hasPhrase(normalizedRegion, 'yucatan') ||
      hasPhrase(normalizedRegion, 'campeche') || hasPhrase(normalizedRegion, 'chiapas') ||
      hasPhrase(normalizedRegion, 'jaina')) {
    return 'Mexico';
  }
  if (hasPhrase(normalizedRegion, 'belize') || hasPhrase(normalizedRegion, 'belice')) return 'Belize';
  if (hasPhrase(normalizedRegion, 'honduras') || hasPhrase(normalizedRegion, 'copan') || hasPhrase(normalizedRegion, 'ulua')) return 'Honduras';
  if (hasPhrase(normalizedRegion, 'el salvador')) return 'El Salvador';
  return 'Guatemala';
}

function getCountryFromRegion(region, estiloCultura) {
  const normalizedRegion = normalizeCulture(region);
  const normalizedCultures = String(estiloCultura || '')
    .split(/[,;|]/)
    .map(normalizeCulture)
    .filter(Boolean);

  if (!normalizedRegion && normalizedCultures.length === 0) return 'Desconocido';

  if (normalizedCultures.includes('maya') && normalizedRegion) {
    const explicit = COUNTRY_NAMES.find(([, labels]) =>
      labels.some(label => hasPhrase(normalizedRegion, label))
    );
    if (explicit) return explicit[0];
    return resolveMayaCountry(normalizedRegion);
  }

  for (const [country, labels] of COUNTRY_NAMES) {
    if (labels.some(label => hasPhrase(normalizedRegion, label))) return country;
  }

  for (const [country, labels] of REGION_COUNTRIES) {
    if (labels.some(label => hasPhrase(normalizedRegion, label))) return country;
  }

  for (const culture of normalizedCultures) {
    if (culture === 'maya') return resolveMayaCountry(normalizedRegion);
    const country = CULTURE_COUNTRIES.get(culture);
    if (country) return country;
  }

  return 'Desconocido';
}

function getCoordinatesForRegion(region, estiloCultura) {
  const combined = normalizeLabel(`${region || ''} ${estiloCultura || ''}`);
  if (combined) {
    for (const [key, coords] of SUBREGION_COORDINATES) {
      if (hasPhrase(combined, key)) return coords;
    }
  }

  const country = getCountryFromRegion(region, estiloCultura);
  switch (country) {
    case 'Chile': return [-70.6524, -33.4389];
    case 'Peru': return [-75.0152, -9.1900];
    case 'Colombia': return [-74.2973, 4.5709];
    case 'Ecuador': return [-78.1834, -1.8312];
    case 'Bolivia': return [-63.5887, -16.2902];
    case 'Brazil': return [-51.9253, -14.2350];
    case 'Costa Rica': return [-83.7534, 9.7489];
    case 'Guatemala': return [-90.2308, 15.7835];
    case 'Belize': return [-88.4976, 17.1899];
    case 'Honduras': return [-86.2419, 15.1999];
    case 'El Salvador': return [-88.8965, 13.7942];
    case 'Nicaragua': return [-85.2072, 12.8654];
    case 'Panama': return [-80.7821, 8.5380];
    case 'Mexico': return [-102.5528, 23.6345];
    case 'Caribe': return [-70.1627, 18.7357];
    case 'República Democrática del Congo': return [21.7587, -4.0383];
    default: return null;
  }
}

module.exports = { getCountryFromRegion, getCoordinatesForRegion };
