// lib.ts — lógica pura de la sincronización GDDL v4. ESM, compatible con Deno (Supabase Edge) y Node (pruebas).
// Sin E/S: no hace peticiones ni toca la base. Fuente única de la lógica (sustituye a docs/gddl/*.js).
// Verificado: GET /api/levels/{id} (levelId numérico, rating, Meta.*), GET /api/tags (id, name; description/ordering pendientes),
// GET /api/levels/{id}/tags (value[{tagId, ReactCount, HasVoted}], Count). /tags/eligible no se usa para filtrar.
// HasVoted no se guarda. Solo lectura: nunca se vota, asigna, modifica ni elimina nada en GDDL.
// PENDIENTE: band_mismatch (sin rangos verificados). No se calcula.

export const ELIGIBLE: readonly string[] = ['Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon'];
const META_DIFF: Record<string, string> = { easy: 'Easy Demon', medium: 'Medium Demon', hard: 'Hard Demon', insane: 'Insane Demon', extreme: 'Extreme Demon' };
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const isInt = (v: unknown): v is number => Number.isInteger(v);

// ---------- Tipos ----------
export interface ZclLevel {
  id: number; gd_id: string; difficulty: string | null; pos: number; aredlPos: number | null;
}
export interface CatalogTag { id: number; name: string; description: string | null; ordering: number | null; }
export interface TagAssoc { tagId: number; reactCount: number; }
export interface TagsResult { associations: TagAssoc[]; issues: string[]; }
export interface ParsedLevel {
  found: boolean; reason?: string; gdId: number;
  rating: number | null; tier: number | null; name: string | null; metaDifficulty: string | null;
  difficulty: string | null; showcase: string | null; description: string | null;
}
export type Fetched =
  | { status: 'ok'; json: unknown; tags: TagsResult }
  | { status: 'not_found' }
  | { status: 'invalid_id' }
  | { status: 'error'; error?: string };

// ---------- Redondeo y parser v4 ----------
// Como std::round: la mitad se aleja de cero.
export function roundHalfAway(x: number): number { return x < 0 ? -Math.round(-x) : Math.round(x); }
// Rating válido: número finito >= 0. -1, ausente, null o NaN => sin rating. No se usa defaultRating.
export function parseRating(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}
export function parseLevelV4(json: any, gdId: number): ParsedLevel {
  if (!json || typeof json !== 'object' || json.levelId !== gdId) return { found: false, reason: 'id_mismatch', gdId, rating: null, tier: null, name: null, metaDifficulty: null, difficulty: null, showcase: null, description: null };
  const meta = json.Meta || {};
  const rating = parseRating(json.rating);
  const md = typeof meta.difficulty === 'string' ? meta.difficulty : null;
  return {
    found: true, gdId, rating, tier: rating === null ? null : roundHalfAway(rating),
    name: typeof meta.name === 'string' ? meta.name : null,
    metaDifficulty: md,
    difficulty: md ? (META_DIFF[md.toLowerCase()] ?? null) : null,   // solo informativo; GDDL nunca cambia la dificultad
    showcase: typeof meta.showcase === 'string' ? meta.showcase : null,
    description: typeof meta.description === 'string' ? meta.description : null,
  };
}

