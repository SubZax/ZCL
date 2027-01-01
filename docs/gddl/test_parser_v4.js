const assert = require('assert');
const { roundHalfAway, parseRating, parseLevelV4, parseNotFound } = require('./parser_v4');
let n = 0; const ok = m => { n++; console.log('PASS ' + m); };

// Respuesta real registrada: GET /api/levels/8660411 (Death Moon)
const deathMoon = {
  id: 'uuid-interno', levelId: 8660411, rating: 3.8175438596491227, defaultRating: null,
  enjoyment: 7.817940199335548, deviation: 0.8207274267679648, ratingCount: 9237, enjoymentCount: 9030,
  submissionCount: 9918, popularity: 16.07,
  Meta: { id: 8660411, name: 'Death Moon', description: 'Song by SHK.', difficulty: 'easy', rarity: 'feature',
          showcase: '_i1X9uFYxVE', seconds: 159, objects: 39830, 'Song.name': 'Death Moon',
          'Song.author': 'SoundHolicK', 'Publisher.name': 'Caustic' }
};
const p = parseLevelV4(deathMoon, 8660411);
assert.strictEqual(p.found, true); assert.strictEqual(p.rating, 3.8175438596491227);
assert.strictEqual(p.tier, 4); assert.strictEqual(p.difficulty, 'Easy Demon');
assert.strictEqual(p.name, 'Death Moon'); assert.strictEqual(p.showcase, '_i1X9uFYxVE');
ok('Death Moon: rating 3.8175 → tier 4, Easy Demon, nombre y vídeo');

// Redondeo std::round (mitad lejos de cero)
assert.strictEqual(roundHalfAway(2.5), 3); assert.strictEqual(roundHalfAway(-2.5), -3);
assert.strictEqual(roundHalfAway(2.4999), 2); assert.strictEqual(roundHalfAway(0), 0);
ok('redondeo como std::round: 2.5→3, -2.5→-3');

// rating -1 / ausente / null => unrated, sin fallback a defaultRating
const unr = { ...deathMoon, rating: -1, defaultRating: 5 };
const u = parseLevelV4(unr, 8660411);
assert.strictEqual(u.rating, null); assert.strictEqual(u.tier, null); ok('rating -1 => unrated; defaultRating ignorado');
const abs = { ...deathMoon }; delete abs.rating;
assert.strictEqual(parseLevelV4(abs, 8660411).rating, null); ok('rating ausente => unrated');
assert.strictEqual(parseRating(NaN), null); assert.strictEqual(parseRating(null), null); ok('NaN/null => unrated');

// 404 => no encontrado
assert.deepStrictEqual(parseNotFound(404, 999999999), { found: false, reason: 'not_found', gdId: 999999999 });
ok('404 => found:false, reason not_found');

// levelId distinto al pedido => no se acepta
assert.strictEqual(parseLevelV4(deathMoon, 123).found, false); ok('levelId no coincide => rechazado');

// Dificultad desconocida => difficulty null (el admin lo revisa)
const odd = { ...deathMoon, Meta: { ...deathMoon.Meta, difficulty: 'weird' } };
assert.strictEqual(parseLevelV4(odd, 8660411).difficulty, null); ok('dificultad desconocida => null');

console.log(`\nRESUMEN parser v4: ${n}/${n} OK`);
