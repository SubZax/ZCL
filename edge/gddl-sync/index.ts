// gddl-sync — Edge Function (BORRADOR: compilada con tsc y probada en Node; NO desplegada).
// POST { "action":"preview" }                       → consulta GDDL (solo GET) y guarda una vista previa.
// POST { "action":"apply", "run_id": n, "confirm": true } → aplica esa vista previa mediante la RPC gddl_apply_run.
// Seguridad: JWT del usuario + is_admin; GDDL_KEY solo como secreto; mensajes de error sin detalles internos.
import { makeGddlGet, runPreview, SyncError, type SyncDeps, type ZclRow } from './sync.ts';

export interface Env { SB_URL: string; SERVICE_KEY: string; ANON_KEY: string; GDDL_KEY: string; }
const TIME_BUDGET_MS = 120_000;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sleep = (ms: number): Promise<void> => new Promise<void>(r => setTimeout(r, ms));

export async function handle(req: Request, env: Env, fetchFn: typeof fetch = fetch, now: () => number = Date.now): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'unauthorized' }, 401);

  const adm = await fetchFn(`${env.SB_URL}/rest/v1/rpc/is_admin`, { method: 'POST',
    headers: { apikey: env.ANON_KEY, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: '{}' });
  if (!adm.ok || (await adm.json()) !== true) return json({ error: 'forbidden' }, 403);

  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: 'bad_request' }, 400); }

  try {
    if (body.action === 'preview') {
      if (!env.GDDL_KEY) throw new SyncError('config');
      const me = await (await fetchFn(`${env.SB_URL}/auth/v1/user`, { headers: { apikey: env.ANON_KEY, Authorization: `Bearer ${jwt}` } })).json();
      const sbHeaders = { apikey: env.SERVICE_KEY, Authorization: `Bearer ${env.SERVICE_KEY}` };
      const deps: SyncDeps = {
        gddlGet: makeGddlGet(fetchFn, env.GDDL_KEY, sleep),
        now,
        loadLevels: async () => {
          const r = await fetchFn(`${env.SB_URL}/rest/v1/levels?select=id,gd_id,name,difficulty,pos,aredl_pos,score_pos,moon_value,gddl_rating,gddl_tier,gddl_name,gddl_showcase&order=pos.asc`, { headers: sbHeaders });
          if (!r.ok) throw new SyncError('db_unavailable');
          return (await r.json()).map((x: any): ZclRow => ({ id: x.id, gd_id: String(x.gd_id ?? ''), name: x.name, difficulty: x.difficulty,
            pos: x.pos, aredlPos: x.aredl_pos ?? null, score_pos: x.score_pos ?? null, moon_value: x.moon_value ?? null, gddl_rating: x.gddl_rating ?? null,
            gddl_tier: x.gddl_tier ?? null, gddl_name: x.gddl_name ?? null, gddl_showcase: x.gddl_showcase ?? null }));
        },
        loadCompletions: async () => {
          // Récords al 100 % (solo lectura), paginados de 1000 en 1000.
          const out: { player_lc: string; name: string; level_id: number }[] = [];
          for (let from = 0; ; from += 1000) {
            const r = await fetchFn(`${env.SB_URL}/rest/v1/records?select=player_lc,player,level_id&percent=eq.100&order=id.asc`,
              { headers: { ...sbHeaders, Range: `${from}-${from + 999}`, 'Range-Unit': 'items' } });
            if (!r.ok) throw new SyncError('db_unavailable');
            const page: any[] = await r.json();
            for (const x of page) out.push({ player_lc: x.player_lc ?? String(x.player).toLowerCase(), name: x.player, level_id: x.level_id });
            if (page.length < 1000) break;
          }
          return out;
        },
        saveRun: async (payload, summary) => {
          const r = await fetchFn(`${env.SB_URL}/rest/v1/gddl_sync_runs`, { method: 'POST',
            headers: { ...sbHeaders, 'Content-Type': 'application/json', Prefer: 'return=representation' },
            body: JSON.stringify({ created_by: me.id ?? null, payload, summary }) });
          if (!r.ok) throw new SyncError('db_unavailable');
          return (await r.json())[0].id;
        },
      };
      const out = await runPreview(deps, { timeBudgetMs: TIME_BUDGET_MS });
      return json(out);
    }
    if (body.action === 'apply') {
      if (!Number.isInteger(body.run_id) || body.confirm !== true) return json({ error: 'confirmation_required' }, 400);
      const r = await fetchFn(`${env.SB_URL}/rest/v1/rpc/gddl_apply_run`, { method: 'POST',
        headers: { apikey: env.ANON_KEY, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_run: body.run_id }) });
      if (!r.ok) {
        const msg = (await r.json().catch(() => ({})))?.message ?? '';
        return json({ error: 'apply_rejected', message: String(msg).slice(0, 200) }, 409);
      }
      return json(await r.json());
    }
    return json({ error: 'bad_request' }, 400);
  } catch (e) {
    const code = e instanceof SyncError ? e.code : 'internal';
    const status = code === 'config' ? 500 : code === 'internal' ? 500 : 502;
    return json({ error: code }, status);   // código genérico: nunca claves ni trazas
  }
}

// Arranque en Supabase (solo existe Deno; en Node las pruebas importan handle()).
// import.meta.main es verdadero cuando Supabase ejecuta este archivo; al importarlo en pruebas no se arranca nada.
const D = (globalThis as any).Deno;
if (D && (import.meta as any).main) {
  D.serve((req: Request) => handle(req, {
    SB_URL: D.env.get('SUPABASE_URL'), SERVICE_KEY: D.env.get('SUPABASE_SERVICE_ROLE_KEY'),
    ANON_KEY: D.env.get('SUPABASE_ANON_KEY'), GDDL_KEY: D.env.get('GDDL_KEY') ?? '',
  }));
}
