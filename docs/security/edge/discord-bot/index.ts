// =====================================================================
// Bot de Discord de ZambranoGD's Community List (Supabase Edge Function)
//
// Comandos:
//   /enviar record        → récord o progreso de la Lista
//   /enviar record-plus   → récord o progreso de la Lista +
//   /enviar nivel         → nivel para Community Levels
// Los envíos quedan pendientes y los admins los revisan en la página.
//
// Usa el token del bot guardado en Supabase Vault (discord_bot_token), el mismo de los anuncios.
// No necesitas cambiar nada en este archivo.
// =====================================================================

const SB_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
const KEY = (() => { // clave secreta del proyecto (nueva sb_secret_… o la antigua service_role)
  try { const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); if (k.default) return k.default; } catch { /* sin claves nuevas */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
})();
const DISCORD = 'https://discord.com/api/v10';
const UA = 'DiscordBot (https://github.com/SubZax/ZCL, 1.0)';
const DIFFS = ['Auto', 'Easy', 'Normal', 'Hard', 'Harder', 'Insane', 'Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon', 'Extreme Demon'];
const EPHEMERAL = 64;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const norm = (x: unknown) => String(x ?? '').trim().toLowerCase();
const json = (d: unknown, status = 200, extra = {}) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', ...extra } });

// ---------- Base de datos (PostgREST con la clave secreta) ----------
async function db(path: string, o: { method?: string, body?: unknown, prefer?: string } = {}) {
  const h: Record<string, string> = { apikey: KEY, 'Content-Type': 'application/json' };
  if (!KEY.startsWith('sb_')) h.Authorization = `Bearer ${KEY}`; // la clave antigua es un JWT; la nueva va solo en apikey
  if (o.prefer) h.Prefer = o.prefer;
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { method: o.method || 'GET', headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const t = await r.text(), d = t ? JSON.parse(t) : null;
  if (!r.ok) throw new Error(d?.message || `Error de base de datos (${r.status})`);
  return d;
}
let CFG: Record<string, string> | null = null, CFGt = 0;
async function config() { // site_url y discord_bot_token (y discord_public_key si la guardaste)
  if (CFG && Date.now() - CFGt < 300000) return CFG;
  const rows = await db('app_config?select=key,value');
  CFG = Object.fromEntries(rows.map((r: { key: string, value: string }) => [r.key, r.value])); CFGt = Date.now();
  // el token del bot sale de Supabase Vault (función de servicio); app_config solo queda como respaldo de transición
  try {
    const tk = await db('rpc/discord_bot_token_for_service', { method: 'POST', body: {} });
    if (typeof tk === 'string' && tk) CFG['discord_bot_token'] = tk;
  } catch { /* sin Vault: se usa el valor de app_config */ }
  return CFG!;
}
let LV: { name: string, plus: boolean, difficulty: string | null, pos: number }[] | null = null, LVt = 0;
async function levels() { // se guarda 60 s para que el autocompletado responda rápido
  if (LV && Date.now() - LVt < 60000) return LV;
  LV = await db('levels?select=name,plus,difficulty,pos&order=pos.asc,id.asc'); LVt = Date.now();
  return LV!;
}

// ---------- Discord ----------
let APP: { id: string, verify_key: string } | null = null;
async function app(token: string) { // datos de la aplicación del bot (id y clave pública)
  if (APP) return APP;
  const r = await fetch(`${DISCORD}/applications/@me`, { headers: { Authorization: `Bot ${token}`, 'User-Agent': UA } });
  if (!r.ok) throw new Error(r.status === 401 ? 'El token del bot no es válido (¿lo cambiaste en Discord?).' : `Discord respondió ${r.status} al pedir los datos del bot.`);
  APP = await r.json(); return APP!;
}
async function dget(token: string, path: string, method = 'GET', body?: unknown) {
  const r = await fetch(`${DISCORD}${path}`, { method, headers: { Authorization: `Bot ${token}`, 'User-Agent': UA, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, d };
}
const INVITE = (id: string) => `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot+applications.commands&permissions=0`;
const hex = (s: string) => new Uint8Array((s.match(/../g) || []).map(b => parseInt(b, 16)));
async function verify(req: Request, body: string) { // Discord firma cada petición; si la firma no cuadra, se rechaza
  const sig = req.headers.get('x-signature-ed25519'), ts = req.headers.get('x-signature-timestamp');
  if (!sig || !ts) return false;
  let pub = '';
  try {
    const c = await config();
    pub = (c.discord_public_key || '').trim() || (c.discord_bot_token ? (await app(c.discord_bot_token)).verify_key : '');
  } catch (e) { console.error('No se pudo obtener la clave pública:', (e as Error).message); return false; }
  if (!/^[0-9a-f]{64}$/i.test(pub)) { console.error('Falta discord_public_key en app_config o no es válida.'); return false; }
  try {
    const key = await crypto.subtle.importKey('raw', hex(pub), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, hex(sig), new TextEncoder().encode(ts + body));
  } catch { return false; }
}
const opts = (list: { name: string, value: unknown, options?: unknown[] }[] = []) => Object.fromEntries(list.map(o => [o.name, o.value]));

// Respuesta privada (solo la ve quien usó el comando)
const embed = (ok: boolean, title: string, lines: string[], site?: string) => ({
  flags: EPHEMERAL,
  embeds: [{ title: `${ok ? '✅' : '⚠️'} ${title}`, description: lines.filter(Boolean).join('\n'), color: ok ? 0x4ade80 : 0xff6b7f, ...(site ? { url: site } : {}) }]
});

// ---------- Envíos ----------
function friendly(e: Error) {
  const m = String(e.message || '');
  if (m.startsWith('COOLDOWN:')) return `Solo puedes enviar 1 nivel cada 2 horas. Espera ${Math.ceil(+m.split(':')[1] / 60)} min.`;
  if (m.startsWith('BANNED|')) { const [, until, ...r] = m.split('|'); return `Estás baneado ${until ? `hasta el <t:${Math.floor(Date.parse(until) / 1000)}:f>` : 'de forma permanente'}. Razón: ${r.join('|')}`; }
  if (m.startsWith('SETUP')) return 'Primero termina de crear tu perfil en la página.';
  if (/check constraint|violates/i.test(m)) return 'Algún dato no es válido. Revisa los campos.';
  return m || 'Error inesperado.';
}
async function handle(i: any) {
  const c = await config(), site = (c.site_url || '').replace(/\/?$/, '/');
  const sub = i.data?.options?.[0], o = opts(sub?.options), du = i.member?.user || i.user;
  // ¿Quién es en la página? Su cuenta de Discord tiene que haber entrado al menos una vez
  const [pr] = await db(`profiles?select=id,username&discord_id=eq.${encodeURIComponent(du.id)}&limit=1`);
  if (!pr) return embed(false, 'Vincula tu cuenta primero', [
    'Para enviar desde Discord, entra **una vez** en la página con el botón **Continuar con Discord**.',
    `${site}#/login`, '', 'Así tus récords quedarán en tu perfil. Después vuelve a usar el comando.'], site + '#/login');

  if (sub?.name === 'record' || sub?.name === 'record-plus') {
    const plus = sub.name === 'record-plus', level = String(o.nivel || '').trim().slice(0, 60), video = String(o.video || '').trim(), percent = Math.round(+(o.porcentaje ?? 0));
    if (!level) return embed(false, 'Falta el nivel', ['Escribe el nombre del nivel.']);
    if (!(percent >= 1 && percent <= 100)) return embed(false, 'Porcentaje no válido', ['El porcentaje debe estar entre 1 y 100.']);
    if (percent <= 60) return embed(false, 'Progreso muy bajo', ['Los progresos deben ser superiores al 60 % (regla 3).']);
    if (!/^https?:\/\/\S+$/.test(video) || video.length > 300) return embed(false, 'Vídeo no válido', ['Añade un enlace de vídeo válido (https://...).']);
    const lv = (await levels()).find(l => !!l.plus === plus && norm(l.name) === norm(level));
    if (plus && !lv) return embed(false, 'Ese nivel no está en la Lista +', ['Elige uno de la lista que aparece al escribir.']);
    await db('submissions', { method: 'POST', prefer: 'return=minimal', body: {
      user_id: pr.id, level_name: lv?.name || level, percent, video, notes: String(o.notas || '').trim().slice(0, 300), source: 'discord', ...(plus ? { plus: true } : {}) } });
    return embed(true, plus ? 'Récord de la Lista + enviado' : 'Récord enviado', [
      `**${lv?.name || level}** — ${percent === 100 ? '100 % (completado)' : percent + ' % (progreso)'}`,
      `Jugador: **${pr.username}**`, '', 'Los admins lo revisarán en la página. Te avisaremos en las notificaciones de la web.'], site + '#/submit');
  }
  if (sub?.name === 'nivel') {
    const name = String(o.nombre || '').trim().slice(0, 60), creator = String(o.creador || '').trim().slice(0, 60), gd = String(o.id || '').trim(), video = String(o.video || '').trim(), diff = String(o.dificultad || '');
    if (!name || !creator) return embed(false, 'Faltan datos', ['Escribe el nombre y el creador del nivel.']);
    if (!/^\d{1,12}$/.test(gd)) return embed(false, 'ID no válido', ['El ID del nivel debe ser numérico.']);
    if (!DIFFS.includes(diff)) return embed(false, 'Dificultad no válida', ['Elige una dificultad de la lista.']);
    if (video && !/^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//.test(video)) return embed(false, 'Vídeo no válido', ['El vídeo debe ser un enlace de YouTube.']);
    await db('level_submissions', { method: 'POST', prefer: 'return=minimal', body: { user_id: pr.id, name, creator, gd_id: gd, video, difficulty: diff, source: 'discord' } });
    return embed(true, 'Nivel enviado', [`**${name}** por ${creator} · ID ${gd} · ${diff}`, '', 'Los admins lo revisarán. Si lo aprueban aparecerá en Community Levels.',
      '*Recuerda: solo niveles tuyos o en los que participaste (regla 4).*'], site + '#/community');
  }
  return embed(false, 'Comando desconocido', ['Usa /enviar record, /enviar record-plus o /enviar nivel.']);
}
async function autocomplete(i: any) {
  const sub = i.data?.options?.[0], focused = (sub?.options || []).find((x: any) => x.focused);
  if (!focused || focused.name !== 'nivel') return [];
  const plus = sub.name === 'record-plus', q = norm(focused.value);
  return (await levels()).filter(l => !!l.plus === plus).map((l, k) => ({ l, pos: k + 1 })) // el puesto dentro de su lista
    .filter(({ l }) => !q || norm(l.name).includes(q)).slice(0, 25)
    .map(({ l, pos }) => ({ name: `#${pos} ${l.name}${plus && l.difficulty ? ' · ' + l.difficulty : ''}`.slice(0, 100), value: l.name.slice(0, 100) }));
}

// ---------- Registro de comandos (lo pulsa un admin desde el panel de la página) ----------
const COMMANDS = [{
  name: 'enviar', description: "Envía un récord o un nivel a ZambranoGD's Community List", contexts: [0], integration_types: [0], dm_permission: false,
  options: [
    { type: 1, name: 'record', description: 'Récord o progreso de un nivel de la Lista', options: [
      { type: 3, name: 'nivel', description: 'Nombre del nivel', required: true, autocomplete: true, max_length: 60 },
      { type: 4, name: 'porcentaje', description: '100 = completado. Los progresos deben ser de 61 % o más', required: true, min_value: 61, max_value: 100 },
      { type: 3, name: 'video', description: 'Enlace del vídeo (https://...)', required: true, max_length: 300 },
      { type: 3, name: 'notas', description: 'Notas para los admins (opcional)', required: false, max_length: 300 }] },
    { type: 1, name: 'record-plus', description: 'Récord o progreso de un nivel de la Lista + (da lunas)', options: [
      { type: 3, name: 'nivel', description: 'Nivel de la Lista +', required: true, autocomplete: true, max_length: 60 },
      { type: 4, name: 'porcentaje', description: '100 = completado. Los progresos deben ser de 61 % o más', required: true, min_value: 61, max_value: 100 },
      { type: 3, name: 'video', description: 'Enlace del vídeo (https://...)', required: true, max_length: 300 },
      { type: 3, name: 'notas', description: 'Notas para los admins (opcional)', required: false, max_length: 300 }] },
    { type: 1, name: 'nivel', description: 'Envía un nivel tuyo (o en el que participaste) a Community Levels', options: [
      { type: 3, name: 'nombre', description: 'Nombre del nivel', required: true, max_length: 60 },
      { type: 3, name: 'creador', description: 'Creador del nivel', required: true, max_length: 60 },
      { type: 3, name: 'id', description: 'ID del nivel en Geometry Dash', required: true, max_length: 12 },
      { type: 3, name: 'dificultad', description: 'Dificultad', required: true, choices: DIFFS.map(d => ({ name: d, value: d })) },
      { type: 3, name: 'video', description: 'Vídeo de YouTube (opcional)', required: false, max_length: 300 }] }
  ]
}];
async function register(req: Request) {
  const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!tok) return json({ error: 'Inicia sesión en la página.' }, 401, CORS);
  const u = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: KEY, Authorization: `Bearer ${tok}` } });
  const user = u.ok ? await u.json() : null;
  if (!user?.id) return json({ error: 'Tu sesión caducó. Vuelve a iniciar sesión.' }, 401, CORS);
  const [ad] = await db(`admins?select=user_id&user_id=eq.${user.id}`);
  if (!ad) return json({ error: 'Solo los administradores pueden hacer esto.' }, 403, CORS);
  const c = await config();
  if (!c.discord_bot_token) return json({ error: 'Falta el token del bot en Vault (discord_bot_token).' }, 400, CORS);
  try {
    const a = await app(c.discord_bot_token), tk = c.discord_bot_token;
    const g = await dget(tk, '/users/@me/guilds');
    if (!g.ok) return json({ error: `No se pudo ver los servidores del bot (Discord respondió ${g.status}).` }, 502, CORS);
    if (!g.d.length) return json({ error: 'El bot no está en ningún servidor. Invítalo con este enlace y vuelve a intentarlo: ' + INVITE(a.id) }, 400, CORS);
    // En cada servidor del bot (aparece al instante) y se borran los globales para que no salgan repetidos
    const done: string[] = [], failed: string[] = [];
    for (const sv of g.d) {
      const r = await dget(tk, `/applications/${a.id}/guilds/${sv.id}/commands`, 'PUT', COMMANDS.map(({ contexts, integration_types, ...x }) => x));
      (r.ok ? done : failed).push(sv.name + (r.ok ? '' : ` (${r.d.message || r.status})`));
    }
    await dget(tk, `/applications/${a.id}/commands`, 'PUT', []);
    if (!done.length) return json({ error: `Discord no dejó crear el comando en: ${failed.join(', ')}. Vuelve a invitar al bot con este enlace (no lo expulsa): ${INVITE(a.id)}` }, 502, CORS);
    return json({ ok: true, servers: done, failed, app_id: a.id }, 200, CORS);
  } catch (e) { return json({ error: (e as Error).message }, 502, CORS); }
}

