'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  computeCommonsHashPath,
  repairWikimediaUrl,
  toWikimediaThumbUrl,
} = require('../lib/wikimedia-url');

test('computeCommonsHashPath computes canonical Wikimedia MD5 buckets', () => {
  assert.equal(computeCommonsHashPath('Museum-Rietberg-Zürich-Inv.Nr.-2025.458-Dreifussgefäss.jpg'), '0/08');
  assert.equal(computeCommonsHashPath('Museum-Rietberg-Zürich-Inv.Nr.-2025.343-Schale.jpg'), '4/46');
  assert.equal(computeCommonsHashPath('Museum-Rietberg-Zürich-Inv.Nr.-2025.424-Gefäss.jpg'), '9/99');
  assert.equal(computeCommonsHashPath('Museum-Rietberg-Zürich-Inv.Nr.-2025.1201-Bemaltes-Gewebe.jpg'), '7/78');
});

test('repairWikimediaUrl fixes erroneous /7/78/ directory hashes and strips utm params', () => {
  const broken = 'https://upload.wikimedia.org/wikipedia/commons/7/78/Museum-Rietberg-Z%C3%BCrich-Inv.Nr.-2025.1189-M%C3%A4nnertunika-%28Unku%29.jpg?utm_source=commons';
  const fixed = repairWikimediaUrl(broken);
  assert.match(fixed, /\/wikipedia\/commons\/0\/01\//);
  assert.equal(fixed.includes('utm_source'), false);
});

test('repairWikimediaUrl fixes /thumb/ paths and leaves external CDN URLs untouched', () => {
  const brokenThumb = 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/78/Museum-Rietberg-Z%C3%BCrich-Inv.Nr.-2025.343-Schale.jpg/500px-Museum-Rietberg-Z%C3%BCrich-Inv.Nr.-2025.343-Schale.jpg';
  const fixedThumb = repairWikimediaUrl(brokenThumb);
  assert.match(fixedThumb, /\/wikipedia\/commons\/thumb\/4\/46\/.*\/500px-/);

  const cloudinary = 'https://res.cloudinary.com/dknjjknco/image/upload/v1782266367/amatohtli/amatohtli_2025.1171.jpg';
  assert.equal(repairWikimediaUrl(cloudinary), cloudinary);
});

test('toWikimediaThumbUrl builds 500px thumb URL using repaired MD5 hash', () => {
  const full = 'https://upload.wikimedia.org/wikipedia/commons/7/78/Museum-Rietberg-Z%C3%BCrich-Inv.Nr.-2025.424-Gef%C3%A4ss.jpg';
  const thumb = toWikimediaThumbUrl(full, 500);
  assert.match(thumb, /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/thumb\/9\/99\/.+\/500px-.+/);
});

test('repairWikimediaUrl supports thumb.wikimedia.org and strips utm tracking params', () => {
  const raw = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2e/Head_of_Old_God%2C_Huehueteotl.jpg/960px-Head_of_Old_God%2C_Huehueteotl.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail';
  const cleaned = repairWikimediaUrl(raw);
  assert.equal(cleaned, 'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2e/Head_of_Old_God%2C_Huehueteotl.jpg/960px-Head_of_Old_God%2C_Huehueteotl.jpg');
});
