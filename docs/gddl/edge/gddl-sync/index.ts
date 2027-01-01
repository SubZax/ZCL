// gddl-sync — BORRADOR. NO DESPLEGADO. Requiere autorización de Subzax.
// Acciones (POST JSON):
//   { "action": "preview" }            → consulta GDDL (solo GET), guarda una vista previa en gddl_sync_runs, devuelve resumen.
//   { "action": "apply", "run_id": n } → aplica la vista previa con gddl_apply_run (RPC), usando el JWT del administrador.
// Seguridad:
//   - La clave de GDDL vive en el secreto GDDL_KEY de la Edge Function. Nunca se devuelve ni se registra.
//   - Solo administradores (is_admin vía JWT del usuario) pueden previsualizar o aplicar.
//   - Nunca hay sincronización automática: solo al pulsar el botón.
//   - Si una consulta falla por red o 429 agotado, la vista previa NO se guarda (no hay actualizaciones parciales).
//   - 404 en un nivel: se marca para revisión; no bloquea la vista previa.
// Límites: una petición cada 700 ms (≈85/min, por debajo de 100/min). Dos GET por nivel.
// PENDIENTE: lib.ts con la lógica pura (parser_v4, tags, autoposicion, sync_plan) en ESM. Hoy esos módulos son CommonJS
// para las pruebas de Node; deben generarse o portarse a ESM antes de desplegar. No se ha compilado ni probado con Deno.
import { buildSyncPlan, parseCatalog, parseLevelTags, ELIGIBLE } from './lib.ts';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;   // la proporciona Supabase a la Edge Function
const GDDL_KEY = Deno.env.get('GDDL_KEY')!;                   // secreto de la función; NO en el frontend
const GDDL = 'https://gdladder.com/api';
const GAP_MS = 700;
const MAX_RETRIES_429 = 3;
const TIME_BUDGET_MS = 120_000;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// GET a GDDL con Bearer, espaciado, reintento ante 429 (Retry-After). Devuelve { status, json } o lanza.
async function gddlGet(path: string): Promise<{ status: number; json: unknown }> {
  for (let attempt = 0; ; attempt++) {
    await sleep(GAP_MS);
    const r = await fetch(GDDL + path, {
      method: 'GET',
      headers: { Authorization: `Bearer ${GDDL_KEY}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (r.status === 429 && attempt < MAX_RETRIES_429) {
      const wait = Number(r.headers.get('Retry-After') || '5') * 1000;
      await sleep(Math.min(wait, 60_000));
      continue;
    }
    if (r.status === 404) return { status: 404, json: null };
    if (!r.ok) throw new Error(`GDDL ${r.status}`);
    return { status: r.status, json: await r.json() };
  }
}

async function isAdmin(userJwt: string): Promise<boolean> {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/is_admin`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${userJwt}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return r.ok && (await r.json()) === true;
}

async function sbGet<T>(path: string): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } });
  if (!r.ok) throw new Error(`Supabase ${r.status}`);
  return r.json();
}

async function preview(adminId: string) {
  const started = Date.now();
  const cat = await gddlGet('/tags');
  if (cat.status !== 200) throw new Error('catalogo_no_disponible');
  const catalog = parseCatalog(cat.json);
  if (catalog.issues.length) throw new Error('catalogo_incoherente:' + catalog.issues.join(','));

  const levels = await sbGet<any[]>('levels?select=id,gd_id,difficulty,pos,aredl_pos&plus=eq.false');
  const eligible = levels.filter(l => ELIGIBLE.includes(l.difficulty) && /^\d+$/.test(l.gd_id));
  const mapped = levels.map(l => ({ id: l.id, gd_id: l.gd_id, difficulty: l.difficulty, pos: l.pos, aredlPos: l.aredl_pos }));

  const fetched = new Map<string, any>();
  for (const l of eligible) {
    if (Date.now() - started > TIME_BUDGET_MS) throw new Error('tiempo_agotado_vuelve_a_intentarlo');
    try {
      const lv = await gddlGet(`/levels/${l.gd_id}`);
      if (lv.status === 404) { fetched.set(l.gd_id, { status: 'not_found' }); continue; }
      const tg = await gddlGet(`/levels/${l.gd_id}/tags`);
      if (tg.status === 404) { fetched.set(l.gd_id, { status: 'not_found' }); continue; }
      fetched.set(l.gd_id, { status: 'ok', json: lv.json, tags: parseLevelTags(tg.json) });
    } catch (e) {
      // Error de red o 429 agotado: la vista previa se aborta entera (sin actualizaciones parciales).
      throw new Error(`fetch_error:${l.gd_id}`);
    }
  }

  const plan = buildSyncPlan(mapped, fetched, catalog.tags);
  const payload = { expected_pos: plan.expected_pos, order_ids: plan.order_ids,
    catalog: [...catalog.tags.values()], updates: plan.updates };
  const summary = { levels_checked: eligible.length, updated: plan.updates.length, moves: plan.moves.length,
    flagged: plan.flagged, pending: plan.pending };

  const r = await fetch(`${SB_URL}/rest/v1/gddl_sync_runs`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ created_by: adminId, payload, summary }),
  });
  if (!r.ok) throw new Error('no_se_pudo_guardar_vista_previa');
  const [row] = await r.json();
  return { run_id: row.id, summary };   // sin claves ni payload completo
}

Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!jwt || !(await isAdmin(jwt))) return Response.json({ error: 'forbidden' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === 'preview') {
      const me = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SERVICE, Authorization: `Bearer ${jwt}` } });
      const adminId = (await me.json()).id;
      return Response.json(await preview(adminId));
    }
    if (body.action === 'apply' && Number.isInteger(body.run_id)) {
      const r = await fetch(`${SB_URL}/rest/v1/rpc/gddl_apply_run`, {
        method: 'POST',
        headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_run: body.run_id }),
      });
      if (!r.ok) return Response.json({ error: 'apply_rejected', detail: await r.text() }, { status: 409 });
      return Response.json(await r.json());
    }
    return Response.json({ error: 'bad_request' }, { status: 400 });
  } catch (e) {
    // Mensaje genérico: no se devuelven detalles internos ni credenciales.
    return Response.json({ error: String((e as Error).message).split(':')[0] }, { status: 502 });
  }
});
