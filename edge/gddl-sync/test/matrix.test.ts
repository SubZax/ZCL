// Matriz de casos de sincronización GDDL sobre fixtures. NO es una validación en vivo contra gdladder.com:
// el entorno de desarrollo no tiene acceso a la API. Los datos reales son los proporcionados por el usuario
// (Death Moon, tags de Acropolis y catálogo de 20 tags); el resto son casos sintéticos y se indican como tales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSyncPlan, parseLevelV4, type ZclLevel, type Fetched } from '../lib.ts';
import { DEATH_MOON_JSON, ACROPOLIS_JSON, ACROPOLIS_TAGS, NO_TAGS, CATALOG } from './fixtures.ts';

const ok = (json: unknown, tags = NO_TAGS): Fetched => ({ status: 'ok', json, tags });
const lvl = (id: number, pos: number, difficulty: string | null, gd_id: string, aredlPos: number | null = null): ZclLevel =>
  ({ id, pos, difficulty, gd_id, aredlPos });
const rated = (gdId: number, rating: number | null, name = 'Sintético', extra: Record<string, unknown> = {}) => ({
  id: 'sint', levelId: gdId, rating, defaultRating: null, ...extra,
  Meta: { id: gdId, name, description: 'Descripción sintética', difficulty: 'hard', showcase: null },
});

test('M1 real: Death Moon → rating, tier, nombre y descripción GDDL (dato real proporcionado)', () => {
  const plan = buildSyncPlan([lvl(1, 1, 'Easy Demon', '8660411')], new Map([['8660411', ok(DEATH_MOON_JSON)]]), CATALOG);
  const u = plan.updates[0];
  assert.equal(u.gddl_status, 'ok');
  assert.equal(u.gddl_tier, 4);
  assert.equal(u.gddl_name, 'Death Moon');
  assert.equal(u.gddl_description, 'Song by SHK.');
  assert.equal(plan.flagged.length, 0);
});

test('M2 real: Acropolis (tags reales, rating FIXTURE no verificado) → 12 tags y representativos', () => {
  const plan = buildSyncPlan([lvl(2, 1, 'Insane Demon', '5155022')], new Map([['5155022', ok(ACROPOLIS_JSON, ACROPOLIS_TAGS)]]), CATALOG);
  const u = plan.updates[0];
  assert.equal(u.tags.length, 12, 'se guardan todos los tags');
  assert.deepEqual(u.reps.map(r => r.name), ['Timings', 'Slow-Paced'], 'representativos por ReactCount');
  assert.deepEqual(u.tags.filter(t => t.rep_rank !== null).map(t => t.rep_rank).sort(), [1, 2]);
});

test('M3 sintético: rating -1 / null / ausente => unrated, sin movimiento', () => {
  for (const r of [-1, null]) {
    const plan = buildSyncPlan(
      [lvl(1, 1, 'Hard Demon', '100'), lvl(2, 2, 'Hard Demon', '101')],
      new Map([['100', ok(rated(100, r))], ['101', ok(rated(101, 9))]]), CATALOG);
    assert.equal(plan.updates.find(u => u.id === 1)!.gddl_status, 'unrated', `rating ${r}`);
    assert.ok(plan.flagged.some(f => f.id === 1 && f.reason === 'unrated'));
    assert.ok(!plan.moves.some(m => m.id === 1), 'sin rating no se mueve');
  }
  const noRating = { id: 'x', levelId: 102, Meta: { id: 102, name: 'Sin rating', description: '', difficulty: 'hard', showcase: null } };
  const plan = buildSyncPlan([lvl(3, 1, 'Hard Demon', '102')], new Map([['102', ok(noRating)]]), CATALOG);
  assert.equal(plan.updates[0].gddl_status, 'unrated');
});

test('M4 sintético: defaultRating nunca se usa como alternativa', () => {
  const j = { id: 'x', levelId: 103, rating: null, defaultRating: 7, Meta: { id: 103, name: 'Sin rating real', description: '', difficulty: 'hard', showcase: null } };
  assert.equal(parseLevelV4(j, 103).rating, null);
  const plan = buildSyncPlan([lvl(4, 1, 'Hard Demon', '103')], new Map([['103', ok(j)]]), CATALOG);
  assert.equal(plan.updates[0].gddl_rating, null);
  assert.equal(plan.updates[0].gddl_status, 'unrated');
});

