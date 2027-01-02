// sync.ts — orquestación de la vista previa GDDL. Sin dependencias de Deno: todo entra por "deps" (testeable).
// Solo GET hacia GDDL. Un fallo de red o un 429 agotado aborta TODA la vista previa (nunca datos a medias).
import {
  ELIGIBLE, buildSyncPlan, parseCatalog, parseLevelTags, scoreRanks, levelPoints, playerImpact,
  type ZclLevel, type Fetched, type CatalogTag, type Plan, type TagsResult,
} from './lib.ts';

export class SyncError extends Error {
  code: string; detail?: string;
  constructor(code: string, detail?: string) { super(code); this.code = code; this.detail = detail; }
}
export interface GddlResponse { status: number; json: unknown; }
export interface ZclRow extends ZclLevel {
  name: string; score_pos: number | null; gddl_rating: number | null; gddl_tier: number | null;
  gddl_name: string | null; gddl_showcase: string | null;
  moon_value: number | null;
}
export interface SyncDeps {
  gddlGet(path: string): Promise<GddlResponse>;   // GET únicamente
  loadLevels(): Promise<ZclRow[]>;
  loadCompletions(): Promise<{ player_lc: string; name: string; level_id: number }[]>;   // solo lectura
  saveRun(payload: unknown, summary: unknown): Promise<number>;
  now(): number;
}
export interface SyncOptions { timeBudgetMs: number; }