// ---------- Tags ----------
export function parseCatalog(json: any): { tags: Map<number, CatalogTag>; issues: string[] } {
  const issues: string[] = [];
  if (!json || !Array.isArray(json.value)) return { tags: new Map(), issues: ['catalog_malformed'] };
  const tags = new Map<number, CatalogTag>();
  for (const t of json.value) {
    if (!t || !isInt(t.id) || typeof t.name !== 'string' || t.name === '' || tags.has(t.id)) { issues.push('catalog_entry_invalid'); continue; }
    tags.set(t.id, { id: t.id, name: t.name,
      description: typeof t.description === 'string' ? t.description : null,
      ordering: isInt(t.ordering) ? t.ordering : null });
  }
  if (isInt(json.Count) && json.Count !== tags.size) issues.push('catalog_count_mismatch');
  return { tags, issues };
}
export function parseLevelTags(json: any): TagsResult {
  const issues: string[] = [];
  if (!json || !Array.isArray(json.value)) return { associations: [], issues: ['tags_malformed'] };
  const associations: TagAssoc[] = [];
  const seen = new Set<number>();
  for (const a of json.value) {
    if (!a || !isInt(a.tagId) || !isInt(a.ReactCount) || a.ReactCount < 0) { issues.push('tag_entry_invalid'); continue; }
    if (seen.has(a.tagId)) { issues.push('tag_duplicate'); continue; }
    seen.add(a.tagId);
    associations.push({ tagId: a.tagId, reactCount: a.ReactCount });
  }
  if (isInt(json.Count) && json.Count !== json.value.length) issues.push('tags_count_mismatch');
  return { associations, issues };
}
// Dos representativos: mayor ReactCount; empate => ordering (null al final); luego tagId. Nunca inventa.
export function representativeTags(assoc: TagAssoc[], catalog: Map<number, CatalogTag>, n = 2) {
  const known = assoc.filter(a => catalog.has(a.tagId));
  known.sort((a, b) => {
    if (b.reactCount !== a.reactCount) return b.reactCount - a.reactCount;
    const oa = catalog.get(a.tagId)!.ordering ?? Infinity, ob = catalog.get(b.tagId)!.ordering ?? Infinity;
    if (oa !== ob) return oa < ob ? -1 : 1;
    return a.tagId - b.tagId;
  });
  return known.slice(0, n).map(a => ({ tagId: a.tagId, name: catalog.get(a.tagId)!.name, reactCount: a.reactCount }));
}
export function validateShowcase(v: unknown): { valid: boolean; url: string | null } {
  if (typeof v === 'string' && YT_ID.test(v)) return { valid: true, url: 'https://www.youtube.com/watch?v=' + v };
  return { valid: false, url: null };
}

// ---------- Autoposicionamiento ----------
export interface PosLevel { id: number; pos: number; difficulty: string | null; aredlPos: number | null; rating: number | null; found: boolean; }
// Permutación entre los puestos del pool; ordena por rating desc, empate por pos actual. Extreme y no elegibles quedan.
export function autoposition(levels: PosLevel[]): { id: number; from: number; to: number }[] {
  const pool = levels.filter(l => ELIGIBLE.includes(l.difficulty ?? '') && !((l.aredlPos ?? 0) > 0) && l.found && l.rating !== null && Number.isFinite(l.rating));
  const slots = pool.map(l => l.pos).sort((a, b) => a - b);
  const ordered = [...pool].sort((a, b) => ((b.rating as number) - (a.rating as number)) || (a.pos - b.pos));
  const newPos = new Map(ordered.map((l, i) => [l.id, slots[i]]));
  return levels.map(l => ({ id: l.id, from: l.pos, to: newPos.has(l.id) ? newPos.get(l.id)! : l.pos }));
}
// Orden que se pasa a set_level_order: ids del pool por rating desc (mismo criterio que autoposition).
export function orderIds(levels: PosLevel[]): number[] {
  return levels.filter(l => ELIGIBLE.includes(l.difficulty ?? '') && !((l.aredlPos ?? 0) > 0) && l.found && l.rating !== null)
    .sort((a, b) => ((b.rating as number) - (a.rating as number)) || (a.pos - b.pos)).map(l => l.id);
}
// Simula set_level_order(ids) de la base: los ids reciben, en el orden dado, los puestos que ya ocupaban.
export function simulateSetLevelOrder<T extends { id: number; pos: number }>(levels: T[], ids: number[]): T[] {
  const byId = new Map(levels.map(l => [l.id, { ...l }]));
  const slots = ids.map(id => byId.get(id)!.pos).sort((a, b) => a - b);
  ids.forEach((id, i) => { byId.get(id)!.pos = slots[i]; });
  return [...byId.values()];
}