// ---------- Entrada ----------
const pending: Promise<unknown>[] = [];
const background = (p: Promise<unknown>) => { // trabajo después de responder a Discord (tiene solo 3 s de margen)
  const er = (globalThis as any).EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(p); else pending.push(p);
};
async function diagnose() { // abre la URL con ?accion=diagnostico para ver qué falta (no muestra ninguna clave)
  const out: Record<string, unknown> = { funcion: 'ok', clave_secreta_de_supabase: KEY ? (KEY.startsWith('sb_') ? 'nueva (sb_secret)' : 'antigua (service_role)') : 'NO ENCONTRADA' };
  let c: Record<string, string> = {};
  try { c = await config(); out.leer_app_config = 'ok'; } catch (e) { out.leer_app_config = 'ERROR: ' + (e as Error).message; }
  out.site_url = c.site_url || 'falta';
  out.discord_public_key = !c.discord_public_key ? 'falta (pégala con el SQL)' : /^[0-9a-f]{64}$/i.test(c.discord_public_key.trim()) ? 'ok' : 'NO VÁLIDA (deben ser 64 letras y números)';
  out.discord_bot_token = c.discord_bot_token ? 'guardado' : 'falta';
  if (c.discord_bot_token) {
    try { const a = await app(c.discord_bot_token), tk = c.discord_bot_token; out.token_del_bot = 'válido'; out.application_id = a.id;
      const g = await dget(tk, '/users/@me/guilds');
      out.servidores_del_bot = g.ok ? (g.d.length ? g.d.map((x: any) => x.name) : 'NINGUNO: invita al bot con ' + INVITE(a.id)) : 'ERROR ' + g.status;
      const gl = await dget(tk, `/applications/${a.id}/commands`);
      out.comandos_globales = gl.ok ? gl.d.map((x: any) => '/' + x.name) : 'ERROR ' + gl.status;
      if (g.ok) for (const sv of g.d.slice(0, 5)) { const r = await dget(tk, `/applications/${a.id}/guilds/${sv.id}/commands`); out['comandos en ' + sv.name] = r.ok ? (r.d.length ? r.d.map((x: any) => '/' + x.name) : 'ninguno (pulsa Registrar comandos)') : `SIN PERMISO (${r.d.message || r.status}): vuelve a invitar al bot con ${INVITE(a.id)}`; } out.public_key_coincide = c.discord_public_key ? (c.discord_public_key.trim().toLowerCase() === a.verify_key ? 'sí' : 'NO: la Public Key guardada es de otra aplicación') : 'sin comprobar'; }
    catch (e) { out.token_del_bot = 'ERROR: ' + (e as Error).message; }
  }
  try { await levels(); out.leer_niveles = 'ok'; } catch (e) { out.leer_niveles = 'ERROR: ' + (e as Error).message; }
  return new Response(JSON.stringify(out, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
export async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (new URL(req.url).searchParams.get('accion') === 'diagnostico') return diagnose();
  if (new URL(req.url).searchParams.get('accion') === 'registrar') return register(req);
  if (req.method !== 'POST') return new Response('Bot de ZambranoGD\'s Community List funcionando.', { status: 200 });
  const body = await req.text();
  if (!(await verify(req, body))) return new Response('Firma no válida', { status: 401 });
  const i = JSON.parse(body);
  if (i.type === 1) return json({ type: 1 }); // PING de Discord al guardar la URL
  if (i.type === 4) { // autocompletado del nombre del nivel
    try { return json({ type: 8, data: { choices: await autocomplete(i) } }); } catch { return json({ type: 8, data: { choices: [] } }); }
  }
  if (i.type === 2 && i.data?.name === 'enviar') {
    // Responde "pensando…" al momento y termina el trabajo en segundo plano
    background((async () => {
      let msg;
      try { msg = await handle(i); } catch (e) { msg = embed(false, 'No se pudo enviar', [friendly(e as Error)]); }
      await fetch(`${DISCORD}/webhooks/${i.application_id}/${i.token}/messages/@original`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify(msg) });
    })());
    return json({ type: 5, data: { flags: EPHEMERAL } });
  }
  return json({ type: 4, data: embed(false, 'Comando desconocido', ['Usa /enviar.']) });
}
export const __pending = pending;

if (typeof (globalThis as any).Deno?.serve === 'function') Deno.serve(handler);