// Cliente GDDL: GET con Bearer, espaciado entre peticiones y reintento ante 429 (Retry-After, máx. 3).
export function makeGddlGet(fetchFn: typeof fetch, key: string, sleep: (ms: number) => Promise<void>, gapMs = 700) {
  return async (path: string): Promise<GddlResponse> => {
    for (let attempt = 0; ; attempt++) {
      await sleep(gapMs);
      let r: Response;
      try {
        r = await fetchFn('https://gdladder.com/api' + path, { method: 'GET', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
      } catch { throw new SyncError('fetch_error', 'red'); }
      if (r.status === 429 && attempt < 3) {
        await sleep(Math.min(Number(r.headers.get('Retry-After') || '5') * 1000, 60_000));
        continue;
      }
      if (r.status === 404) return { status: 404, json: null };
      if (!r.ok) throw new SyncError('fetch_error', String(r.status));
      try { return { status: r.status, json: await r.json() }; } catch { throw new SyncError('fetch_error', 'json'); }
    }
  };
}

export interface LevelPreview {
  id: number; gd_id: string; name: string; difficulty: string | null;
  rating: { old: number | null; new: number | null }; tier: { old: number | null; new: number | null };
  gddl_name: { old: string | null; new: string | null }; showcase: { old: string | null; new: string | null; valid: boolean };
  tags: { name: string; react_count: number; rep_rank: number | null }[];
  representatives: string[];
  position: { from: number; to: number } | null;
  score_pos: { old: number | null; new: number | null };
  points: { old: number; new: number; delta: number };
}

export async function runPreview(deps: SyncDeps, opts: SyncOptions) {
  const t0 = deps.now();
  let cat: GddlResponse;
  try { cat = await deps.gddlGet('/tags'); } catch { throw new SyncError('catalog_unavailable'); }
  if (cat.status !== 200) throw new SyncError('catalog_unavailable');
  const catalog = parseCatalog(cat.json);
  if (catalog.issues.length) throw new SyncError('catalog_incoherent', catalog.issues.join(','));

  const rows = await deps.loadLevels();
  const fetched = new Map<string, Fetched>();
  for (const l of rows) {
    if (!ELIGIBLE.includes(l.difficulty ?? '') || fetched.has(l.gd_id)) continue;
    if (deps.now() - t0 > opts.timeBudgetMs) throw new SyncError('time_budget');
    if (!/^\d+$/.test(l.gd_id)) { fetched.set(l.gd_id, { status: 'invalid_id' }); continue; }
    const lv = await deps.gddlGet(`/levels/${l.gd_id}`);     // errores de red/HTTP lanzan y abortan todo
    if (lv.status === 404) { fetched.set(l.gd_id, { status: 'not_found' }); continue; }
    const tg = await deps.gddlGet(`/levels/${l.gd_id}/tags`);
    if (tg.status === 404) { fetched.set(l.gd_id, { status: 'not_found' }); continue; }
    fetched.set(l.gd_id, { status: 'ok', json: lv.json, tags: parseLevelTags(tg.json) as TagsResult });
  }

  const plan: Plan = buildSyncPlan(rows, fetched, catalog.tags);
  const detail = describe(rows, plan, catalog.tags);
  const completions = await deps.loadCompletions();
  const newPos = new Map(rows.map(r => [r.id, r.pos] as const));
  for (const m of plan.moves) newPos.set(m.id, m.to);
  const impact = playerImpact(completions,
    rows.map(r => ({ id: r.id, pos: r.pos, difficulty: r.difficulty, moon_value: r.moon_value })),
    rows.map(r => ({ id: r.id, pos: newPos.get(r.id)!, difficulty: r.difficulty, moon_value: r.moon_value })));
  const payload = { expected_pos: plan.expected_pos, order_ids: plan.order_ids, catalog: [...catalog.tags.values()], updates: plan.updates.map(({ reps, ...u }) => u) };
  const summary = {
    checked: fetched.size, updated: plan.updates.length, moves: plan.moves.length,
    points_changed: detail.levels.filter(x => x.points.delta !== 0).length,
    levels: detail.levels, other_score_effects: detail.others, flagged: detail.flagged, pending: plan.pending,
    impact: { affected_players: impact.affected, points_diff_total: impact.totals.points_diff, moons_diff_total: impact.totals.moons_diff, players: impact.players.slice(0, 200) },
    decisions: ['Las lunas de Easy/Medium/Hard dependen de su posición: el reordenamiento cambia sus lunas. Requiere decisión de Subzax.'],
  };
  const run_id = await deps.saveRun(payload, summary);
  return { run_id, summary };
}

// Detalle para la vista previa: antes/después de rating, tier, nombre, showcase, tags, posición, score_pos y puntos.
function describe(rows: ZclRow[], plan: Plan, catalog: Map<number, CatalogTag>) {
  const before = scoreRanks(rows);
  const newPos = new Map(rows.map(r => [r.id, r.pos] as const));
  for (const m of plan.moves) newPos.set(m.id, m.to);
  const after = scoreRanks(rows.map(r => ({ ...r, pos: newPos.get(r.id)! })));
  const byId = new Map(rows.map(r => [r.id, r]));
  const upd = new Map(plan.updates.map(u => [u.id, u]));

  const levels: LevelPreview[] = plan.updates.map(u => {
    const r = byId.get(u.id)!;
    const sOld = before.get(u.id) ?? null, sNew = after.get(u.id) ?? null;
    const pOld = levelPoints(sOld), pNew = levelPoints(sNew);
    const mv = plan.moves.find(m => m.id === u.id);
    return {
      id: u.id, gd_id: u.gd_id, name: r.name, difficulty: r.difficulty,
      rating: { old: r.gddl_rating, new: u.gddl_rating }, tier: { old: r.gddl_tier, new: u.gddl_tier },
      gddl_name: { old: r.gddl_name, new: u.gddl_name },
      showcase: { old: r.gddl_showcase, new: u.gddl_showcase, valid: u.gddl_showcase !== null },
      tags: u.tags.map(t => ({ name: catalog.get(t.tag_id)?.name ?? '?', react_count: t.react_count, rep_rank: t.rep_rank })),
      representatives: u.reps.map(t => t.name),
      position: mv ? { from: mv.from, to: mv.to } : null,
      score_pos: { old: sOld, new: sNew },
      points: { old: pOld, new: pNew, delta: Math.round((pNew - pOld) * 100) / 100 },
    };
  });

  // Niveles que NO se actualizan pero cuyo score_pos cambia (p. ej., un Extreme cuyo rango sube/baja por un Insane que se mueve).
  const others = rows.filter(r => !upd.has(r.id) && (before.get(r.id) ?? null) !== (after.get(r.id) ?? null) && after.has(r.id))
    .map(r => {
      const pOld = levelPoints(before.get(r.id) ?? null), pNew = levelPoints(after.get(r.id) ?? null);
      return { id: r.id, name: r.name, difficulty: r.difficulty, score_pos: { old: before.get(r.id)!, new: after.get(r.id)! },
               points: { old: pOld, new: pNew, delta: Math.round((pNew - pOld) * 100) / 100 } };
    });

  const flagged = plan.flagged.map(f => ({ ...f, name: byId.get(f.id)?.name ?? null }));
  return { levels, others, flagged };
}