// ---------- score_pos y puntos ----------
// score_pos = rango entre Extreme e Insane ordenados por (pos, id), según _levels_score_recalc (verificado en staging).
export function scoreRanks(levels: { id: number; pos: number; difficulty: string | null }[]): Map<number, number> {
  const e = levels.filter(l => l.difficulty === 'Extreme Demon' || l.difficulty === 'Insane Demon').sort((a, b) => (a.pos - b.pos) || (a.id - b.id));
  return new Map(e.map((l, i) => [l.id, i + 1]));
}
// _level_points(n) de la base: 25 + 125·((150−n)/149)^1.5, redondeo a 2 decimales; 0 fuera de 1..150.
export function levelPoints(n: number | null): number {
  if (n === null || !Number.isInteger(n) || n < 1 || n > 150) return 0;
  return Math.round((25 + 125 * Math.pow((150 - n) / 149, 1.5)) * 100) / 100;
}

// ---------- Plan ----------
export interface PlanUpdate {
  id: number; gd_id: string; gddl_status: 'ok' | 'unrated'; gddl_rating: number | null; gddl_tier: number | null;
  gddl_name: string | null; gddl_showcase: string | null; gddl_description: string | null;
  tags: { tag_id: number; react_count: number; rep_rank: number | null }[];
  reps: { tagId: number; name: string; reactCount: number }[];
}
export interface Flag { id: number; gd_id: string; reason: string; detail?: unknown; }
export interface Plan {
  updates: PlanUpdate[]; flagged: Flag[]; moves: { id: number; from: number; to: number }[];
  order_ids: number[]; expected_pos: Record<string, number>; pending: string[];
}
export function buildSyncPlan(levels: ZclLevel[], fetched: Map<string, Fetched>, catalog: Map<number, CatalogTag>): Plan {
  const flagged: Flag[] = [];
  const updates: PlanUpdate[] = [];
  for (const l of levels) {
    if (!ELIGIBLE.includes(l.difficulty ?? '')) continue;          // Extreme y otros: fuera
    const f = fetched.get(l.gd_id);
    const flag = (reason: string, detail?: unknown) => flagged.push({ id: l.id, gd_id: l.gd_id, reason, detail });
    if (!f) { flag('no_fetch'); continue; }
    if (f.status === 'invalid_id') { flag('gd_id_invalid'); continue; }
    if (f.status === 'not_found') { flag('not_found'); continue; }
    if (f.status !== 'ok') { flag('fetch_error', f.error ?? null); continue; }
    const lv = parseLevelV4(f.json, Number(l.gd_id));
    if (!lv.found) { flag('incomplete', lv.reason); continue; }
    if (f.tags.issues.length) { flag('tags_incomplete', f.tags.issues); continue; }
    const unknown = f.tags.associations.filter(a => !catalog.has(a.tagId)).map(a => a.tagId);
    if (unknown.length) { flag('tag_not_in_catalog', unknown); continue; }
    const show = validateShowcase(lv.showcase);
    if (lv.showcase !== null && !show.valid) flag('showcase_invalid');
    if (lv.rating === null) flag('unrated');
    const reps = representativeTags(f.tags.associations, catalog, 2);
    const rank = new Map(reps.map((t, i) => [t.tagId, i + 1]));
    updates.push({
      id: l.id, gd_id: l.gd_id, gddl_status: lv.rating === null ? 'unrated' : 'ok',
      gddl_rating: lv.rating, gddl_tier: lv.tier, gddl_name: lv.name,
      gddl_showcase: show.valid ? lv.showcase : null, gddl_description: lv.description,
      tags: f.tags.associations.map(a => ({ tag_id: a.tagId, react_count: a.reactCount, rep_rank: rank.get(a.tagId) ?? null })),
      reps,
    });
  }
  const view: PosLevel[] = levels.map(l => {
    const u = updates.find(x => x.id === l.id);
    const ok = !!u && u.gddl_rating !== null;
    return { id: l.id, pos: l.pos, difficulty: l.difficulty, aredlPos: l.aredlPos, rating: ok ? u!.gddl_rating : null, found: ok };
  });
  const moves = autoposition(view).filter(m => m.from !== m.to);
  const order_ids = orderIds(view);
  const expected_pos: Record<string, number> = Object.fromEntries(order_ids.map(id => [String(id), levels.find(l => l.id === id)!.pos]));
  return { updates, flagged, moves, order_ids, expected_pos, pending: ['band_mismatch: sin rangos verificados; no se calcula'] };
}

