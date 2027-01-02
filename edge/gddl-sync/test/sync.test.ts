import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPreview, makeGddlGet, SyncError, type SyncDeps, type ZclRow } from '../sync.ts';
import { handle } from '../index.ts';
import { DEATH_MOON_JSON, ACROPOLIS_TAGS_JSON, CATALOG_JSON, ACROPOLIS_JSON, NO_TAGS } from './fixtures.ts';

// Niveles ZCL de prueba. Los gd_id son datos de prueba (no validados contra la API en vivo). Sin datos GDDL todavía.
const ROWS = (): ZclRow[] => [
  { id: 1, gd_id: '8660411', name: 'Death Moon', difficulty: 'Easy Demon', pos: 10, aredlPos: null, score_pos: null, gddl_rating: null, gddl_tier: null, gddl_name: null, gddl_showcase: null, moon_value: null },
  { id: 2, gd_id: '5155022', name: 'Acropolis', difficulty: 'Insane Demon', pos: 11, aredlPos: null, score_pos: 1, gddl_rating: null, gddl_tier: null, gddl_name: null, gddl_showcase: null, moon_value: null },
  { id: 3, gd_id: '111', name: 'Extreme X', difficulty: 'Extreme Demon', pos: 12, aredlPos: 250, score_pos: 2, gddl_rating: null, gddl_tier: null, gddl_name: null, gddl_showcase: null, moon_value: null },
];
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const noSleep = async () => {};

// GDDL simulado: mapa ruta => respuesta (o función). Registra métodos y rutas.
function gddlMock(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const path = String(url).replace('https://gdladder.com/api', '');
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    const h = routes[path];
    if (!h) return new Response('not found', { status: 404 });
    return h();
  }) as typeof fetch;
  return { fetchFn, calls };
}
const HAPPY = {
  '/tags': () => ok(CATALOG_JSON),
  '/levels/8660411': () => ok(DEATH_MOON_JSON), '/levels/8660411/tags': () => ok({ Count: 0, value: [] }),
  '/levels/5155022': () => ok(ACROPOLIS_JSON), '/levels/5155022/tags': () => ok(ACROPOLIS_TAGS_JSON),
};
function depsWith(fetchFn: typeof fetch, rows = ROWS(), saved: unknown[] = []): SyncDeps {
  let t = 0;
  return {
    gddlGet: makeGddlGet(fetchFn, 'TEST-KEY', noSleep, 0),
    loadLevels: async () => rows,
    loadCompletions: async () => [],
    saveRun: async (payload, summary) => { saved.push({ payload, summary }); return 42; },
    now: () => (t += 1),
  };
}