test('M5 sintético: gd_id inválido o nivel inexistente => marcado, sin actualización', () => {
  const plan = buildSyncPlan(
    [lvl(5, 1, 'Hard Demon', 'abc'), lvl(6, 2, 'Hard Demon', '999')],
    new Map<string, Fetched>([['abc', { status: 'invalid_id' }], ['999', { status: 'not_found' }]]), CATALOG);
  assert.equal(plan.updates.length, 0);
  assert.deepEqual(plan.flagged.find(f => f.id === 5)?.reason, 'gd_id_invalid');
  assert.ok(plan.flagged.some(f => f.id === 6 && f.reason === 'not_found'));
});

test('M6 sintético: Insane con aredl_pos > 0 recibe rating pero NO se reordena', () => {
  const plan = buildSyncPlan(
    [lvl(7, 1, 'Insane Demon', '200', 30), lvl(8, 2, 'Hard Demon', '201')],
    new Map([['200', ok(rated(200, 10))], ['201', ok(rated(201, 50))]]), CATALOG);
  assert.equal(plan.updates.find(u => u.id === 7)!.gddl_rating, 10, 'rating guardado');
  assert.ok(!plan.moves.some(m => m.id === 7), 'Insane en AREDL no se mueve');
});

test('M7 sintético: Insane sin aredl_pos participa en la autoposición', () => {
  const plan = buildSyncPlan(
    [lvl(9, 1, 'Hard Demon', '300'), lvl(10, 2, 'Insane Demon', '301')],
    new Map([['300', ok(rated(300, 5))], ['301', ok(rated(301, 90))]]), CATALOG);
  assert.ok(plan.moves.some(m => m.id === 10 && m.to < m.from), 'el Insane de mayor rating sube');
});

test('M8 sintético: Extreme Demon nunca se actualiza ni se mueve, aunque tenga rating', () => {
  const plan = buildSyncPlan(
    [lvl(11, 1, 'Extreme Demon', '400'), lvl(12, 2, 'Hard Demon', '401')],
    new Map([['400', ok(rated(400, 99))], ['401', ok(rated(401, 1))]]), CATALOG);
  assert.ok(!plan.updates.some(u => u.id === 11));
  assert.ok(!plan.moves.some(m => m.id === 11));
});

test('M9 sintético: empate de rating conserva las posiciones anteriores', () => {
  const plan = buildSyncPlan(
    [lvl(13, 1, 'Hard Demon', '500'), lvl(14, 2, 'Hard Demon', '501')],
    new Map([['500', ok(rated(500, 5))], ['501', ok(rated(501, 5))]]), CATALOG);
  assert.equal(plan.moves.length, 0, 'sin movimientos en empate');
});

test('M10 sintético: tags incoherentes o fuera del catálogo => no se actualiza el nivel', () => {
  const bad: Fetched = { status: 'ok', json: rated(600, 4), tags: { associations: [{ tagId: 999, reactCount: 3 }], issues: [] } };
  const plan = buildSyncPlan([lvl(15, 1, 'Hard Demon', '600')], new Map([['600', bad]]), CATALOG);
  assert.equal(plan.updates.length, 0);
  assert.ok(plan.flagged.some(f => f.id === 15 && f.reason === 'tag_not_in_catalog'));
});

test('M11 sintético: la descripción GDDL va a gddl_description; nunca a campos de ZCL', () => {
  const plan = buildSyncPlan([lvl(16, 1, 'Hard Demon', '700')], new Map([['700', ok(rated(700, 3, 'Nombre GDDL', { }))]]), CATALOG);
  const keys = Object.keys(plan.updates[0]);
  assert.ok(keys.includes('gddl_description'));
  assert.ok(!keys.some(k => k === 'description' || k === 'name' || k === 'creator' || k === 'video'), 'sin campos de ZCL');
});

test('M12 sintético: catálogo sin description/ordering (pendiente) => tags se guardan igual', () => {
  const plan = buildSyncPlan([lvl(17, 1, 'Hard Demon', '800')],
    new Map([['800', ok(rated(800, 3), { associations: [{ tagId: 1, reactCount: 4 }], issues: [] })]]), CATALOG);
  assert.equal(plan.updates[0].tags.length, 1);
  assert.ok(CATALOG.get(1)!.description === null && CATALOG.get(1)!.ordering === null, 'catálogo pendiente de descripción y orden');
});

test('M13 sintético: fallo de red de un nivel => marcado fetch_error; el resto se previsualiza', () => {
  const plan = buildSyncPlan([lvl(18, 1, 'Hard Demon', '900'), lvl(19, 2, 'Hard Demon', '901')],
    new Map<string, Fetched>([['900', { status: 'error', error: 'timeout' }], ['901', ok(rated(901, 2))]]), CATALOG);
  assert.ok(plan.flagged.some(f => f.id === 18 && f.reason === 'fetch_error'));
  assert.equal(plan.updates.length, 1);
});