// ---------- Lunas y impacto por jugador ----------
// Lunas congeladas: cada nivel Easy/Medium/Hard tiene moon_value fijo (asignado al ingresar con la curva vigente).
// Mover niveles o sincronizar GDDL no lo cambia. Extreme e Insane: 0. Sin valor (null): 0.
export function moonValues(levels: { id: number; difficulty: string | null; moon_value: number | null }[]): Map<number, number> {
  return new Map(levels.filter(l => ['Easy Demon', 'Medium Demon', 'Hard Demon'].includes(l.difficulty ?? ''))
    .map(l => [l.id, l.moon_value ?? 0]));
}
// Curva por posición: solo para asignar el valor al ingresar (espejo de _level_moon_curve en la BD). No se usa para recompensas.
export function moonCurveByPosition(levels: { id: number; pos: number; difficulty: string | null }[]): Map<number, number> {
  const e = levels.filter(l => ['Easy Demon', 'Medium Demon', 'Hard Demon'].includes(l.difficulty ?? ''))
    .sort((a, b) => (a.pos - b.pos) || (a.id - b.id));
  const n = e.length;
  return new Map(e.map((l, i) => [l.id, n <= 1 ? 65 : Math.round(1 + 64 * Math.pow((n - 1 - i) / (n - 1), 1.5))]));
}
export interface PlayerImpactRow {
  player_lc: string; name: string;
  points: { current: number; estimated: number; diff: number };
  moons: { current: number; estimated: number; diff: number };
}
// Impacto por jugador: solo récords al 100 %, igual que _player_standing. No modifica nada: calcula antes/después.
export function playerImpact(
  completions: { player_lc: string; name: string; level_id: number }[],
  before: { id: number; pos: number; difficulty: string | null; moon_value: number | null }[],
  after: { id: number; pos: number; difficulty: string | null; moon_value: number | null }[],
): { players: PlayerImpactRow[]; affected: number; totals: { points_diff: number; moons_diff: number } } {
  const sb = scoreRanks(before), sa = scoreRanks(after);
  const mb = moonValues(before), ma = moonValues(after);
  const acc = new Map<string, PlayerImpactRow>();
  for (const c of completions) {
    if (!acc.has(c.player_lc)) acc.set(c.player_lc, { player_lc: c.player_lc, name: c.name,
      points: { current: 0, estimated: 0, diff: 0 }, moons: { current: 0, estimated: 0, diff: 0 } });
    const row = acc.get(c.player_lc)!;
    row.points.current += levelPoints(sb.get(c.level_id) ?? null);
    row.points.estimated += levelPoints(sa.get(c.level_id) ?? null);
    row.moons.current += mb.get(c.level_id) ?? 0;
    row.moons.estimated += ma.get(c.level_id) ?? 0;
  }
  const players: PlayerImpactRow[] = [];
  for (const row of acc.values()) {
    const pc = Math.round(row.points.current * 100) / 100, pe = Math.round(row.points.estimated * 100) / 100;
    const r: PlayerImpactRow = { player_lc: row.player_lc, name: row.name,
      points: { current: pc, estimated: pe, diff: Math.round((pe - pc) * 100) / 100 },
      moons: { current: row.moons.current, estimated: row.moons.estimated, diff: row.moons.estimated - row.moons.current } };
    if (r.points.diff !== 0 || r.moons.diff !== 0) players.push(r);
  }
  players.sort((a, b) => Math.abs(b.points.diff) - Math.abs(a.points.diff) || a.name.localeCompare(b.name));
  const totals = { points_diff: Math.round(players.reduce((s, p) => s + p.points.diff, 0) * 100) / 100, moons_diff: players.reduce((s, p) => s + p.moons.diff, 0) };
  return { players, affected: players.length, totals };
}