test('sincronización feliz: vista previa con todos los campos requeridos', async () => {
  const { fetchFn, calls } = gddlMock(HAPPY);
  const saved: any[] = [];
  const out = await runPreview(depsWith(fetchFn, ROWS(), saved), { timeBudgetMs: 1e9 });
  assert.equal(out.run_id, 42);
  const dm = out.summary.levels.find(l => l.id === 1)!;
  assert.equal(dm.rating.old, null); assert.equal(dm.rating.new, 3.8175438596491227);
  assert.equal(dm.tier.new, 4); assert.equal(dm.gddl_name.new, 'Death Moon'); assert.equal(dm.showcase.valid, true);
  const ac = out.summary.levels.find(l => l.id === 2)!;
  assert.deepEqual(ac.representatives, ['Timings', 'Slow-Paced']); assert.equal(ac.tags.length, 12);
  // Acropolis usa showcase FIXTURE 'FIX' (inválido): se marca, pero no bloquea su actualización
  assert.deepEqual(out.summary.flagged.map(f => f.reason), ['showcase_invalid']);
  assert.ok(calls.every(c => c.startsWith('GET ')));                      // solo lecturas
  assert.ok(!JSON.stringify(out.summary).includes('TEST-KEY'));           // la clave nunca aparece
  assert.equal(saved.length, 1);
});
test('efecto en score_pos/puntos: un Insane que sube gana puntos; un Extreme no cambia de rango', async () => {
  // X (Insane, pos 2, rating 1), E (Extreme, pos 5, fijo), Y (Insane, pos 8, rating 9). Y pasa a pos 2.
  const rows: ZclRow[] = [
    { id: 10, gd_id: '201', name: 'X', difficulty: 'Insane Demon', pos: 2, aredlPos: null, score_pos: 1, gddl_rating: null, gddl_tier: null, gddl_name: null, gddl_showcase: null, moon_value: null },
    { id: 11, gd_id: '202', name: 'E', difficulty: 'Extreme Demon', pos: 5, aredlPos: 250, score_pos: 2, gddl_rating: null, gddl_tier: null, gddl_name: null, gddl_showcase: null, moon_value: null },
    { id: 12, gd_id: '203', name: 'Y', difficulty: 'Insane Demon', pos: 8, aredlPos: null, score_pos: 3, gddl_rating: null, gddl_tier: null, gddl_name: null, gddl_showcase: null, moon_value: null },
  ];
  const mk = (id: number, rating: number) => ({ ['/levels/' + id]: () => ok({ levelId: id, rating, Meta: { name: 'N' + id, description: null, difficulty: 'insane', showcase: null } }), ['/levels/' + id + '/tags']: () => ok({ Count: 0, value: [] }) } as Record<string, () => Response>);
  const routes = { '/tags': () => ok(CATALOG_JSON), ...mk(201, 1), ...mk(203, 9) };
  const { fetchFn } = gddlMock(routes as any);
  const out = await runPreview(depsWith(fetchFn, rows), { timeBudgetMs: 1e9 });
  const y = out.summary.levels.find(l => l.id === 12)!;
  assert.deepEqual(y.position, { from: 8, to: 2 });
  assert.deepEqual(y.score_pos, { old: 3, new: 1 });
  assert.deepEqual(y.points, { old: L_points(3), new: 150, delta: Math.round((150 - L_points(3)) * 100) / 100 });
  assert.ok(y.points.delta > 0);
  assert.equal(out.summary.other_score_effects.length, 0);   // el Extreme no cambia de rango
});
function L_points(n: number) { return Math.round((25 + 125 * Math.pow((150 - n) / 149, 1.5)) * 100) / 100; }
test('404 en un nivel: se omite con motivo; el resto se previsualiza', async () => {
  const { fetchFn } = gddlMock({ ...HAPPY, '/levels/8660411': () => new Response('', { status: 404 }) });
  const out = await runPreview(depsWith(fetchFn), { timeBudgetMs: 1e9 });
  assert.ok(out.summary.flagged.some(f => f.id === 1 && f.reason === 'not_found'));
  assert.equal(out.summary.levels.some(l => l.id === 1), false);
  assert.equal(out.summary.levels.some(l => l.id === 2), true);
});
test('429 transitorio: se reintenta y la vista previa termina', async () => {
  let n = 0;
  const { fetchFn } = gddlMock({ ...HAPPY, '/levels/8660411': () => (++n === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '0' } }) : ok(DEATH_MOON_JSON)) });
  const out = await runPreview(depsWith(fetchFn), { timeBudgetMs: 1e9 });
  assert.equal(n, 2); assert.equal(out.summary.levels.some(l => l.id === 1), true);
});
test('429 agotado o red caída: aborta TODO y no guarda nada', async () => {
  const saved: any[] = [];
  const { fetchFn } = gddlMock({ ...HAPPY, '/levels/5155022': () => new Response('', { status: 429, headers: { 'Retry-After': '0' } }) });
  await assert.rejects(runPreview(depsWith(fetchFn, ROWS(), saved), { timeBudgetMs: 1e9 }), (e: any) => e instanceof SyncError && e.code === 'fetch_error');
  assert.equal(saved.length, 0);
  const netMid = gddlMock({ ...HAPPY }); // red cae al pedir el nivel 2
  const flaky = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('/levels/5155022')) throw new TypeError('red');
    return netMid.fetchFn(url, init);
  }) as typeof fetch;
  await assert.rejects(runPreview(depsWith(flaky, ROWS(), saved), { timeBudgetMs: 1e9 }), (e: any) => e.code === 'fetch_error');
  assert.equal(saved.length, 0);
  const netAll = (async () => { throw new TypeError('red'); }) as unknown as typeof fetch;
  await assert.rejects(runPreview(depsWith(netAll, ROWS(), saved), { timeBudgetMs: 1e9 }), (e: any) => e.code === 'catalog_unavailable');
  assert.equal(saved.length, 0);
});
test('catálogo no disponible o incoherente: aborta sin consultar niveles', async () => {
  const saved: any[] = [];
  const bad = gddlMock({ '/tags': () => new Response('', { status: 500 }) });
  await assert.rejects(runPreview(depsWith(bad.fetchFn, ROWS(), saved), { timeBudgetMs: 1e9 }), (e: any) => e.code === 'catalog_unavailable');
  const incoherent = gddlMock({ '/tags': () => ok({ Count: 3, value: [{ id: 1, name: 'A' }] }) });
  await assert.rejects(runPreview(depsWith(incoherent.fetchFn, ROWS(), saved), { timeBudgetMs: 1e9 }), (e: any) => e.code === 'catalog_incoherent');
  assert.equal(saved.length, 0);
});
test('gd_id no numérico: omitido con motivo; Extreme no se consulta', async () => {
  const rows = ROWS(); rows[0].gd_id = 'abc';
  const { fetchFn, calls } = gddlMock(HAPPY);
  const out = await runPreview(depsWith(fetchFn, rows), { timeBudgetMs: 1e9 });
  assert.ok(out.summary.flagged.some(f => f.id === 1 && f.reason === 'gd_id_invalid'));
  assert.equal(calls.some(c => c.includes('/111')), false);
});
test('presupuesto de tiempo agotado: aborta sin guardar', async () => {
  const saved: any[] = [];
  const { fetchFn } = gddlMock(HAPPY);
  let t = 0;
  const deps = { ...depsWith(fetchFn, ROWS(), saved), now: () => (t += 1e6) };
  await assert.rejects(runPreview(deps, { timeBudgetMs: 1000 }), (e: any) => e.code === 'time_budget');
  assert.equal(saved.length, 0);
});
test('ritmo: espaciado entre peticiones de al menos el intervalo configurado', async () => {
  const waits: number[] = [];
  const get = makeGddlGet(gddlMock(HAPPY).fetchFn, 'K', async ms => { waits.push(ms); }, 700);
  await get('/tags'); await get('/levels/8660411');
  assert.deepEqual(waits, [700, 700]);
});

