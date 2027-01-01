import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../lib.ts';
import { CATALOG, DEATH_MOON_JSON, ACROPOLIS_TAGS, ACROPOLIS_JSON, NO_TAGS } from './fixtures.ts';

test('parser v4: Death Moon real → rating, tier 4, Easy, nombre, showcase, descripción', () => {
  const p = L.parseLevelV4(DEATH_MOON_JSON, 8660411);
  assert.equal(p.found, true); assert.equal(p.rating, 3.8175438596491227); assert.equal(p.tier, 4);
  assert.equal(p.difficulty, 'Easy Demon'); assert.equal(p.name, 'Death Moon'); assert.equal(p.showcase, '_i1X9uFYxVE');
  assert.equal(p.description, 'Song by SHK.');
});
test('redondeo std::round: la mitad se aleja de cero', () => {
  assert.equal(L.roundHalfAway(2.5), 3); assert.equal(L.roundHalfAway(-2.5), -3); assert.equal(L.roundHalfAway(2.4999), 2);
});
test('rating -1, ausente o NaN => sin rating; defaultRating ignorado', () => {
  assert.equal(L.parseLevelV4({ ...DEATH_MOON_JSON, rating: -1, defaultRating: 5 }, 8660411).rating, null);
  assert.equal(L.parseRating(NaN), null); assert.equal(L.parseRating(undefined), null);
});
test('levelId distinto => no se acepta', () => { assert.equal(L.parseLevelV4(DEATH_MOON_JSON, 123).found, false); });
test('catálogo: 20 tags con nombres correctos; description/ordering null (pendiente)', () => {
  assert.equal(CATALOG.size, 20); assert.equal(CATALOG.get(20)!.name, 'Swing'); assert.equal(CATALOG.get(14)!.name, 'Timings');
  assert.equal(CATALOG.get(14)!.description, null); assert.equal(CATALOG.get(14)!.ordering, null);
});
test('Acropolis: 12 tags conservados; representativos Timings(683) y Slow-Paced(624)', () => {
  assert.equal(ACROPOLIS_TAGS.associations.length, 12);
  assert.deepEqual(L.representativeTags(ACROPOLIS_TAGS.associations, CATALOG).map(t => [t.name, t.reactCount]), [['Timings', 683], ['Slow-Paced', 624]]);
});
test('representativos: cero => [], uno => uno, tag desconocido excluido', () => {
  assert.deepEqual(L.representativeTags([], CATALOG), []);
  assert.equal(L.representativeTags([{ tagId: 1, reactCount: 3 }], CATALOG).length, 1);
  assert.deepEqual(L.representativeTags([{ tagId: 999, reactCount: 9999 }, { tagId: 1, reactCount: 3 }], CATALOG).map(t => t.tagId), [1]);
});
test('empate: ordering del catálogo, luego tagId', () => {
  const c = new Map([[2, { id: 2, name: 'Ship', description: null, ordering: 9 }], [3, { id: 3, name: 'Ball', description: null, ordering: 4 }], [4, { id: 4, name: 'UFO', description: null, ordering: 1 }]]);
  assert.deepEqual(L.representativeTags([{ tagId: 2, reactCount: 50 }, { tagId: 3, reactCount: 50 }, { tagId: 4, reactCount: 10 }], c).map(t => t.name), ['Ball', 'Ship']);
  const d = new Map([[7, { id: 7, name: 'Spider', description: null, ordering: null }], [5, { id: 5, name: 'Wave', description: null, ordering: null }]]);
  assert.deepEqual(L.representativeTags([{ tagId: 7, reactCount: 9 }, { tagId: 5, reactCount: 9 }], d).map(t => t.name), ['Wave', 'Spider']);
});
test('tags incoherentes, duplicados, negativos y respuestas malformadas => incidencia', () => {
  assert.ok(L.parseLevelTags({ Count: 5, value: ACROPOLIS_TAGS_JSON_FIRST() }).issues.includes('tags_count_mismatch'));
  assert.ok(L.parseLevelTags({ value: [{ tagId: 1, ReactCount: -1 }] }).issues.includes('tag_entry_invalid'));
  assert.ok(L.parseLevelTags({ value: [{ tagId: 1, ReactCount: 2 }, { tagId: 1, ReactCount: 2 }] }).issues.includes('tag_duplicate'));
  assert.deepEqual(L.parseLevelTags(null).issues, ['tags_malformed']);
});
function ACROPOLIS_TAGS_JSON_FIRST() { return [{ tagId: 14, ReactCount: 1, HasVoted: false }]; }
test('showcase: id válido de 11 caracteres => enlace; otros => sin enlace', () => {
  assert.deepEqual(L.validateShowcase('_i1X9uFYxVE'), { valid: true, url: 'https://www.youtube.com/watch?v=_i1X9uFYxVE' });
  assert.equal(L.validateShowcase('corto').valid, false); assert.equal(L.validateShowcase('_i1X9uFYxVE!!').valid, false);
  assert.equal(L.validateShowcase(null).url, null);
});
test('autoposición: orden por rating; Extreme y AREDL no se mueven; empates conservan orden', () => {
  const lv = [
    { id: 1, pos: 1, difficulty: 'Easy Demon', aredlPos: null, rating: 5, found: true },
    { id: 2, pos: 2, difficulty: 'Extreme Demon', aredlPos: 250, rating: 99, found: true },
    { id: 3, pos: 3, difficulty: 'Hard Demon', aredlPos: null, rating: 20, found: true },
    { id: 4, pos: 4, difficulty: 'Insane Demon', aredlPos: null, rating: 10, found: true },
    { id: 5, pos: 5, difficulty: 'Insane Demon', aredlPos: 40, rating: 50, found: true },
  ];
  const to = Object.fromEntries(L.autoposition(lv).map(m => [m.id, m.to]));
  assert.deepEqual(to, { 1: 4, 2: 2, 3: 1, 4: 3, 5: 5 });
});
test('set_level_order simulado coincide con la autoposición; sin duplicados', () => {
  const lv = [
    { id: 1, pos: 1, difficulty: 'Easy Demon', aredlPos: null, rating: 5, found: true },
    { id: 2, pos: 2, difficulty: 'Hard Demon', aredlPos: null, rating: 9, found: true },
    { id: 3, pos: 3, difficulty: 'Insane Demon', aredlPos: null, rating: 7, found: true },
    { id: 4, pos: 4, difficulty: 'Extreme Demon', aredlPos: 250, rating: 99, found: true },
    { id: 5, pos: 5, difficulty: 'Medium Demon', aredlPos: null, rating: null, found: false },
  ];
  const after = L.simulateSetLevelOrder(lv, L.orderIds(lv));
  assert.deepEqual(Object.fromEntries(after.map(l => [l.id, l.pos])), Object.fromEntries(L.autoposition(lv).map(m => [m.id, m.to])));
  assert.deepEqual(after.map(l => l.pos).sort((a, b) => a - b), [1, 2, 3, 4, 5]);
});
test('score_pos = rango entre Extreme e Insane por (pos, id); puntos = fórmula de la base', () => {
  const r = L.scoreRanks([{ id: 1, pos: 5, difficulty: 'Insane Demon' }, { id: 2, pos: 3, difficulty: 'Extreme Demon' }, { id: 3, pos: 4, difficulty: 'Easy Demon' }]);
  assert.equal(r.get(2), 1); assert.equal(r.get(1), 2); assert.equal(r.has(3), false);
  assert.equal(L.levelPoints(1), 150); assert.equal(L.levelPoints(150), 25); assert.equal(L.levelPoints(75), 69.64);
  assert.equal(L.levelPoints(151), 0); assert.equal(L.levelPoints(null), 0);
});
test('plan: rating/tier/nombre/showcase; sin campo difficulty; band_mismatch pendiente; Extreme fuera', () => {
  const levels = [
    { id: 1, gd_id: '8660411', difficulty: 'Easy Demon', pos: 10, aredlPos: null },
    { id: 2, gd_id: '5155022', difficulty: 'Insane Demon', pos: 11, aredlPos: null },
    { id: 3, gd_id: '111', difficulty: 'Extreme Demon', pos: 12, aredlPos: 250 },
  ];
  const f = new Map<string, L.Fetched>([
    ['8660411', { status: 'ok', json: DEATH_MOON_JSON, tags: NO_TAGS }],
    ['5155022', { status: 'ok', json: ACROPOLIS_JSON, tags: ACROPOLIS_TAGS }],
  ]);
  const p = L.buildSyncPlan(levels, f, CATALOG);
  assert.equal(p.updates.length, 2); assert.ok(!p.updates.some(u => 'difficulty' in u));
  assert.equal(p.updates.find(u => u.id === 1)!.gddl_tier, 4);
  assert.deepEqual(p.updates.find(u => u.id === 2)!.reps.map(t => t.name), ['Timings', 'Slow-Paced']);
  assert.ok(p.pending.some(s => s.startsWith('band_mismatch')));
  assert.ok(!p.updates.some(u => u.id === 3));
});
