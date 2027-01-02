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

test('lunas congeladas: moonValues lee moon_value, no la posición; Extreme/Insane y null = 0', () => {
  const lv = [
    { id: 1, difficulty: 'Easy Demon', moon_value: 65 }, { id: 2, difficulty: 'Medium Demon', moon_value: 20 },
    { id: 3, difficulty: 'Hard Demon', moon_value: null }, { id: 9, difficulty: 'Insane Demon', moon_value: 50 },
  ];
  const m = L.moonValues(lv);
  assert.equal(m.get(1), 65); assert.equal(m.get(2), 20); assert.equal(m.get(3), 0); assert.equal(m.has(9), false);
});
test('curva por posición (espejo de la asignación): 65 → 1 sobre Easy/Medium/Hard', () => {
  const lv = [1, 2, 3, 4].map(i => ({ id: i, pos: i, difficulty: 'Easy Demon' }))
    .concat([{ id: 9, pos: 9, difficulty: 'Insane Demon' }]);
  const m = L.moonCurveByPosition(lv);
  assert.equal(m.get(1), 65); assert.equal(m.get(4), 1); assert.equal(m.has(9), false);
  assert.equal(m.get(2), Math.round(1 + 64 * Math.pow(2 / 3, 1.5)));
});
test('impacto por jugador: Insane que sube gana puntos; lunas no cambian al reordenar', () => {
  // Lunas fijas: Easy 20 = 65 y Easy 21 = 30 (valores asignados al ingresar)
  const before = [
    { id: 10, pos: 2, difficulty: 'Insane Demon', moon_value: null }, { id: 11, pos: 5, difficulty: 'Extreme Demon', moon_value: null },
    { id: 12, pos: 8, difficulty: 'Insane Demon', moon_value: null },
    { id: 20, pos: 1, difficulty: 'Easy Demon', moon_value: 65 }, { id: 21, pos: 3, difficulty: 'Easy Demon', moon_value: 30 },
  ];
  // Y (12) sube a pos 2; X (10) baja a pos 8; las Easy 20 y 21 intercambian puestos
  const after = [
    { id: 10, pos: 8, difficulty: 'Insane Demon', moon_value: null }, { id: 11, pos: 5, difficulty: 'Extreme Demon', moon_value: null },
    { id: 12, pos: 2, difficulty: 'Insane Demon', moon_value: null },
    { id: 20, pos: 3, difficulty: 'Easy Demon', moon_value: 65 }, { id: 21, pos: 1, difficulty: 'Easy Demon', moon_value: 30 },
  ];
  const comps = [
    { player_lc: 'ana', name: 'Ana', level_id: 12 }, { player_lc: 'ana', name: 'Ana', level_id: 20 },
    { player_lc: 'luis', name: 'Luis', level_id: 11 },   // Extreme: no cambia
  ];
  const r = L.playerImpact(comps, before, after);
  const ana = r.players.find(p => p.player_lc === 'ana')!;
  assert.equal(ana.points.current, L.levelPoints(3));     // Y estaba en score 3
  assert.equal(ana.points.estimated, L.levelPoints(1));   // y pasa a score 1
  assert.ok(ana.points.diff > 0);
  // Easy 20 cambia de puesto pero conserva sus 65 lunas: sin diferencia de lunas
  assert.equal(ana.moons.current, 65); assert.equal(ana.moons.estimated, 65); assert.equal(ana.moons.diff, 0);
  assert.ok(!r.players.some(p => p.player_lc === 'luis'));  // Extreme sin cambio no aparece
  assert.equal(r.affected, 1);
  assert.equal(r.totals.moons_diff, 0);
});