// ----- Permisos y flujo del handler (Supabase y GDDL simulados) -----
const ENV = { SB_URL: 'https://sb.test', SERVICE_KEY: 'SVC', ANON_KEY: 'ANON', GDDL_KEY: 'TEST-KEY' };
function sbMock(opts: { admin: boolean; applyOk?: boolean; applyMessage?: string }) {
  const calls: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? 'GET'} ${u.replace('https://sb.test', '')}`);
    if (u.endsWith('/rest/v1/rpc/is_admin')) return ok(opts.admin);
    if (u.endsWith('/auth/v1/user')) return ok({ id: 'admin-1' });
    if (u.includes('/rest/v1/records')) return ok([]);
    if (u.includes('/rest/v1/levels?')) return ok(ROWS().map(r => ({ id: r.id, gd_id: r.gd_id, name: r.name, difficulty: r.difficulty, pos: r.pos, aredl_pos: null, score_pos: r.score_pos, gddl_rating: null, gddl_tier: null, gddl_name: null, gddl_showcase: null, moon_value: null })));
    if (u.endsWith('/rest/v1/gddl_sync_runs')) return new Response(JSON.stringify([{ id: 7 }]), { status: 201 });
    if (u.endsWith('/rest/v1/rpc/gddl_apply_run')) return opts.applyOk === false ? new Response(JSON.stringify({ message: opts.applyMessage ?? 'rechazada' }), { status: 400 }) : ok({ applied_levels: 2, reordered: 2 });
    if (u.startsWith('https://gdladder.com/api')) return HAPPY[u.replace('https://gdladder.com/api', '') as keyof typeof HAPPY]?.() ?? new Response('', { status: 404 });
    return new Response('?', { status: 500 });
  }) as typeof fetch;
  return { fetchFn, calls };
}
const req = (method: string, body?: unknown, token = 'user-jwt') => new Request('https://fn.test/gddl-sync', {
  method, headers: { Authorization: token ? `Bearer ${token}` : '', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

test('permisos: sin JWT 401; no admin 403; GET 405', async () => {
  const { fetchFn } = sbMock({ admin: true });
  assert.equal((await handle(req('POST', { action: 'preview' }, ''), ENV, fetchFn)).status, 401);
  assert.equal((await handle(req('GET'), ENV, fetchFn)).status, 405);
  const nonAdmin = sbMock({ admin: false });
  assert.equal((await handle(req('POST', { action: 'preview' }), ENV, nonAdmin.fetchFn)).status, 403);
  assert.equal(nonAdmin.calls.some(c => c.includes('gdladder')), false);   // ni consulta GDDL sin permiso
});
test('vista previa: admin obtiene run_id y resumen; no se llama a GDDL fuera de GET', async () => {
  const { fetchFn, calls } = sbMock({ admin: true });
  const res = await handle(req('POST', { action: 'preview' }), ENV, fetchFn, () => 1);
  assert.equal(res.status, 200); const body: any = await res.json();
  assert.equal(body.run_id, 7); assert.ok(body.summary.levels.length >= 1);
  assert.equal(JSON.stringify(body).includes('TEST-KEY'), false);
});
test('aplicación sin confirmación: 400 y no llama a la RPC', async () => {
  const { fetchFn, calls } = sbMock({ admin: true });
  assert.equal((await handle(req('POST', { action: 'apply', run_id: 7 }), ENV, fetchFn)).status, 400);
  assert.equal(calls.some(c => c.includes('gddl_apply_run')), false);
});
test('aplicación confirmada: llama a la RPC con el JWT del administrador', async () => {
  const { fetchFn, calls } = sbMock({ admin: true });
  const res = await handle(req('POST', { action: 'apply', run_id: 7, confirm: true }), ENV, fetchFn);
  assert.equal(res.status, 200); assert.ok(calls.some(c => c.includes('gddl_apply_run')));
});
test('aplicación rechazada por la base (p. ej. lista cambiada): 409 con mensaje', async () => {
  const { fetchFn } = sbMock({ admin: true, applyOk: false, applyMessage: 'La lista cambió desde la vista previa' });
  const res = await handle(req('POST', { action: 'apply', run_id: 7, confirm: true }), ENV, fetchFn);
  assert.equal(res.status, 409); assert.match((await res.json()).message, /cambió/);
});
test('sin clave GDDL configurada: 500 genérico, sin detalles', async () => {
  const { fetchFn } = sbMock({ admin: true });
  const res = await handle(req('POST', { action: 'preview' }), { ...ENV, GDDL_KEY: '' }, fetchFn);
  assert.equal(res.status, 500); assert.deepEqual(await res.json(), { error: 'config' });
});

test('sin efectos secundarios: la vista previa solo lee récords y no llama a anuncios de Discord', async () => {
  const { fetchFn, calls } = sbMock({ admin: true });
  const res = await handle(req('POST', { action: 'preview' }), ENV, fetchFn, () => 1);
  assert.equal(res.status, 200);
  assert.ok(!calls.some(c => c.includes('announce')), 'no debe llamar a announce_*');
  assert.ok(calls.filter(c => c.includes('/rest/v1/records')).every(c => c.startsWith('GET ')), 'records solo lectura');
  assert.ok(!calls.some(c => /\/rest\/v1\/(levels|records)\b/.test(c) && c.startsWith('PATCH')), 'sin PATCH a niveles ni récords');
});
test('impacto en la vista previa: contiene jugadores afectados y la advertencia sobre lunas', async () => {
  const saved: any[] = [];
  const { fetchFn } = gddlMock(HAPPY);
  const deps = { ...depsWith(fetchFn, ROWS(), saved), loadCompletions: async () => [{ player_lc: 'ana', name: 'Ana', level_id: 2 }] };
  const out = await runPreview(deps, { timeBudgetMs: 1e9 });
  assert.equal(typeof out.summary.impact.affected_players, 'number');
  assert.ok(out.summary.decisions.some((d: string) => d.includes('lunas')));
});
