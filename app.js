const $ = s => document.querySelector(s), app = $('#app');
let me = null, levels = [], cfg = {};
// <<SB-START>>
// ===== Configuración (edita esto) =====
const DISCORD = 'https://discord.gg/ksaPrF2Un';  // enlace al servidor de Zambrano
const SB_URL = 'https://iioqkbuujignkjkuuqbt.supabase.co';   // Project URL de Supabase
const KEY_RAW = 'sb_publishable_WGAB2TZZe1ZaKIczz1YDtg_C2j6o0qG';                    // clave pública ("anon" o "publishable") de Supabase
const SB = SB_URL.trim().replace(/\/+$/, '').replace(/\/(rest|auth)\/v1.*$/, ''); // quita barras o rutas sobrantes
const KEY = KEY_RAW.trim();
// =====================================
const SITE = location.origin + location.pathname.replace(/index\.html$/, '');
const store = (() => { try { const t = '__t'; localStorage.setItem(t, t); localStorage.removeItem(t); return localStorage; } catch { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; } })(); // si el navegador bloquea el almacenamiento, se usa memoria
let S = (() => { try { return JSON.parse(store.getItem('sb') || 'null'); } catch { return null; } })(), DB = null, DBt = 0, loginError = '', PT = '', CL = {};
const AUTH_URL = `${SB}/auth/v1/authorize?provider=discord&redirect_to=${encodeURIComponent(SITE)}`;
const DIFFS = ['Auto', 'Easy', 'Normal', 'Hard', 'Harder', 'Insane', 'Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon', 'Extreme Demon'];
// Lunas de Easy, Medium y Hard Demon (al 100%): cada nivel tiene un valor fijo de lunas (levels.moon_value), asignado al ingresar a la lista. Ese valor no cambia cuando el nivel cambia de posición. Misma regla en la base de datos (_level_moons).
const MOON_DIFFS = ['Easy Demon', 'Medium Demon', 'Hard Demon'];
const moonMap = levels => new Map(levels.filter(l => MOON_DIFFS.includes(l.difficulty)).map(l => [l.id, l.moon_value ?? 0])); // valor fijo, no depende de la posición
const DEMONS = DIFFS.slice(6); // dificultades de la lista única (Easy Demon → Extreme Demon)
const REASONS = ['Hacks o cheats', 'Récord falso', 'Spam o flood', 'Insultos o acoso', 'Suplantación de identidad', 'Otro'];
const YT = /^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//;
const norm = x => String(x ?? '').trim().toLowerCase();
// Puntos por posición: 150 para el top 1 bajando hasta 25 en el último puesto con puntos. Después no dan puntos.
const POINTS_MAX = 150, POINTS_MIN = 25, POINTS_TOP = 150, POINTS_CURVE = 1.5; // POINTS_CURVE: 1 = bajada lineal; más alto = baja más rápido arriba
const points = pos => pos < 1 || pos > POINTS_TOP ? 0 : Math.round((POINTS_MIN + (POINTS_MAX - POINTS_MIN) * Math.pow((POINTS_TOP - pos) / (POINTS_TOP - 1), POINTS_CURVE)) * 100) / 100;
const enc = encodeURIComponent;
const fmt = d => new Date(d).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });
const friendly = e => {
  const m = String(e.message || '');
  if (m.startsWith('SCOOLDOWN:')) return `Solo puedes enviar 1 sugerencia cada 30 minutos. Espera ${Math.ceil(+m.split(':')[1] / 60)} min.`;
  if (m.startsWith('INLIST|')) return `Ese nivel ya está en la ${m.slice(7)}.`;
  if (m.startsWith('DUPSUG')) return 'Ya sugeriste este nivel y sigue pendiente de revisión.';
  if (m.startsWith('COOLDOWN:')) return `Solo puedes enviar 1 nivel cada 2 horas. Espera ${Math.ceil(+m.split(':')[1] / 60)} min.`;
  if (m.startsWith('BANNED|')) { const [, u, ...r] = m.split('|'); return `Estás baneado ${u ? 'hasta ' + fmt(u) : 'de forma permanente'}. Razón: ${r.join('|')}`; }
  if (m.startsWith('NAME|')) return m.slice(5);
  if (m.startsWith('NAMEFIXED')) return 'Tu nombre ya está elegido y no se puede cambiar.';
  if (m.startsWith('SETUP')) return 'Primero termina de crear tu perfil (elige tu nombre).';
  if (m.startsWith('TOOMANY')) return 'Has enviado demasiados mensajes seguidos. Espera un rato e inténtalo de nuevo.';
  if (e.code === '23505') return 'Ya existe un registro igual.';
  if (e.code === '42501' || /row-level security/i.test(m)) return 'No tienes permiso para hacer esto.';
  if (e.code === '23514') return 'Algún dato no es válido. Revisa los campos.';
  if (e.code === 'PGRST301' || /jwt/i.test(m)) return 'Tu sesión caducó. Vuelve a iniciar sesión.';
  return m || 'Error inesperado.';
};
const b64j = s => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')))));

function authReturn() { // vuelta de Supabase: Discord, confirmar correo, enlace para entrar o recuperar contraseña
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get('access_token')) {
    PT = p.get('provider_token') || '';
    S = { access_token: p.get('access_token'), refresh_token: p.get('refresh_token'), expires_at: +p.get('expires_at') || Math.floor(Date.now() / 1000) + (+p.get('expires_in') || 3600) };
    store.setItem('sb', JSON.stringify(S));
    history.replaceState(null, '', location.pathname + (p.get('type') === 'recovery' ? '#/reset' : '#/account'));
  } else if (p.get('error_description') || p.get('error')) {
    const code = p.get('error_code') || '';
    loginError = code === 'otp_expired' ? 'El enlace del correo caducó o ya se usó. Pide uno nuevo.' : (p.get('error_description') || p.get('error')).replace(/\+/g, ' ');
    history.replaceState(null, '', location.pathname + '#/login');
  }
}
// Llamadas a Supabase Auth (registro, contraseña, enlaces por correo)
const AUTH_ERR = {
  invalid_credentials: 'Correo o contraseña incorrectos.', email_not_confirmed: 'Todavía no confirmaste tu correo. Abre el correo de confirmación que te enviamos.',
  user_already_exists: 'Ya existe una cuenta con ese correo. Inicia sesión.', email_exists: 'Ya existe una cuenta con ese correo. Inicia sesión.',
  weak_password: 'La contraseña es muy débil. Usa al menos 8 caracteres mezclando letras y números.', same_password: 'La nueva contraseña debe ser distinta de la anterior.',
  over_email_send_rate_limit: 'Se enviaron demasiados correos. Espera unos minutos e inténtalo de nuevo.', over_request_rate_limit: 'Demasiados intentos. Espera unos minutos.',
  email_address_invalid: 'Ese correo no es válido.', validation_failed: 'Revisa el correo y la contraseña.', signup_disabled: 'El registro con correo está desactivado ahora mismo.',
  otp_disabled: 'El inicio de sesión por correo está desactivado ahora mismo.', user_not_found: 'No hay ninguna cuenta con ese correo.'
};
async function authApi(path, body, o = {}) {
  let r;
  try { r = await fetch(`${SB}/auth/v1/${path}`, { method: o.method || 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json', ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error('No se pudo conectar. Revisa tu internet.'); }
  const t = await r.text(), d = t ? JSON.parse(t) : {};
  if (!r.ok) {
    const c = d.error_code || d.code || d.error, msg = String(d.msg || d.error_description || d.message || '');
    if (/not authorized/i.test(msg)) throw new Error('El servidor de correo de la página aún no está configurado para enviar a este correo. Avisa a los admins.');
    if (/seconds/i.test(msg) && /security/i.test(msg)) throw new Error('Por seguridad, espera unos segundos antes de pedir otro correo.');
    throw new Error(AUTH_ERR[c] || (/rate limit/i.test(msg) ? AUTH_ERR.over_email_send_rate_limit : msg || 'Error inesperado.'));
  }
  return d;
}
async function sendMail(kind, email) {
  const q = `?redirect_to=${encodeURIComponent(SITE)}`;
  if (kind === 'signup') return authApi('resend' + q, { type: 'signup', email });
  if (kind === 'login') return authApi('otp' + q, { email, create_user: false });
  return authApi('recover' + q, { email });
}
const jwtInfo = () => { try { return b64j(S.access_token.split('.')[1]); } catch { return {}; } };
async function token() {
  if (!S) return null;
  if (S.expires_at - 60 > Date.now() / 1000) return S.access_token;
  try {
    const r = await fetch(`${SB}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: S.refresh_token }) });
    if (!r.ok) throw 0;
    const d = await r.json();
    S = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: d.expires_at || Math.floor(Date.now() / 1000) + d.expires_in };
    store.setItem('sb', JSON.stringify(S)); return S.access_token;
  } catch { S = null; store.removeItem('sb'); return null; }
}
async function rest(path, o = {}) {
  const t = await token(), h = { apikey: KEY, 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(o.headers || {}) };
  let r;
  try { r = await fetch(`${SB}/rest/v1/${path}`, { method: o.method || 'GET', headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }); }
  catch { throw new Error('No se pudo conectar con la base de datos.'); }
  const txt = await r.text(), d = txt ? JSON.parse(txt) : null;
  if (!r.ok) throw new Error(friendly(d || {}));
  return d;
}
async function syncAvatar() { // copia la foto de Discord al perfil cada vez que se inicia sesión
  if (!me || !PT) return;
  const pt = PT; PT = '';
  try {
    const u = await (await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${pt}` } })).json();
    if (!u.id) return;
    const url = u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128` : null;
    const [pr] = await rest(`profiles?select=avatar_url&id=eq.${me.id}`);
    if ((pr?.avatar_url || null) !== url) { await rest(`profiles?id=eq.${me.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { avatar_url: url } }); DB = null; }
  } catch {}
}
async function loadMe() {
  const t = await token(); if (!t) return null;
  const j = b64j(t.split('.')[1]), id = j.sub;
  const [pr] = await rest(`profiles?select=id,username,avatar_url,needs_setup&id=eq.${id}`).catch(() => rest(`profiles?select=id,username,avatar_url&id=eq.${id}`)); // por si falta la migración 13
  if (!pr) return null;
  const [ad] = await rest(`admins?select=is_owner&user_id=eq.${id}`);
  return { id, username: pr.username, avatar: pr.avatar_url || '', setup: !!pr.needs_setup, email: j.email || '', provider: j.app_metadata?.provider || 'discord', role: ad ? 'admin' : 'user', owner: !!ad?.is_owner };
}
const inv = () => { DB = null; };
const loadDB = async () => {
  if (DB && Date.now() - DBt < 15000) return DB;
  // Los tags representativos de GDDL son opcionales: si la tabla no existe en un entorno, la lista sigue funcionando.
  const [levels, records, meta, admins, gtags] = await Promise.all([rest('levels?select=*&order=pos.asc,id.asc'), rest('records_pub?select=*&limit=5000'), rest('player_meta?select=*'), rest('admins?select=user_id,is_owner'), rest('level_gddl_tags?select=level_id,react_count,rep_rank,gddl_tags(id,name,ordering)&rep_rank=not.is.null').catch(() => [])]);
  DB = { levels, records, meta, admins, gtags }; DBt = Date.now(); return DB;
};
const lv = l => ({ id: l.id, name: l.name, creator: l.creator || '', gdId: l.gd_id || '', video: l.video || '', aredlPos: l.aredl_pos || null, added: l.created_at || null });
// Datos de GDDL solo lectura. Nunca modifican la descripción ni los campos de ZCL.
const safeHttpUrl = u => { try { const x = new URL(String(u || '')); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : ''; } catch { return ''; } };
const gddlOf = (l, gtags = []) => {
  const tags = gtags.filter(t => t.level_id === l.id && t.rep_rank).sort((a, b) => a.rep_rank - b.rep_rank).map(t => ({ name: t.gddl_tags?.name || '', reacts: t.react_count ?? 0 })).filter(t => t.name);
  const rating = typeof l.gddl_rating === 'number' && Number.isFinite(l.gddl_rating) ? l.gddl_rating : null;
  if (rating === null && !l.gddl_name && !l.gddl_showcase && !l.gddl_description && !tags.length) return null;
  return { rating, tier: l.gddl_tier ?? null, name: l.gddl_name || '', showcase: safeHttpUrl(l.gddl_showcase), description: l.gddl_description || '', tags };
};
const gddlCard = g => {
  if (!g) return '';
  const tags = g.tags.length ? `<div class="gddl-tags" aria-label="Etiquetas representativas">${g.tags.map(t => `<span class="tag">${esc(t.name)} · ${t.reacts} reacciones</span>`).join('')}</div>` : '';
  return `<section class="card gddl-card" aria-labelledby="gddl-h"><h2 id="gddl-h">GDDL</h2>
    <div class="grid">${g.rating !== null ? `<div class="stat"><span>Rating GDDL</span><b>${g.rating.toLocaleString('es', { maximumFractionDigits: 2 })}</b></div>` : ''}${g.tier !== null ? `<div class="stat"><span>Tier</span><b>${esc(g.tier)}</b></div>` : ''}${g.name ? `<div class="stat"><span>Nombre GDDL</span><b>${esc(g.name)}</b></div>` : ''}</div>
    ${g.description ? `<p class="gddl-desc">${esc(g.description)}</p>` : ''}${tags}
    ${g.showcase ? `<p><a href="${esc(g.showcase)}" target="_blank" rel="noopener noreferrer">Ver showcase en GDDL</a></p>` : ''}</section>`;
};
const board = db => {
  const meta = Object.fromEntries(db.meta.map(m => [m.key, m])), t = {}, get = (n, av) => (t[norm(n)] ||= { name: n, avatar: av || '', levelPts: 0, moons: 0, levels: [], progress: [] });
  const rank = unifiedRank(db.levels), moons = moonMap(db.levels);
  db.levels.forEach(l => db.records.filter(r => r.level_id === l.id).forEach(r => {
    const p = get(r.player, r.avatar_url), mo = r.percent === 100 ? (moons.get(l.id) || 0) : 0, e = { id: l.id, name: l.name, position: rank.get(l.id), percent: r.percent, points: r.percent === 100 ? points(l.score_pos) : 0, moons: mo, video: r.video || '', lvideo: l.video || '', rid: r.id, difficulty: l.difficulty || '' };
    if (r.percent === 100) { p.levels.push(e); p.levelPts += e.points; p.moons += mo; } else p.progress.push(e); // solo el 100% da puntos; las lunas dependen solo de la dificultad
  }));
  return Object.entries(t).map(([k, p]) => {
    const m = meta[k] || {}, lp = Math.round(p.levelPts * 100) / 100;
    return { ...p, levelPts: lp, title: m.title || '', points: lp }; // los puntos salen solo de los niveles completados
  }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
};
const hardest = arr => { if (!arr?.length) return null; const b = arr.reduce((a, c) => c.position < a.position ? c : a); return { id: b.id, name: b.name, position: b.position, difficulty: b.difficulty || '' }; }; // el nivel más difícil (puesto más alto) que completó
const moonRanked = db => board(db).filter(p => p.moons > 0).sort((a, b) => b.moons - a.moons || a.name.localeCompare(b.name)).map((p, i) => ({ ...p, rank: i + 1 }));
const ranked = db => board(db).filter(p => p.points > 0).map((p, i) => ({ ...p, rank: i + 1 })); // sin puntos no aparecen en el leaderboard
const A = fn => x => { if (me?.role !== 'admin') throw new Error('Solo administradores.'); return fn(x); };
const min = { Prefer: 'return=minimal' }, up = { Prefer: 'resolution=merge-duplicates,return=minimal' };
const need = () => { if (!me) throw new Error('Inicia sesión primero.'); };
const chkVideo = v => { if (v && !/^https?:\/\//.test(v)) throw new Error('El enlace debe empezar por https://'); };
const clv = b => {
  const name = String(b.name || '').trim().slice(0, 60), creator = String(b.creator || '').trim().slice(0, 60), gd = String(b.gdId || '').trim(), video = String(b.video || '').trim();
  if (!name || !creator) throw new Error('Escribe el nombre y el creador del nivel.');
  if (!/^\d{1,12}$/.test(gd)) throw new Error('El ID del nivel debe ser numérico.');
  if (video && !YT.test(video)) throw new Error('El vídeo debe ser un enlace de YouTube.');
  if (!DIFFS.includes(b.difficulty)) throw new Error('Elige una dificultad válida.');
  return { name, creator, gd, video, difficulty: b.difficulty, by: String(b.by || '') };
};
// Lista única: orden por posición (1..N). unifiedRank da el puesto visible de cada nivel.
const unified = levels => ({ ids: [...levels].sort((x, y) => x.pos - y.pos || x.id - y.id).map(l => l.id) });
const unifiedRank = levels => new Map(unified(levels).ids.map((id, i) => [id, i + 1]));
const review = (table, extra) => A(async x => {
  const { action, note = '', levelId } = x.body, [s] = await rest(`${table}?select=*,profiles!user_id(username)&id=eq.${x.id}`);
  if (!s) throw new Error('Envío no encontrado.');
  const patch = { mod_note: String(note).trim().slice(0, 300) || s.mod_note };
  if (action === 'accepted' || action === 'rejected') { patch.status = action; patch.reviewed_by = me.id; }
  if (action === 'accepted' && extra && levelId) { // un porcentaje menor nunca pisa uno mayor que el jugador ya tenga
    const pct = s.percent ?? 100, [ex] = await rest(`records?select=percent,video&level_id=eq.${+levelId}&player_lc=eq.${enc(norm(s.profiles.username))}`), apply = !ex || ex.percent < pct;
    if (apply) await rest('records?on_conflict=level_id,player_lc', { method: 'POST', headers: up, body: { level_id: +levelId, player: s.profiles.username, percent: pct, video: s.video } });
    Object.assign(patch, { applied_level_id: +levelId, applied_player: s.profiles.username, applied: apply, prev_percent: apply && ex ? ex.percent : null, prev_video: apply && ex ? ex.video : null });
  }
  try { await rest(`${table}?id=eq.${x.id}`, { method: 'PATCH', headers: min, body: patch }); }
  catch (e) { // si aún no se ejecutó la migración 10, guarda la revisión sin los datos para deshacer
    if (!patch.applied_level_id) throw e;
    ['applied_level_id', 'applied_player', 'applied', 'prev_percent', 'prev_video'].forEach(k => delete patch[k]);
    await rest(`${table}?id=eq.${x.id}`, { method: 'PATCH', headers: min, body: patch });
  }
  inv(); return { ok: true };
});

// Deshacer la revisión de un récord: quita (o restaura) lo que se añadió a la lista y lo devuelve a pendiente
const revertRecord = A(async x => {
  const [s] = await rest(`submissions?select=*,profiles!user_id(username)&id=eq.${+x.id}`);
  if (!s) throw new Error('Envío no encontrado.');
  if (s.status === 'pending') throw new Error('Este récord ya está pendiente.');
  if (s.status === 'accepted') {
    const pl = s.applied_player || s.profiles?.username || '';
    let lid = s.applied_level_id;
    if (!lid) { // revisiones antiguas (antes de la migración 10): busca el nivel por su nombre
      const l = (await loadDB()).levels.find(l => norm(l.name) === norm(s.level_name));
      lid = l?.id;
    }
    if (lid) {
      const [ex] = await rest(`records?select=id,percent,video&level_id=eq.${+lid}&player_lc=eq.${enc(norm(pl))}`);
      const ours = ex && (s.applied || (!s.applied_level_id && ex.percent === (s.percent ?? 100) && (ex.video || '') === (s.video || '')));
      if (ours) {
        if (s.prev_percent == null) await rest(`records?id=eq.${ex.id}`, { method: 'DELETE' });
        else await rest(`records?id=eq.${ex.id}`, { method: 'PATCH', headers: min, body: { percent: s.prev_percent, video: s.prev_video || '' } });
      }
    }
  }
  const back = { status: 'pending', reviewed_by: null };
  try { await rest(`submissions?id=eq.${+x.id}`, { method: 'PATCH', headers: min, body: { ...back, applied_level_id: null, applied_player: null, applied: false, prev_percent: null, prev_video: null } }); }
  catch { await rest(`submissions?id=eq.${+x.id}`, { method: 'PATCH', headers: min, body: back }); }
  inv(); return { ok: true };
});
const revertSimple = (table, from, to) => A(async x => { // devuelve un envío o ticket a su estado anterior
  const [r] = await rest(`${table}?select=status&id=eq.${+x.id}`);
  if (!r) throw new Error('No encontrado.');
  const body = to(r.status);
  if (!body) throw new Error(from);
  await rest(`${table}?id=eq.${+x.id}`, { method: 'PATCH', headers: min, body }); inv(); return { ok: true };
});
// Retirar algo que envió el propio jugador (solo mientras siga pendiente)
const withdraw = (table, owner, extra, msg) => async x => {
  need();
  const adminDel = table === 'level_submissions' && me.role === 'admin';
  const d = await rest(`${table}?id=eq.${+x.id}${adminDel ? '' : `&${owner}=eq.${me.id}${extra}`}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
  if (!d || !d.length) throw new Error(msg);
  inv(); return { ok: true };
};
const created = d => ({ ok: true, id: Array.isArray(d) ? d[0]?.id : undefined }); // devuelve el id de lo creado (para "Deshacer")
const rep = { Prefer: 'return=representation' };
const hist = (table, q, order) => rest(`${table}?select=*,profiles!${table === 'reports' ? 'reporter_id' : 'user_id'}(username)&${q}&order=${order || 'reviewed_at.desc.nullslast,created_at.desc'}&limit=40`)
  .catch(() => rest(`${table}?select=*,profiles!${table === 'reports' ? 'reporter_id' : 'user_id'}(username)&${q}&order=created_at.desc&limit=40`));

const H = {
  'GET me': () => me,
  // --- Mensajes privados ---
  'GET dms': async x => x.id === 'unread' ? H['GET dmsunread']() : !me ? [] : (await rest(`dms?select=*,sender:profiles!sender_id(username,avatar_url),recipient:profiles!recipient_id(username,avatar_url)&or=(${me.role === 'admin'
    ? `sender_id.eq.${me.id},recipient_id.eq.${me.id},to_admins.is.true,from_admins.is.true` : `sender_id.eq.${me.id},recipient_id.eq.${me.id}`})&order=created_at.desc&limit=800`)).reverse(),
  'GET dmsunread': async () => { // mensajes sin leer: los míos y, si soy admin, los de la bandeja de admins
    if (!me) return { mine: 0, team: 0, total: 0 };
    const [a, b] = await Promise.all([rest(`dms?select=id&recipient_id=eq.${me.id}&read_at=is.null&limit=100`),
      me.role === 'admin' ? rest(`dms?select=id&to_admins=is.true&sender_id=neq.${me.id}&read_at=is.null&limit=100`) : []]);
    return { mine: a.length, team: b.length, total: a.length + b.length };
  },
  'POST dms': async x => {
    need(); const body = String(x.body.body || '').trim().slice(0, 1000), b = x.body;
    if (!body) throw new Error('Escribe un mensaje.');
    const row = b.to === 'admins' ? { sender_id: me.id, to_admins: true, body }
      : { sender_id: me.id, recipient_id: b.uid, body, ...(b.team && me.role === 'admin' ? { from_admins: true } : {}) };
    if (row.recipient_id === me.id) throw new Error('No puedes enviarte mensajes a ti mismo.');
    const [d] = await rest('dms', { method: 'POST', headers: rep, body: row }); return d;
  },
  'PUT dms': x => x.body.ids?.length ? rest(`dms?id=in.(${x.body.ids.map(Number).join(',')})&read_at=is.null`, { method: 'PATCH', headers: min, body: { read_at: new Date().toISOString() } }) : null,
  'DELETE dms': async x => { need(); const d = await rest(`dms?id=eq.${+x.id}&sender_id=eq.${me.id}`, { method: 'DELETE', headers: rep }); if (!d?.length) throw new Error('No se pudo eliminar el mensaje.'); return { ok: true }; },
  'GET users': async x => { const [u] = await rest(`profiles?select=id,username,avatar_url&username_lc=eq.${enc(x.key)}`); if (!u) throw new Error('No existe ningún usuario con ese nombre.'); return u; },
  'GET levels': async () => { // todos los niveles de la lista única, con su puesto
    const db = await loadDB(), rank = unifiedRank(db.levels), mm = moonMap(db.levels);
    return db.levels.map(l => {
      return { ...lv(l), difficulty: l.difficulty || '', position: rank.get(l.id), points: points(l.score_pos), moons: mm.get(l.id) || 0, gddl: gddlOf(l, db.gtags),
        victors: db.records.filter(r => r.level_id === l.id).map(r => ({ id: r.id, user: r.player, video: r.video || '', percent: r.percent, avatar: r.avatar_url || '' })).sort((a, b) => b.percent - a.percent) };
    });
  },
  'GET leaderboard': async () => { // con puntos arriba; después todos los demás perfiles (sin puntos), por orden alfabético
    const db = await loadDB(), top = ranked(db).map(({ progress, ...p }) => ({ ...p, levels: p.levels.length, hardest: hardest(p.levels) })), seen = new Set(top.map(p => norm(p.name))), rest_ = {};
    board(db).forEach(p => { const k = norm(p.name); if (!seen.has(k)) rest_[k] = { name: p.name, avatar: p.avatar, title: p.title, points: 0, rank: null, levels: p.levels.length, hardest: hardest(p.levels), off: true }; });
    const prs = await rest('profiles?select=username,avatar_url&needs_setup=is.false&order=username.asc&limit=2000').catch(() => rest('profiles?select=username,avatar_url&order=username.asc&limit=2000'));
    prs.forEach(p => { const k = norm(p.username); if (seen.has(k)) return; rest_[k] = { ...(rest_[k] || { points: 0, rank: null, levels: 0, off: true }), name: p.username, avatar: p.avatar_url || rest_[k]?.avatar || '' }; });
    return [...top, ...Object.values(rest_).sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }))];
  },
  'GET moons': async () => moonRanked(await loadDB()).map(({ progress, levels, ...p }) => { const ml = levels.filter(x => x.moons > 0); return { ...p, levels: ml.length, hardest: hardest(ml) }; }),
  'GET search': async x => { // busca perfiles aunque no tengan puntos
    const q = x.key.replace(/[*%_,()\\]/g, '');
    if (!q) return [];
    const db = await loadDB(), lead = ranked(db), out = {};
    (await rest(`profiles?select=username,username_lc,avatar_url&username_lc=like.*${enc(q)}*&needs_setup=is.false&order=username.asc&limit=30`).catch(() => rest(`profiles?select=username,username_lc,avatar_url&username_lc=like.*${enc(q)}*&order=username.asc&limit=30`))).forEach(p => { out[p.username_lc] = { name: p.username, avatar: p.avatar_url || '', points: 0, rank: null, levels: 0 }; });
    board(db).filter(p => norm(p.name).includes(q)).forEach(p => { const k = norm(p.name), r = lead.findIndex(l => norm(l.name) === k);
      out[k] = { name: out[k]?.name || p.name, avatar: out[k]?.avatar || p.avatar, points: p.points, rank: r < 0 ? null : r + 1, levels: p.levels.length, title: p.title, hardest: hardest(p.levels) }; });
    return Object.values(out).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).slice(0, 30);
  },
  'GET players': async x => {
    const db = await loadDB(), full = board(db), i = full.findIndex(p => norm(p.name) === x.key), r = ranked(db).findIndex(p => norm(p.name) === x.key);
    const [pr] = await rest(`profiles?select=id,username,avatar_url,bio,links,frame&username_lc=eq.${enc(x.key)}`)
      .catch(() => rest(`profiles?select=id,username,avatar_url,bio,links&username_lc=eq.${enc(x.key)}`)); // por si aún no se ejecutó la migración 12
    if (i < 0 && !pr) throw new Error('Jugador no encontrado.');
    const m = db.meta.find(q => q.key === x.key), ad = pr && db.admins.find(a => a.user_id === pr.id);
    const p = full[i] || { name: x.name, avatar: '', levelPts: 0, moons: 0, title: m?.title || '', points: 0, levels: [], progress: [] };
    const fol = pr ? await rest(`follows?select=follower_id&followed_id=eq.${pr.id}&limit=1000`) : [], fing = pr ? await rest(`follows?select=followed_id&follower_id=eq.${pr.id}&limit=1000`) : [];
    return { ...p, pid: pr?.id || null, followers: fol.length, following: fing.length, iFollow: !!me && fol.some(f => f.follower_id === me.id), published: pr ? await rest(`level_submissions?select=id,name,creator,difficulty,video&user_id=eq.${pr.id}&status=eq.accepted&order=approved_at.desc`) : [], name: pr?.username || p.name, avatar: pr?.avatar_url || p.avatar, rank: r < 0 ? null : r + 1, role: ad ? 'admin' : pr ? 'user' : null, owner: !!ad?.is_owner, profile: { bio: pr?.bio || '', links: pr?.links || {}, frame: pr?.frame || '' } };
  },
  'POST logout': async () => { const t = S?.access_token; store.removeItem('sb'); S = null; if (t) authApi('logout?scope=local', null, { token: t }).catch(() => {}); return { ok: true }; },
  'POST setup': async x => { need(); const nm = await rest('rpc/complete_profile', { method: 'POST', body: { p_username: x.body.username } }); inv(); return { username: nm }; },
  'POST avatar': async x => { // sube la foto (ya recortada) a Storage y la pone en el perfil
    need(); const blob = x.body.blob, ext = blob.type === 'image/webp' ? 'webp' : 'jpg', path = `${me.id}/avatar.${ext}`;
    let r;
    try { r = await fetch(`${SB}/storage/v1/object/avatars/${path}`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${await token()}`, 'x-upsert': 'true', 'Content-Type': blob.type }, body: blob }); }
    catch { throw new Error('No se pudo subir la foto. Revisa tu internet.'); }
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(/size/i.test(d.message || '') ? 'La foto pesa demasiado.' : 'No se pudo subir la foto: ' + (d.message || r.status)); }
    const url = `${SB}/storage/v1/object/public/avatars/${path}?v=${Date.now()}`;
    await rest(`profiles?id=eq.${me.id}`, { method: 'PATCH', headers: min, body: { avatar_url: url } }); me.avatar = url; inv(); return { url };
  },
  'PUT profile': async x => {
    need(); const b = x.body, patch = {};
    if (b.bio !== undefined) patch.bio = String(b.bio).slice(0, 300);
    if (b.frame !== undefined) { if (b.frame && !FRAMES[b.frame]) throw new Error('Marco no válido.'); patch.frame = b.frame || null; }
    if (b.links) { patch.links = {}; for (const k of Object.keys(socials)) { const v = String(b.links[k] || '').trim(); if (!v) continue; if (!/^https:\/\/\S{3,200}$/.test(v)) throw new Error(`El enlace de ${socials[k]} debe empezar por https://`); patch.links[k] = v; } }
    await rest(`profiles?id=eq.${me.id}`, { method: 'PATCH', headers: min, body: patch }); inv(); return { ok: true };
  },
  // --- Envíos de récords ---
  'POST submissions': async x => {
    need(); const level = String(x.body.level || '').trim().slice(0, 60), video = String(x.body.video || '').trim();
    if (!level) throw new Error('Escribe el nombre del nivel.');
    if (!/^https?:\/\//.test(video)) throw new Error('Añade un enlace de vídeo válido (https://...).');
    const percent = Math.round(+(x.body.percent ?? 100));
    if (!(percent >= 1 && percent <= 100)) throw new Error('El porcentaje debe estar entre 1 y 100.');
    if (percent <= 60) throw new Error('Los progresos deben ser superiores al 60 % (regla 3).');
    return created(await rest('submissions', { method: 'POST', headers: rep, body: { user_id: me.id, percent, level_name: level, video: video.slice(0, 300), notes: String(x.body.notes || '').slice(0, 300) } }));
  },
  'GET submissions': x => !me ? [] : x.id === 'pending' ? rest('submissions?select=*,profiles!user_id(username,avatar_url)&status=eq.pending&order=created_at.asc') : rest(`submissions?select=*&user_id=eq.${me.id}&order=created_at.desc&limit=30`),
  'PUT submissions': review('submissions', true),
  'DELETE submissions': withdraw('submissions', 'user_id', '&status=eq.pending', 'Ya no se puede retirar: un admin ya revisó este récord.'),
  'PUT submissions/revert': revertRecord,
  // --- Envíos de niveles ---
  'POST lvsubs': async x => {
    need(); const b = x.body, name = String(b.name || '').trim().slice(0, 60), creator = String(b.creator || '').trim().slice(0, 60), gd = String(b.gdId || '').trim(), video = String(b.video || '').trim();
    if (!name || !creator) throw new Error('Escribe el nombre y el creador del nivel.');
    if (!/^\d{1,12}$/.test(gd)) throw new Error('El ID del nivel debe ser numérico.');
    if (video && !/^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//.test(video)) throw new Error('El vídeo debe ser un enlace de YouTube.');
    return created(await rest('level_submissions', { method: 'POST', headers: rep, body: { user_id: me.id, name, creator, gd_id: gd, video, difficulty: b.difficulty } }));
  },
  'GET lvsubs': x => x.id === 'accepted' ? rest('level_submissions?select=*,profiles!user_id(username)&status=eq.accepted&order=pinned_at.desc.nullslast,approved_at.desc&limit=200')
      .catch(() => rest('level_submissions?select=*,profiles!user_id(username)&status=eq.accepted&order=approved_at.desc&limit=200')) // por si aún no se ejecutó la migración 9
    : !me ? [] : x.id === 'pending' ? rest('level_submissions?select=*,profiles!user_id(username,avatar_url)&status=eq.pending&order=created_at.asc')
    : rest(`level_submissions?select=*&user_id=eq.${me.id}&order=created_at.desc&limit=20`),
  'PUT lvsubs': review('level_submissions', false),
  'PUT lvsubs/pin': A(x => rest(`level_submissions?id=eq.${+x.id}`, { method: 'PATCH', headers: min, body: { pinned_at: x.body.on ? new Date().toISOString() : null } })), // fijar / desfijar
  'GET favs': async () => me ? (await rest(`level_favorites?select=level_id&user_id=eq.${me.id}`)).map(f => f.level_id) : [],
  'POST favs': async x => {
    need();
    if (x.body.on) await rest('level_favorites?on_conflict=level_id,user_id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: { level_id: +x.id, user_id: me.id } });
    else await rest(`level_favorites?level_id=eq.${+x.id}&user_id=eq.${me.id}`, { method: 'DELETE' });
    return { ok: true };
  },
  'DELETE lvsubs': withdraw('level_submissions', 'user_id', '&status=eq.pending', 'Ya no se puede retirar: un admin ya revisó este nivel.'), // los admins pueden quitar cualquiera
  'PUT lvsubs/revert': revertSimple('level_submissions', 'Este nivel ya está pendiente.', st => st === 'pending' ? null : { status: 'pending', reviewed_by: null, approved_at: null, pinned_at: null }),
  // --- Sugerencias de niveles para la lista ---
  'POST suggest': async x => {
    need(); const b = x.body, name = String(b.name || '').trim().slice(0, 60), creator = String(b.creator || '').trim().slice(0, 60), gd = String(b.gdId || '').trim(), video = String(b.video || '').trim();
    if (!name || !creator) throw new Error('Escribe el nombre y el creador del nivel.');
    if (!/^\d{1,12}$/.test(gd)) throw new Error('El ID del nivel debe ser numérico.');
    if (!/^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//.test(video)) throw new Error('Añade el showcase: un enlace de YouTube.');
    if (!DEMONS.includes(b.difficulty)) throw new Error('La dificultad debe estar entre Easy Demon y Extreme Demon.');
    return created(await rest('level_suggestions', { method: 'POST', headers: rep, body: { user_id: me.id, name, creator, gd_id: gd, video: video.slice(0, 300), difficulty: b.difficulty, to_main: true, to_plus: false } }));
  },
  'GET suggest': x => !me ? [] : (x.id === 'pending' ? rest('level_suggestions?select=*,profiles!user_id(username,avatar_url)&status=eq.pending&order=created_at.asc')
    : rest(`level_suggestions?select=*&user_id=eq.${me.id}&order=created_at.desc&limit=20`)).catch(() => []), // [] si aún no se ejecutó la migración 17
  'PUT suggest': review('level_suggestions', false),
  'DELETE suggest': withdraw('level_suggestions', 'user_id', '&status=eq.pending', 'Ya no se puede retirar: un admin ya revisó esta sugerencia.'),
  'PUT suggest/revert': revertSimple('level_suggestions', 'Esta sugerencia ya está pendiente.', st => st === 'pending' ? null : { status: 'pending', reviewed_by: null }),
  // --- Notificaciones y baneos ---
  'GET notifications': () => me ? rest('notifications?select=*&order=created_at.desc&limit=30') : [],
  'PUT notifications': () => rest(`notifications?user_id=eq.${me.id}&is_read=eq.false`, { method: 'PATCH', headers: min, body: { is_read: true } }),
  'GET bans': x => !me ? [] : x.id === 'mine' ? rest(`bans?select=*&user_id=eq.${me.id}&lifted_at=is.null&order=created_at.desc`)
    : rest('bans?select=*,profiles!user_id(username)&lifted_at=is.null&order=created_at.desc'),
  'POST bans': A(async x => {
    const { username = '', hours = 0, reason = '' } = x.body, [p] = await rest(`profiles?select=id&username_lc=eq.${enc(norm(username))}`);
    if (!p) throw new Error('No existe ningún usuario con ese nombre.');
    if (!reason.trim()) throw new Error('Escribe la razón del baneo.');
    return created(await rest('bans', { method: 'POST', headers: rep, body: { user_id: p.id, reason: reason.trim().slice(0, 300), ends_at: hours ? new Date(Date.now() + hours * 3600e3).toISOString() : null, banned_by: me.id } }));
  }),
  'PUT bans': A(x => rest(`bans?id=eq.${x.id}`, { method: 'PATCH', headers: min, body: { lifted_at: new Date().toISOString() } })),
  'PUT bans/restore': A(x => rest(`bans?id=eq.${+x.id}`, { method: 'PATCH', headers: min, body: { lifted_at: null } })), // deshace "Quitar baneo"
  'GET history': A(async () => { // lo último que revisaron los admins, para poder revertirlo
    const [recs, lvls, reps, msgs, bans, sugs] = await Promise.all([hist('submissions', 'status=in.(accepted,rejected)'), hist('level_submissions', 'status=in.(accepted,rejected)'),
      hist('reports', 'status=in.(resolved,dismissed)'), hist('messages', 'status=in.(read,closed)'), hist('bans', 'lifted_at=not.is.null', 'lifted_at.desc'),
      hist('level_suggestions', 'status=in.(accepted,rejected)').catch(() => [])]);
    return { recs, lvls, reps, msgs, bans, sugs };
  }),
  'PUT admins': async x => { await rest('rpc/set_admin', { method: 'POST', body: { p_username: x.body.username, p_make: !!x.body.make } }); inv(); return { ok: true }; },
  // --- Lista de demons (admins) ---
  'POST levels': A(async x => {
    const { name, creator = '', gdId = '', video = '', position, difficulty = null, aredlPos = null } = x.body;
    if (!name) throw new Error('El nombre es obligatorio.'); chkVideo(video);
    if (difficulty && !DEMONS.includes(difficulty)) throw new Error('La dificultad de la Lista debe estar entre Easy Demon y Extreme Demon.');
    let diff = difficulty || null, ap = +aredlPos > 0 ? +aredlPos : null;
    if (!diff) { // sin dificultad: si está en la AREDL es Extreme Demon; si no, Insane Demon (si la AREDL no responde, se queda vacío)
      try { const h = await Promise.race([aredlFind(name, gdId), new Promise((_, no) => setTimeout(no, 6000))]); diff = h ? 'Extreme Demon' : 'Insane Demon'; if (h) ap = h.position; } catch {}
    }
    // alta atómica en el servidor: inserta y reordena en una sola transacción (create_level_at)
    const newId = await rest('rpc/create_level_at', { method: 'POST', body: { p_name: name, p_creator: creator, p_gd_id: String(gdId).replace(/\D/g, ''), p_video: video, p_plus: false, p_difficulty: diff, p_aredl_pos: diff === 'Extreme Demon' && ap ? ap : null, p_position: parseInt(position) || null } });
    inv();
    try { await rest('rpc/announce_level', { method: 'POST', body: { p_id: newId } }); } catch {} // anuncio en Discord (si está configurado)
    inv(); return { ok: true, id: newId };
  }),
  'POST communitylevels': A(async x => { // añade directamente un nivel a Community Levels
    const b = clv(x.body); let uid = me.id;
    if (norm(b.by)) { const [p] = await rest(`profiles?select=id&username_lc=eq.${enc(norm(b.by))}`); if (!p) throw new Error('No existe ningún perfil con ese nombre en "Enviado por".'); uid = p.id; }
    await rest('level_submissions', { method: 'POST', headers: min, body: { user_id: uid, name: b.name, creator: b.creator, gd_id: b.gd, video: b.video, difficulty: b.difficulty, status: 'accepted', reviewed_by: me.id, approved_at: new Date().toISOString() } });
    return { ok: true };
  }),
  'PUT communitylevels': A(async x => { const b = clv(x.body); await rest(`level_submissions?id=eq.${x.id}`, { method: 'PATCH', headers: min, body: { name: b.name, creator: b.creator, gd_id: b.gd, video: b.video, difficulty: b.difficulty } }); return { ok: true }; }),
  'PUT levels': A(async x => {
    const b = x.body, name = String(b.name || '').trim().slice(0, 60), video = String(b.video || '').trim();
    if (!name) throw new Error('El nombre es obligatorio.'); chkVideo(video);
    const cur = (await loadDB()).levels.find(l => String(l.id) === String(x.id)), patch = { name, creator: String(b.creator || '').trim().slice(0, 60), gd_id: String(b.gdId || '').replace(/\D/g, '').slice(0, 12), video };
    if (b.difficulty !== undefined && cur) { // opcional (de Easy Demon a Extreme Demon)
      if (b.difficulty && !DEMONS.includes(b.difficulty)) throw new Error('Dificultad no válida para esta lista.');
      patch.difficulty = b.difficulty || null; if (patch.difficulty !== 'Extreme Demon') patch.aredl_pos = null;
    }
    await rest(`levels?id=eq.${x.id}`, { method: 'PATCH', headers: min, body: patch });
    inv(); return { ok: true };
  }),
  'PUT levels/aredl': A(async x => { // dificultad según la AREDL: Extreme Demon (con su puesto) si está en la AREDL; si no, Insane Demon
    const items = (x.body.items || []).filter(i => +i.id > 0 && ['Extreme Demon', 'Insane Demon'].includes(i.difficulty)).slice(0, 500); // Easy, Medium y Hard Demon no se tocan
    for (const i of items) await rest(`levels?id=eq.${+i.id}&plus=eq.false`, { method: 'PATCH', headers: min, body: { difficulty: i.difficulty, aredl_pos: i.difficulty === 'Extreme Demon' && +i.aredlPos > 0 ? +i.aredlPos : null } });
    inv(); return { ok: true, n: items.length };
  }),
  // --- Reportes y mensajes a los admins ---
  'POST reports': async x => {
    need(); const b = x.body, name = String(b.name || '').trim().slice(0, 40), details = String(b.details || '').trim().slice(0, 1000), evidence = String(b.evidence || '').trim().slice(0, 300);
    if (!name) throw new Error('Escribe el nombre del usuario.');
    if (norm(name) === norm(me.username)) throw new Error('No puedes reportarte a ti mismo.');
    if (!REASONS.includes(b.reason)) throw new Error('Elige la infracción.');
    if (details.length < 5) throw new Error('Explica brevemente qué pasó (mínimo 5 caracteres).');
    if (evidence && !/^https?:\/\//.test(evidence)) throw new Error('La evidencia debe ser un enlace que empiece por https://');
    return created(await rest('reports', { method: 'POST', headers: rep, body: { reporter_id: me.id, reported_name: name, reason: b.reason, details, evidence } }));
  },
  'GET reports': x => !me ? [] : x.id === 'pending' ? rest('reports?select=*,profiles!reporter_id(username)&status=eq.pending&order=created_at.asc&limit=100')
    : rest(`reports?select=*&reporter_id=eq.${me.id}&order=created_at.desc&limit=20`),
  'DELETE reports': withdraw('reports', 'reporter_id', '&status=eq.pending', 'Ya no se puede retirar: los admins ya revisaron este reporte.'),
  'PUT reports/revert': revertSimple('reports', 'Este reporte ya está pendiente.', st => st === 'pending' ? null : { status: 'pending', admin_note: null, reviewed_by: null }),
  'PUT reports': A(async x => {
    if (!['resolved', 'dismissed'].includes(x.body.action)) throw new Error('Acción no válida.');
    await rest(`reports?id=eq.${x.id}`, { method: 'PATCH', headers: min, body: { status: x.body.action, admin_note: String(x.body.note || '').trim().slice(0, 500) || null, reviewed_by: me.id } }); return { ok: true };
  }),
  'POST messages': async x => {
    need(); const subject = String(x.body.subject || '').trim().slice(0, 80), body = String(x.body.body || '').trim().slice(0, 2000);
    if (!subject) throw new Error('Escribe el asunto.');
    if (body.length < 5) throw new Error('Escribe tu mensaje (mínimo 5 caracteres).');
    return created(await rest('messages', { method: 'POST', headers: rep, body: { user_id: me.id, subject, body } }));
  },
  'GET messages': x => !me ? [] : x.id === 'inbox' ? rest('messages?select=*,profiles!user_id(username)&status=in.(unread,read)&order=created_at.asc&limit=100')
    : rest(`messages?select=*&user_id=eq.${me.id}&order=created_at.desc&limit=20`),
  'DELETE messages': withdraw('messages', 'user_id', '&status=neq.closed', 'Ya no se puede retirar: los admins ya respondieron o archivaron este mensaje.'),
  'PUT messages/revert': revertSimple('messages', 'Este mensaje ya está sin leer.', st => st === 'unread' ? null : st === 'read' ? { status: 'unread', reviewed_by: null } : { status: 'read', reply: null }),
  'PUT messages': A(async x => {
    const a = x.body.action, reply = String(x.body.reply || '').trim().slice(0, 1000);
    const body = a === 'read' ? { status: 'read' } : a === 'close' ? { status: 'closed' } : a === 'reply' && reply ? { status: 'closed', reply } : null;
    if (!body) throw new Error('Escribe la respuesta primero.');
    await rest(`messages?id=eq.${x.id}`, { method: 'PATCH', headers: min, body: { ...body, reviewed_by: me.id } }); return { ok: true };
  }),
  'POST follow': async x => {
    need();
    if (x.body.on) await rest('follows?on_conflict=follower_id,followed_id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: { follower_id: me.id, followed_id: x.id } });
    else await rest(`follows?follower_id=eq.${me.id}&followed_id=eq.${enc(x.id)}`, { method: 'DELETE' });
    return { ok: true };
  },
  'GET votes': async () => {
    const [c, m] = await Promise.all([rest('level_vote_counts?select=*'), me ? rest(`level_votes?select=level_id,vote&user_id=eq.${me.id}`) : []]), counts = {}, mine = {};
    c.forEach(r => { counts[r.level_id] = { l: +r.likes, d: +r.dislikes }; }); m.forEach(r => { mine[r.level_id] = r.vote; });
    return { counts, mine };
  },
  'POST votes': async x => {
    need(); const v = +x.body.vote;
    if (![1, -1, 0].includes(v)) throw new Error('Voto no válido.');
    if (v === 0) await rest(`level_votes?level_id=eq.${+x.id}&user_id=eq.${me.id}`, { method: 'DELETE' });
    else await rest('level_votes?on_conflict=level_id,user_id', { method: 'POST', headers: up, body: { level_id: +x.id, user_id: me.id, vote: v } });
    return { ok: true };
  },
  'PUT levels/move': A(async x => {
    // movimiento atómico en el servidor (move_level_at); puestos en la numeración unificada
    const r = await rest('rpc/move_level_at', { method: 'POST', body: { p_id: +x.id, p_position: parseInt(x.body.position) || 1 } });
    inv();
    if (r.changed && x.body.announce) { try { await rest('rpc/announce_move', { method: 'POST', body: { p_id: +x.id, p_from: r.from } }); } catch {} } // aviso en Discord (si está configurado)
    inv(); return { ok: true, from: r.from, to: r.to };
  }),
  'DELETE levels': A(async x => { await rest(`levels?id=eq.${x.id}`, { method: 'DELETE' }); inv(); return { ok: true }; }),
  'POST levels/victors': A(async x => {
    const player = String(x.body.user || '').trim().slice(0, 30), percent = Math.round(+x.body.percent), video = String(x.body.video || '').trim().slice(0, 300);
    if (!player) throw new Error('Escribe el nombre del jugador.');
    if (!(percent >= 1 && percent <= 100)) throw new Error('El porcentaje debe estar entre 1 y 100.'); chkVideo(video);
    await rest('records?on_conflict=level_id,player_lc', { method: 'POST', headers: up, body: { level_id: +x.id, player, percent, video } }); inv(); return { ok: true };
  }),
  'PUT records': A(async x => {
    const b = x.body, player = String(b.user || '').trim().slice(0, 30), percent = Math.round(+b.percent), video = String(b.video || '').trim().slice(0, 300);
    if (!player) throw new Error('Escribe el nombre del jugador.');
    if (!(percent >= 1 && percent <= 100)) throw new Error('El porcentaje debe estar entre 1 y 100.'); chkVideo(video);
    try { await rest(`records?id=eq.${x.id}`, { method: 'PATCH', headers: min, body: { player, level_id: +b.levelId, percent, video } }); }
    catch (e) { throw new Error(/igual/.test(e.message) ? 'Ese jugador ya tiene este nivel registrado.' : e.message); }
    inv(); return { ok: true };
  }),
  'DELETE records': A(async x => { await rest(`records?id=eq.${x.id}`, { method: 'DELETE' }); inv(); return { ok: true }; }),
  'PUT players/admin': A(async x => {
    await rest('player_meta?on_conflict=key', { method: 'POST', headers: up, body: { key: x.key, name: x.name, title: String(x.body.title || '').trim().slice(0, 30) } }); inv(); return { ok: true };
  })
};
const api = async (url, method = 'GET', body = {}) => {
  const [, a, b, c] = url.split('?')[0].split('/'), name = decodeURIComponent(b || '');
  const h = H[`${method} ${a}${c ? '/' + c : ''}`];
  if (!h) throw new Error('Acción no disponible.');
  return h({ id: b, name, key: norm(name), body });
};
// <<SB-END>>

// ===== Opciones (engranaje): fondo, partículas, tema y avisos =====
const opt = (k, d = '') => { const v = store.getItem('opt_' + k); return v === null ? d : v; };
const setOpt = (k, v) => store.setItem('opt_' + k, v);
const PARTS = { none: 0, low: 4, medium: 10, high: 24 }; // cantidad de partículas de fondo
function buildParticles() {
  const bg = document.querySelector('.bg'); if (!bg) return;
  bg.querySelectorAll('i').forEach(i => i.remove());
  const n = PARTS[opt('particles', 'medium')] ?? PARTS.medium, cols = ['var(--cyan)', 'var(--gold)'];
  for (let k = 0; k < n; k++) {
    const i = document.createElement('i');
    i.style.cssText = `--l:${Math.round(Math.random() * 96)}%;--s:${8 + Math.round(Math.random() * 8)}px;--d:${(Math.random() * 12).toFixed(1)}s;--t:${(15 + Math.random() * 9).toFixed(1)}s;--c:${cols[k % 2]}`;
    bg.append(i);
  }
}
function applyOpts() {
  document.documentElement.setAttribute('data-theme', opt('theme', 'dark'));
  document.body.classList.toggle('nobg', opt('hidebg') === '1');
  document.body.classList.toggle('swapbg', opt('swapbg') === '1');
}
function initOpts() {
  const box = $('#opts'); if (!box) return;
  const btn = box.querySelector('.gear'), panel = box.querySelector('.optpanel');
  const sync = () => {
    box.querySelector('#o-bg').checked = opt('hidebg') === '1'; box.querySelector('#o-sw').checked = opt('swapbg') === '1'; box.querySelector('#o-fw').checked = opt('ignorefw') === '1';
    box.querySelectorAll('[data-th]').forEach(b => b.classList.toggle('on', b.dataset.th === opt('theme', 'dark')));
    box.querySelectorAll('[data-pt]').forEach(b => b.classList.toggle('on', b.dataset.pt === opt('particles', 'medium')));
  };
  btn.onclick = e => { e.stopPropagation(); panel.hidden = !panel.hidden; btn.setAttribute('aria-expanded', String(!panel.hidden)); };
  box.querySelector('#o-bg').onchange = e => { setOpt('hidebg', e.target.checked ? '1' : '0'); applyOpts(); };
  box.querySelector('#o-sw').onchange = e => { setOpt('swapbg', e.target.checked ? '1' : '0'); applyOpts(); };
  box.querySelector('#o-fw').onchange = e => { setOpt('ignorefw', e.target.checked ? '1' : '0'); refreshBell(); };
  box.querySelectorAll('[data-th]').forEach(b => b.onclick = () => { setOpt('theme', b.dataset.th); applyOpts(); sync(); });
  box.querySelectorAll('[data-pt]').forEach(b => b.onclick = () => { setOpt('particles', b.dataset.pt); buildParticles(); sync(); });
  document.addEventListener('click', e => { if (!e.target.closest('#opts')) panel.hidden = true; });
  sync();
}
try { applyOpts(); buildParticles(); initOpts(); } catch {}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ytId = u => (String(u).match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/) || [])[1];
const thumb = l => ytId(l.video) ? `style="background-image:url(https://img.youtube.com/vi/${ytId(l.video)}/mqdefault.jpg)"` : '';
const status = { pending: 'Pendiente', approved: 'Aprobado', accepted: 'Aceptado', rejected: 'Rechazado' };
const dcTag = x => x?.source === 'discord' ? ' <span class="tag discord" title="Enviado con el bot de Discord">Discord</span>' : '';
const stTag = s => `<span class="tag ${s === 'accepted' ? 'approved' : s}">${status[s] || s}</span>`;
const dcls = d => 'd-' + norm(d).trim().replace(/\s+/g, '-'); // medalla y color de la etiqueta según la dificultad (d-easy, d-easy-demon…)
// ===== AREDL (All Rated Extreme Demons List): auto-fill de extreme demons =====
// La AREDL ordena todos los extreme demons del más difícil (#1) al más fácil. Solo se usa con extreme demons.
const AREDL_API = 'https://api.aredl.net/v2/api/aredl';
let AREDL_P = null; // la lista se descarga una sola vez por visita
const aKey = s => norm(s).replace(/[^a-z0-9]/g, '');
const aredlAll = () => AREDL_P ||= fetch(`${AREDL_API}/levels`).then(r => { if (!r.ok) throw new Error(); return r.json(); })
  .then(j => { if (!Array.isArray(j)) throw new Error(); return j; })
  .catch(() => { AREDL_P = null; throw new Error('No se pudo conectar con la AREDL. Inténtalo de nuevo en un momento.'); });
// Busca un nivel: primero por ID de Geometry Dash y, si no coincide, por nombre.
// Ojo: en la AREDL algunos niveles salen dos veces con el mismo ID (versión Solo y versión 2P); entonces decide el nombre.
const aredlMatch = (L, name, gd) => {
  if (gd) {
    const c = L.filter(x => String(x.level_id) === String(gd));
    if (c.length === 1) return c[0];
    if (c.length > 1) return c.find(x => aKey(x.name) === aKey(name)) || c.find(x => !!x.two_player === /2p/i.test(name || '')) || c[0];
  }
  return name ? L.find(x => aKey(x.name) === aKey(name)) || null : null;
};
const aredlFind = async (name, gd) => { const L = await aredlAll(), q = String(name || '').trim(); return /^\d{3,12}$/.test(q) ? aredlMatch(L, '', q) : aredlMatch(L, q, gd); };
const aredlInfo = async hit => { // creador (publisher), vídeo showcase (verificación) y verifier
  const d = await fetch(`${AREDL_API}/levels/${hit.id}`).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  const v = (d.verifications || []).find(x => x.video_url && !x.hide_video);
  return { name: hit.name, gdId: String(hit.level_id || ''), aredl: hit.position, legacy: hit.status === 'Legacy', creator: d.publisher?.global_name || '', video: v?.video_url || '', verifier: v?.submitted_by?.global_name || '' };
};
// Posición en nuestra Lista: compara con TODOS los niveles de la Lista que están en la AREDL y elige el hueco
// que menos rompe su orden (cuenta los más fáciles que quedarían encima y los más difíciles que quedarían debajo).
// Así, si la Lista no sigue la AREDL al pie de la letra, un nivel fuera de orden no arrastra a los demás.
const aredlSpot = async (aredlPos, main) => {
  const L = await aredlAll(), ps = main.map(l => aredlMatch(L, l.name, l.gdId)?.position ?? null);
  let easierAbove = 0, harderBelow = ps.filter(p => p != null && p < aredlPos).length, best = 0, bestCost = Infinity;
  for (let k = 0; k <= main.length; k++) {
    const cost = easierAbove + harderBelow; if (cost < bestCost) { bestCost = cost; best = k; }
    const p = ps[k]; if (p != null) { if (p > aredlPos) easierAbove++; else if (p < aredlPos) harderBelow--; }
  }
  const nb = i => main[i] ? { l: main[i], p: ps[i] } : null;
  return { position: best + 1, above: nb(best - 1), below: nb(best) };
};
const AREDL_ICON = '<svg class="aric" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M3 20h18v2H3zM5 18l2-9 5 4 5-4 2 9z"/><circle cx="12" cy="5" r="2.2" fill="currentColor"/></svg>';
// Qué hay que cambiar en la Lista: en la AREDL → Extreme Demon (y su puesto); fuera de la AREDL → Insane Demon.
// Si un admin puso a mano Easy, Medium, Hard o Insane Demon a un nivel que no está en la AREDL, se respeta.
const aredlPlan = (L, main) => main.map(l => {
  if (MOON_DIFFS.includes(l.difficulty)) return null; // Easy, Medium y Hard Demon: la AREDL nunca les cambia la dificultad
  const h = aredlMatch(L, l.name, l.gdId);
  if (h) return l.difficulty === 'Extreme Demon' && l.aredlPos === h.position ? null : { id: l.id, difficulty: 'Extreme Demon', aredlPos: h.position };
  return !l.difficulty || l.difficulty === 'Extreme Demon' ? { id: l.id, difficulty: 'Insane Demon', aredlPos: null } : null;
}).filter(Boolean);
const planMsg = items => { const e = items.filter(i => i.difficulty === 'Extreme Demon').length, n = items.length - e;
  return `${items.length} ${items.length === 1 ? 'nivel actualizado' : 'niveles actualizados'} con la AREDL${e ? ` · ${e} extreme ${e === 1 ? 'demon' : 'demons'}` : ''}${n ? ` · ${n} insane ${n === 1 ? 'demon' : 'demons'}` : ''}.`; };
let AUTO_AR = false; // la revisión automática se hace una vez por visita al panel
const isNew = l => l.added && Date.now() - new Date(l.added) < 7 * 864e5; // añadido hace menos de 7 días
// Fila de nivel: puesto, miniatura, nombre y puntos o lunas
const lvRow = l => { const vic = l.victors.filter(v => v.percent === 100).length, d = l.difficulty;
  return `<a class="row lrow${d ? ' hasface' : ''}" href="#/level/${l.id}" aria-label="#${l.position} ${esc(l.name)}${d ? ', ' + esc(d) : ''}"><div class="rank">#${l.position}</div><div class="thumb" ${thumb(l)}>${ytId(l.video) ? '' : '<span>Sin vídeo</span>'}</div>
  <div class="info"><h3>${esc(l.name)}${isNew(l) ? ' <span class="tag new">Nuevo</span>' : ''}</h3><small class="by">por ${esc(l.creator) || '—'}</small>
    <div class="lmeta"><span class="mi" title="Jugadores de la comunidad que lo completaron">${nic('players', 13)}${vic}<span class="lbl"> ${vic === 1 ? 'victor' : 'victors'}</span></span>${l.gdId ? `<span class="mi mid">ID ${esc(l.gdId)}</span>` : ''}${d === 'Extreme Demon' && l.aredlPos ? `<span class="mi aredl" title="Puesto en la AREDL">AREDL #${l.aredlPos}</span>` : ''}${d ? `<span class="mi dname ${dcls(d)}">${esc(d)}</span>` : ''}</div></div>
  <div class="pts">${l.moons ? `🌙 ${l.moons}` : `${l.points} pts`}</div>${d ? `<span class="lface ${dcls(d)}" aria-hidden="true"></span>` : ''}</a>`; };
// ===== Leaderboards (Puntos y Lunas): podio, filas con barra y hardest =====
const lbVal = (x, kind) => kind === 'moons' ? `🌙 ${x.moons}` : x.points > 0 ? `${x.points}<small> pts</small>` : '—';
const lbHard = x => x.hardest ? `<span class="lb-hard" title="Su nivel más difícil">${x.hardest.difficulty ? `<i class="lb-face ${dcls(x.hardest.difficulty)}" aria-hidden="true"></i>` : '🏆 '}#${x.hardest.position} ${esc(x.hardest.name)}</span>` : '';
const lbTitle = x => x.title ? ` <span class="tag title">${esc(x.title)}</span>` : '';
const lbStats = (p, kind) => { const on = kind === 'moons' ? p : p.filter(x => x.points > 0), tot = on.reduce((a, x) => a + (x.levels || 0), 0);
  return `<div class="lb-stats"><div><b>${on.length}</b><span>${on.length === 1 ? 'jugador' : 'jugadores'} ${kind === 'moons' ? 'con lunas' : 'con puntos'}</span></div><div><b>${tot}</b><span>${kind === 'moons' ? 'niveles con lunas completados' : 'niveles completados'}</span></div>${on[0] ? `<div class="lead"><b>${esc(on[0].name)}</b><span>va primero con ${kind === 'moons' ? `${on[0].moons} lunas` : `${on[0].points} pts`}</span></div>` : ''}</div>`; };
const lbRow = (x, kind, max, i = 0) => { const v = kind === 'moons' ? x.moons : x.points, pct = max > 0 && v > 0 ? Math.max(4, Math.round(v / max * 100)) : 0, r = x.rank;
  return `<li class="lb-row${x.off || !(v > 0) ? ' off' : ''}${r && r <= 3 ? ' m' + r : ''}" style="--i:${Math.min(i, 24)}"><a class="lb-a" href="${prof(x.name)}">
    <span class="lb-rank">${r ?? '—'}</span>${avatar(x)}<span class="lb-main"><span class="lb-name"><b>${esc(x.name)}</b>${lbTitle(x)}</span>
    <small class="lb-sub">${x.levels || 0} ${x.levels === 1 ? 'nivel' : 'niveles'}${lbHard(x) ? ' · ' + lbHard(x) : ''}</small>${pct ? `<span class="lb-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>` : ''}</span>
    <span class="lb-val">${lbVal(x, kind)}</span></a></li>`; };
// above: cuántos jugadores con puntos ya salen arriba (en el podio)
const lbList = (rows, kind, max, above = 0) => { rows = [...rows]; const on = rows.filter(x => (kind === 'moons' ? x.moons : x.points) > 0), off = rows.filter(x => !((kind === 'moons' ? x.moons : x.points) > 0));
  if (!rows.length) return '<div class="card empty">No se encontró ningún jugador.</div>';
  return `<ol class="lb">${on.map((x, i) => lbRow(x, kind, max, i)).join('')}${off.length ? `${on.length || above ? `<li class="sep">Sin ${kind === 'moons' ? 'lunas' : 'puntos'} todavía · ${off.length}</li>` : ''}${off.map((x, i) => lbRow(x, kind, max, on.length + i)).join('')}` : ''}</ol>`; };
const lbBoard = (p, kind) => { const on = kind === 'moons' ? p : p.filter(x => x.points > 0), max = on[0] ? (kind === 'moons' ? on[0].moons : on[0].points) : 0;
  if (!p.length) return `<div class="card empty">${kind === 'moons' ? 'Todavía no hay jugadores con lunas. ¡Completa un nivel Easy, Medium o Hard Demon para ser el primero!' : 'Todavía no hay jugadores.'}</div>`;
  const top = on.slice(0, 3), podium = top.length ? `<section class="podium n${top.length}" aria-label="Los 3 mejores">${[top[1], top[0], top[2]].filter(Boolean).map(x => `<a class="pod p${x.rank}" href="${prof(x.name)}" aria-label="Puesto ${x.rank}: ${esc(x.name)}">
      <span class="pod-medal" aria-hidden="true">${['🥇', '🥈', '🥉'][x.rank - 1]}</span>${x.rank === 1 ? '<span class="pod-crown" aria-hidden="true">👑</span>' : ''}${avatar(x)}
      <b class="pod-name">${esc(x.name)}</b>${x.title ? `<span class="tag title">${esc(x.title)}</span>` : ''}<span class="pod-val">${lbVal(x, kind)}</span>
      <small class="pod-sub">${x.levels} ${x.levels === 1 ? 'nivel' : 'niveles'}</small>${lbHard(x) ? `<small class="pod-hard">${lbHard(x)}</small>` : ''}<span class="pod-step" aria-hidden="true">${x.rank}</span></a>`).join('')}</section>` : '';
  return podium + lbList(p.filter(x => !top.includes(x)), kind, max, top.length); };
// Selector entre páginas hermanas (Puntos / Lunas)
const switcher = (label, items, cur) => `<nav class="tabs" aria-label="${label}">${items.map(([h, t]) => `<a class="btn alt${h === cur ? ' on' : ''}" href="${h}"${h === cur ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>`;
// Aviso flotante (se lee también con lector de pantalla)
function toast(text, ok) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.append(t); }
  t.className = ok ? 'ok' : 'err'; t.textContent = text; t.hidden = false;
  clearTimeout(toast.k); toast.k = setTimeout(() => { t.hidden = true; }, 3500);
}
// Lista de "Mis envíos" con botón para retirar los pendientes
const sugTo = () => 'Lista'; // todas las sugerencias van a la lista única
const mySubs = (subs, lsubs, sugs = []) => {
  const items = [...subs.map(s => ({ k: 'submissions', t: 'Récord', n: s.level_name, s })), ...lsubs.map(s => ({ k: 'lvsubs', t: 'Nivel', n: s.name, s })), ...sugs.map(s => ({ k: 'suggest', t: 'Sugerencia', n: s.name, s }))]
    .sort((a, b) => String(b.s.created_at || '').localeCompare(String(a.s.created_at || '')));
  return items.length ? `<ul class="ilist">${items.map(({ k, t, n, s }) => `<li class="irow"><div class="irow-main"><span class="kind">${t}${k === 'suggest' ? ' · para ' + sugTo(s) : ''}</span>
    <b>${esc(n)}</b>${dcTag(s)}${s.percent && s.percent < 100 ? ` <span class="tag prog">${s.percent}%</span>` : ''}${k === 'suggest' ? ` <span class="tag ${dcls(s.difficulty)}">${esc(s.difficulty)}</span>` : ''} ${stTag(s.status)}
    ${s.mod_note ? `<small>Nota del moderador: ${esc(s.mod_note)}</small>` : ''}${s.created_at ? `<small>${fmt(s.created_at)}</small>` : ''}</div>
    ${s.status === 'pending' ? `<button class="sm ghost" data-wd="${k}/${s.id}" aria-label="Retirar ${t.toLowerCase()} ${esc(n)}">Retirar</button>` : ''}</li>`).join('')}</ul>`
    : '<p class="empty">Todavía no enviaste nada.</p>';
};

const avatar = (p, big) => p.avatar ? `<img class="av${big ? ' big' : ''}" src="${esc(p.avatar)}" alt="">` : `<div class="av${big ? ' big' : ''}">${esc((p.name || '?')[0].toUpperCase())}</div>`;
const prof = n => `#/player/${encodeURIComponent(n)}`;
const socials = { youtube: 'YouTube', twitter: 'X / Twitter', twitch: 'Twitch', tiktok: 'TikTok', instagram: 'Instagram' };
// Marcos de perfil (el nombre es el que ve el usuario; los colores están en style.css → .fr-...)
const FRAMES = { gold: 'Dorado', ice: 'Hielo', fire: 'Fuego', emerald: 'Esmeralda', galaxy: 'Galaxia', rainbow: 'Arcoíris' };
// Iconos de redes sociales (dibujo propio, no son los logotipos oficiales).
// Si subes los logos oficiales a img/redes/ (youtube.png, twitter.png, twitch.png, tiktok.png, instagram.png) se usarán esos.
const SOC_ICON = {
  youtube: '<path d="M8 5.5v13l11-6.5z"/>',
  twitter: '<path d="M12 2a10 10 0 1 0 4.5 18.9l-.9-1.8A8 8 0 1 1 20 12v1.2a1.8 1.8 0 0 1-3.6 0V7.5h-2v.9A4.9 4.9 0 1 0 15 15.8a3.8 3.8 0 0 0 7-2.6V12A10 10 0 0 0 12 2zm0 12.9a2.9 2.9 0 1 1 0-5.8 2.9 2.9 0 0 1 0 5.8z"/>',
  twitch: '<path d="M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6.3 6.3l1.4 1.4a6.5 6.5 0 0 0 0 8.6l-1.4 1.4a8.5 8.5 0 0 1 0-11.4zm11.4 0a8.5 8.5 0 0 1 0 11.4l-1.4-1.4a6.5 6.5 0 0 0 0-8.6zM3.5 3.5l1.4 1.4a10.5 10.5 0 0 0 0 14.2l-1.4 1.4a12.5 12.5 0 0 1 0-17zm17 0a12.5 12.5 0 0 1 0 17l-1.4-1.4a10.5 10.5 0 0 0 0-14.2z"/>',
  tiktok: '<path d="M9 3v11.3A3.5 3.5 0 1 0 11 17.5V8h6V3z"/>',
  instagram: '<path d="M9 4 7.5 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.5L15 4zm3 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/>'
};
const socIcon = k => `<span class="soc-ic"><img class="soc-img" src="img/redes/${k}.png" alt="" width="18" height="18"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">${SOC_ICON[k] || '<path d="M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a1 1 0 1 1 1.4 1.4L12 13.4a1 1 0 0 1-1.4 0zM8.5 19a4.5 4.5 0 0 1-3.2-7.7l2-2 1.4 1.4-2 2a2.5 2.5 0 0 0 3.6 3.6l2-2 1.4 1.4-2 2A4.5 4.5 0 0 1 8.5 19zm7.6-5.7-1.4-1.4 2-2a2.5 2.5 0 0 0-3.6-3.6l-2 2L9.7 6.9l2-2a4.5 4.5 0 0 1 6.4 6.4z"/>'}</svg></span>`;
// Si el logo oficial existe se muestra; si no, se queda el icono propio
document.addEventListener('load', e => { if (e.target.classList?.contains('soc-img')) e.target.parentElement.classList.add('has-img'); }, true);
// Miniatura para las tarjetas del perfil: vídeo del récord; si no es de YouTube, el vídeo del nivel
const thumbOf = (...vids) => { const id = vids.map(ytId).find(Boolean); return id ? `style="background-image:url(https://img.youtube.com/vi/${id}/mqdefault.jpg)"` : ''; };
const resize = f => new Promise((ok, no) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'), s = Math.min(i.width, i.height); c.width = c.height = 96;
  c.getContext('2d').drawImage(i, (i.width - s) / 2, (i.height - s) / 2, s, s, 0, 0, 96, 96); ok(c.toDataURL('image/jpeg', .75)); }; i.onerror = no; i.src = URL.createObjectURL(f); });

function profileHTML(p, actions = '') { // actions: botones (Seguir, Mensaje, Reportar) dentro de la tarjeta
  const fr = FRAMES[p.profile?.frame] ? p.profile.frame : '';
  const links = Object.entries(p.profile?.links || {}).filter(([, v]) => /^https:\/\//.test(v))
    .map(([k, v]) => `<a class="soc soc-${esc(k)}" href="${esc(v)}" target="_blank" rel="noopener nofollow" title="${esc(socials[k] || k)}">${socIcon(k)}<span>${esc(socials[k] || k)}</span></a>`).join('');
  const admin = me?.role === 'admin';
  // Tarjeta de un nivel completado o con progreso: miniatura del vídeo del récord
  const lv = l => {
    const done = l.percent === 100, vid = /^https?:\/\//.test(l.video) ? l.video : '';
    const val = done ? (l.moons ? `${l.moons} ${l.moons === 1 ? "luna" : "lunas"}` : `${l.points} pts`) : `${l.percent}%`;
    return `<article class="pcard${done ? '' : ' prog'}">
      <a class="pc-th" ${thumbOf(l.video, l.lvideo)} href="${vid ? esc(vid) : '#/level/' + l.id}"${vid ? ' target="_blank" rel="noopener nofollow"' : ''} aria-label="${vid ? 'Ver el vídeo del récord en ' : 'Abrir '}${esc(l.name)}">
        <span class="pc-pos">#${l.position}</span>${vid ? '<span class="pc-play" aria-hidden="true">▶</span>' : ''}${thumbOf(l.video, l.lvideo) ? '' : '<span class="pc-none">Sin vídeo</span>'}
        ${done ? '' : `<span class="pc-bar" aria-hidden="true"><i style="width:${l.percent}%"></i></span>`}</a>
      <div class="pc-body"><a class="pc-name" href="#/level/${l.id}">${esc(l.name)}</a>
        <div class="pc-meta"><span class="tag ${done ? 'approved' : 'prog'}">${val}</span>${l.moons && l.difficulty ? ` <span class="tag ${dcls(l.difficulty)}">${esc(l.difficulty)}</span>` : ''}
          ${admin && l.rid ? `<button class="sm alt" data-edv="${l.rid}" aria-label="Editar récord de ${esc(p.name)} en ${esc(l.name)}">Editar</button>` : ''}</div></div></article>`;
  };
  const pub = n => `<article class="pcard"><a class="pc-th" ${thumbOf(n.video)} href="${/^https:\/\//.test(n.video || '') ? esc(n.video) : '#/community'}"${n.video ? ' target="_blank" rel="noopener nofollow"' : ''} aria-label="${esc(n.name)}">
      ${n.video ? '<span class="pc-play" aria-hidden="true">▶</span>' : '<span class="pc-none">Sin vídeo</span>'}</a>
    <div class="pc-body"><a class="pc-name" href="#/community">${esc(n.name)}</a><div class="pc-meta"><span class="tag ${dcls(n.difficulty)}">${esc(n.difficulty)}</span> <small>por ${esc(n.creator)}</small></div></div></article>`;
  const sec = (title, list, card, empty) => `<h2>${title} <span class="pill">${list.length}</span></h2>${list.length ? `<div class="pgrid">${list.map(card).join('')}</div>` : `<div class="card empty">${empty}</div>`}`;
  return `<div class="card prof${fr ? ' fr fr-' + fr : ''}"><div class="av-wrap">${avatar(p, 1)}</div><div class="prof-info"><h1>${esc(p.name)}</h1>
    <p class="sub" style="margin:2px 0 8px">${p.rank ? `Top #${p.rank} · ` : ''}${p.points} puntos ${p.title ? `<span class="tag title">${esc(p.title)}</span>` : ''} ${p.owner ? '<span class="tag owner">Owner</span>' : p.role === 'admin' ? '<span class="tag admin">Admin</span>' : ''}</p>
    ${p.pid ? `<p class="sub" style="margin:0 0 8px">👥 ${p.followers} seguidores · ${p.following} siguiendo</p>` : ''}${p.profile?.bio ? `<p style="margin:0 0 8px;white-space:pre-wrap">${esc(p.profile.bio)}</p>` : ''}${links ? `<div class="socials">${links}</div>` : ''}${actions}</div></div>
    <div class="card grid"><div class="stat"><span>Puntos</span><b>${p.points}</b></div><div class="stat"><span>Niveles</span><b>${p.levels.length}</b></div><div class="stat"><span>🌙 Lunas</span><b>${p.moons || 0}</b></div></div>
    ${sec('Niveles completados', p.levels, lv, 'Todavía no ha completado ningún nivel de la lista.')}
    ${p.progress.length ? sec('Progresos', p.progress, lv, '') : ''}
    ${sec('Niveles publicados', p.published || [], pub, 'Todavía no ha publicado ningún nivel.')}`;
}

// Recorta una imagen en cuadrado (256 px) y la convierte a WebP (o JPG si el navegador no puede)
const readData = f => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(new Error('No se pudo leer la imagen.')); r.readAsDataURL(f); });
async function squareImage(file, size = 256) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Elige una imagen JPG, PNG o WebP.');
  if (file.size > 15e6) throw new Error('La imagen es demasiado grande (máximo 15 MB).');
  const img = await new Promise(async (ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('No se pudo leer la imagen.')); i.src = await readData(file).catch(ko); });
  const m = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas'); c.width = c.height = size;
  c.getContext('2d').drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2, m, m, 0, 0, size, size);
  let b = await new Promise(ok => c.toBlob(ok, 'image/webp', .86));
  if (!b || b.type !== 'image/webp') b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .88));
  return { blob: b, preview: c.toDataURL('image/jpeg', .85) };
}
const pwField = (id, label, auto, extra = '') => `<label for="${id}">${label}</label><div class="pw"><input id="${id}" name="${id}" type="password" autocomplete="${auto}" required ${extra}><button type="button" class="pw-eye" data-eye="${id}" aria-label="Mostrar contraseña" aria-pressed="false">Mostrar</button></div>`;
const eyes = root => root.querySelectorAll('[data-eye]').forEach(b => b.onclick = () => {
  const i = root.querySelector('#' + b.dataset.eye), show = i.type === 'password'; i.type = show ? 'text' : 'password';
  b.textContent = show ? 'Ocultar' : 'Mostrar'; b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
});
function confirmBox(text, ok) {
  return new Promise(res => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="card" role="dialog" aria-modal="true"><h2 style="margin-top:0">${esc(text)}</h2><button class="alt" id="cn">Cancelar</button> <button class="ghost" id="ok">${esc(ok)}</button></div>`;
    const key = e => e.key === 'Escape' && done(false);
    const done = v => { m.remove(); removeEventListener('keydown', key); res(v); };
    m.onclick = e => { if (e.target === m) done(false); };
    m.querySelector('#cn').onclick = () => done(false); m.querySelector('#ok').onclick = () => done(true);
    addEventListener('keydown', key); document.body.append(m); m.querySelector('#cn').focus();
  });
}

const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const victorCard = v => `<div class="victor"><a href="${prof(v.user)}">${avatar({ name: v.user, avatar: v.avatar })}</a>
  <div class="vinfo"><a class="vname" href="${prof(v.user)}">${esc(v.user)}</a><div><span class="tag ${v.percent === 100 ? 'approved' : 'prog'}">${v.percent}%</span></div></div>
  ${v.video ? `<a class="vlink" href="${esc(v.video)}" target="_blank" rel="noopener nofollow">▶ Completion${host(v.video) ? ` <small>${esc(host(v.video))}</small>` : ''}</a>` : '<span class="tag novid">Sin vídeo</span>'}
  ${me?.role === 'admin' ? `<button class="sm alt" data-edv="${v.id}">Editar</button>` : ''}</div>`;

// Ventana para que un admin edite un nivel ya publicado (de la Lista o de Community Levels)
// Ventana para mover un nivel de puesto, con vista previa de cómo queda
function moveLevel(id) {
  const l = levels.find(x => String(x.id) === String(id)); if (!l || me?.role !== 'admin') return;
  const grp = levels, lo = Math.min(...grp.map(x => x.position)), max = Math.max(...grp.map(x => x.position)), others = grp.filter(x => x.id !== l.id).sort((a, b) => a.position - b.position), name = x => `#${x.position} ${esc(x.name)}`;
  const isEI = x => x.difficulty === 'Extreme Demon' || x.difficulty === 'Insane Demon';
  // puntos de l si quedara en el puesto n: su rango entre Extreme e Insane en ese lugar
  const scoreAt = n => { if (!isEI(l)) return null; const arr = others.slice(); arr.splice(n - lo, 0, l); return 1 + arr.slice(0, n - lo).filter(isEI).length; };
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<form class="card mvbox" aria-labelledby="mvt"><h2 id="mvt">Mover nivel</h2>
    <div class="mv-lv"><span class="mv-th" ${thumb(l)}></span><div><b>${esc(l.name)}</b><small>Lista · ahora en el <b>#${l.position}</b> (rango #${lo}–#${max})</small></div></div>
    <label for="mvp">Nuevo puesto</label>
    <div class="mv-row"><button type="button" class="alt" data-d="-1" aria-label="Subir un puesto">▲ Subir</button><input id="mvp" name="ps" type="number" min="${lo}" max="${max}" value="${l.position}" inputmode="numeric" required><button type="button" class="alt" data-d="1" aria-label="Bajar un puesto">▼ Bajar</button></div>
    <div class="mv-quick"><button type="button" class="sm alt" data-to="${lo}">⤒ Al #${lo}</button><button type="button" class="sm alt" data-to="${max}">⤓ Al final</button></div>
    <p class="mv-prev" aria-live="polite"></p>
    <label class="ck"><input type="checkbox" name="an" checked> Avisar el cambio en Discord</label>
    <div class="mv-acts"><button>Mover</button><button type="button" class="alt" id="cx">Cancelar</button></div><div class="msg"></div></form>`;
  const f = m.querySelector('form'), inp = f.ps, prev = f.querySelector('.mv-prev'), btn = f.querySelector('.mv-acts button');
  const clamp = v => Math.min(Math.max(parseInt(v) || lo, lo), max);
  const draw = () => {
    const n = clamp(inp.value), above = others[n - lo - 1], below = others[n - lo];
    btn.disabled = n === l.position;
    if (n === l.position) { prev.innerHTML = 'Es su puesto actual. Elige otro puesto.'; return; }
    const moved = n < l.position ? (below ? `⬇️ <b>${esc(below.name)}</b> baja al #${n + 1}` : '') : (above ? `⬆️ <b>${esc(above.name)}</b> sube al #${n - 1}` : '');
    const pts = isEI(l) ? ` · ${l.points} → ${points(scoreAt(n))} pts` : '';
    prev.innerHTML = `<b>${esc(l.name)}</b> ${n < l.position ? '⬆️ sube' : '⬇️ baja'} del #${l.position} al <b>#${n}</b>${pts}<br><small>${above ? `Debajo de ${name(above)}` : 'Será el primero'}${below ? ` · encima de ${name(below)}` : ' · al final de la lista'}</small>${moved ? `<br>${moved}` : ''}`;
  };
  const close = () => m.remove();
  m.onclick = e => { if (e.target === m) close(); };
  m.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  f.querySelector('#cx').onclick = close;
  f.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { inp.value = clamp(clamp(inp.value) + +b.dataset.d); draw(); });
  f.querySelectorAll('[data-to]').forEach(b => b.onclick = () => { inp.value = b.dataset.to; draw(); });
  inp.oninput = draw; draw();
  f.onsubmit = async e => {
    e.preventDefault(); const n = clamp(inp.value), y = scrollY; btn.disabled = true;
    try {
      await api(`/levels/${l.id}/move`, 'PUT', { position: n, announce: f.an.checked }); close();
      const msg = `"${l.name}" movido del #${l.position} al #${n}${f.an.checked ? ' y avisado en Discord' : ''}.`;
      if (/admin/.test(location.hash)) AFLASH = msg; else toast(msg, true);
      await route(); scrollTo(0, y);
    } catch (er) { f.querySelector('.msg').textContent = er.message; btn.disabled = false; }
  };
  document.body.append(m); inp.focus(); inp.select();
}
function editLevel(kind, id) {
  const c = kind === 'c', src = c ? CL[id] : levels.find(l => String(l.id) === String(id));
  if (!src) return;
  const v = c ? { name: src.name, creator: src.creator, gdId: src.gd_id, video: src.video, difficulty: src.difficulty } : src;
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<form class="card" style="text-align:left;max-width:460px"><h2 style="margin-top:0">Editar nivel</h2>
    <label>Nombre</label><input name="nm" required maxlength="60" value="${esc(v.name)}"><label>Creador</label><input name="cr" maxlength="60" value="${esc(v.creator)}">
    <label>ID en Geometry Dash</label><input name="gd" inputmode="numeric" value="${esc(v.gdId)}">
    <label>Dificultad</label><select name="df">${c ? '' : '<option value="">Sin dificultad</option>'}${(c ? DIFFS : DEMONS).map(d => `<option${d === v.difficulty ? ' selected' : ''}>${d}</option>`).join('')}</select>
    <label>Vídeo${c ? ' de YouTube' : ''}</label><input name="vd" placeholder="https://..." value="${esc(v.video)}">
    <button>Guardar cambios</button> <button type="button" class="alt" id="cx">Cancelar</button><div class="msg"></div></form>`;
  const close = () => m.remove();
  m.onclick = e => { if (e.target === m) close(); };
  m.querySelector('#cx').onclick = close;
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const f = e.target, y = scrollY;
    try { await api(`/${c ? 'communitylevels' : 'levels'}/${id}`, 'PUT', { name: f.nm.value, creator: f.cr.value, gdId: f.gd.value, video: f.vd.value, difficulty: f.df?.value }); close(); await route(); scrollTo(0, y); }
    catch (er) { f.querySelector('.msg').textContent = er.message; }
  };
  document.body.append(m); m.querySelector('input').focus();
}

// Ventana para que un admin edite una victor ya publicada
function editVictor(rid) {
  const v = levels.flatMap(l => l.victors.map(x => ({ ...x, levelId: l.id }))).find(x => x.id === rid);
  if (!v) return;
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<form class="card" style="text-align:left;max-width:440px"><h2 style="margin-top:0">Editar victor</h2>
    <label>Jugador</label><input name="user" required maxlength="30" value="${esc(v.user)}">
    <label>Nivel</label><select name="levelId">${levels.map(l => `<option value="${l.id}" ${l.id === v.levelId ? 'selected' : ''}>#${l.position} ${esc(l.name)}</option>`).join('')}</select>
    <label>Porcentaje</label><input name="percent" type="number" min="1" max="100" required value="${v.percent}">
    <label>Enlace de la completion</label><input name="video" placeholder="https://..." value="${esc(v.video)}">
    <button>Guardar cambios</button> <button type="button" class="alt" id="cx">Cancelar</button><div class="msg"></div></form>`;
  const close = () => m.remove();
  m.onclick = e => { if (e.target === m) close(); };
  m.querySelector('#cx').onclick = close;
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const f = e.target, y = scrollY;
    try { await api('/records/' + rid, 'PUT', { user: f.user.value, levelId: +f.levelId.value, percent: +f.percent.value, video: f.video.value }); close(); await route(); scrollTo(0, y); }
    catch (er) { f.querySelector('.msg').textContent = er.message; }
  };
  document.body.append(m); m.querySelector('input').focus();
}

const profileForm = p => `<h2>Editar perfil</h2><form class="card" id="pf"><label>Foto (enlace de imagen https://...)</label><input name="avatar" value="${esc(p.avatar)}">
  <label>Nota del perfil</label><textarea name="bio" rows="3" maxlength="300">${esc(p.profile?.bio)}</textarea>
  ${Object.entries(socials).map(([k, n]) => `<label>${n}</label><input name="${k}" placeholder="https://..." value="${esc(p.profile?.links?.[k])}">`).join('')}
  <button>Guardar perfil</button><div class="msg" id="pfm"></div></form>`;

function showActiveNav() {
  const n = $('#nav'), a = n?.querySelector('a.on'); if (!a || n.scrollWidth <= n.clientWidth) return;
  const ra = a.getBoundingClientRect(), rn = n.getBoundingClientRect();
  n.scrollLeft += (ra.left - rn.left) - (rn.width - ra.width) / 2;
}
// Iconos del menú (dibujo propio)
const NI = {
  list: '<path d="M7 3h10v2h3v4a4 4 0 0 1-4 4h-.4A5 5 0 0 1 13 15.9V19h3v2H8v-2h3v-3.1A5 5 0 0 1 8.4 13H8a4 4 0 0 1-4-4V5h3zm-1 4v2a2 2 0 0 0 1 1.7V7zm12 0v3.7A2 2 0 0 0 19 9V7z"/>',
  community: '<path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z"/>',
  players: '<path d="M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1a4.2 4.2 0 0 1 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/>',
  send: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm5 11h-4v4h-2v-4H7v-2h4V7h2v4h4z"/>',
  messages: '<path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5z"/>',
  rules: '<path d="M6 2h11a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zm0 15a1 1 0 0 0 0 2h11v-2zM8 6v2h8V6zm0 4v2h6v-2z"/>',
  admin: '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5z"/>',
  discord: '<path d="M5 3h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4V5a2 2 0 0 1 1-2zm3 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm4 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm4 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/>',
  more: '<path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z"/>'
};
const nic = (k, sz = 20) => `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="currentColor" aria-hidden="true">${NI[k]}</svg>`;
function nav() {
  const h = location.hash || '#/';
  const l = [['#/', 'Lista', 'list'], ['#/community', 'Community', 'community'], ['#/leaderboard', 'Jugadores', 'players'], ['#/submit', 'Envíos', 'send'], ['#/messages', 'Mensajes', 'messages'], ['#/rules', 'Reglas', 'rules']];
  if (me?.role === 'admin') l.push(['#/admin', 'Admin', 'admin']);
  const cur = u => h === u || (u === '#/' && /^#\/level\//.test(h)) || (u === '#/leaderboard' && /^#\/(moons|player\/)/.test(h)) || (u === '#/messages' && /^#\/(messages|support)/.test(h));
  const badge = u => u === '#/messages' && UNREAD.total ? ` <span class="cnt" aria-label="${UNREAD.total} sin leer">${UNREAD.total}</span>` : '';
  const link = ([u, t, ic], cls = '') => `<a href="${u}" class="${[cls, cur(u) ? 'on' : ''].filter(Boolean).join(' ')}"${cur(u) ? ' aria-current="page"' : ''}>${nic(ic, 18)}<span>${t}</span>${badge(u)}</a>`;
  const userLink = me?.setup ? `<a href="#/setup" class="nav-user on">${nic('user', 18)}<span>Crear perfil</span></a>`
    : me ? `<a href="#/account" class="nav-user${h === '#/account' ? ' on' : ''}"${h === '#/account' ? ' aria-current="page"' : ''}>${me.avatar ? `<img class="nav-av" src="${esc(me.avatar)}" alt="">` : nic('user', 18)}<span>${esc(me.username)}</span></a>`
    : `<a href="#/login" class="nav-login">${nic('user', 18)}<span>Iniciar sesión</span></a>`;
  // Computadora: menú arriba
  $('#nav').innerHTML = l.map(x => link(x)).join('') + userLink;
  // Celular: barra inferior con lo más usado y "Más" para el resto
  const main = [l[0], l[1], ['#/submit', 'Enviar', 'send'], l[2]];
  const restOn = ['#/messages', '#/rules', '#/admin', '#/account', '#/login', '#/setup'].some(u => cur(u) || h === u);
  const tb = $('#tabbar');
  if (tb) tb.innerHTML = main.map(([u, t, ic]) => `<a href="${u}" class="${cur(u) ? 'on' : ''}${u === '#/submit' ? ' tb-send' : ''}"${cur(u) ? ' aria-current="page"' : ''}>${nic(ic, 22)}<span>${t}</span></a>`).join('')
    + `<button type="button" id="morebtn" class="${restOn ? 'on' : ''}" aria-expanded="false" aria-controls="more">${nic('more', 22)}<span>Más</span>${UNREAD.total ? '<i class="tb-dot" aria-label="Mensajes sin leer"></i>' : ''}</button>`;
  const mo = $('#more');
  if (mo) mo.innerHTML = `<div class="more-sheet" role="dialog" aria-label="Más secciones"><p class="more-h">Más secciones</p>
      ${(me?.setup ? [['#/setup', 'Crear perfil', 'user']] : me ? [['#/account', 'Mi perfil', 'user']] : [['#/login', 'Iniciar sesión', 'user']]).concat(l.slice(4)).map(x => link(x, 'more-i')).join('')}
      <a class="more-i" href="${DISCORD}" target="_blank" rel="noopener">${nic('discord', 18)}<span>Servidor de Discord</span></a>
      <button type="button" class="alt more-x" id="morex">Cerrar</button></div>`;
  const fd = $('#footdc'); if (fd) fd.href = DISCORD;
  showActiveNav();
}
// Abrir y cerrar el menú "Más" del celular
document.addEventListener('click', e => {
  const mo = $('#more'), mb = $('#morebtn'); if (!mo || !mb) return;
  const open = v => { mo.hidden = !v; mb.setAttribute('aria-expanded', String(v)); document.body.classList.toggle('more-open', v); if (v) mo.querySelector('a')?.focus(); };
  if (e.target.closest('#morebtn')) return open(mo.hidden);
  if (!mo.hidden && (e.target.closest('#morex') || e.target.closest('.more-i') || e.target === mo)) open(false);
});
document.addEventListener('keydown', e => { const mo = $('#more'); if (e.key === 'Escape' && mo && !mo.hidden) { mo.hidden = true; document.body.classList.remove('more-open'); $('#morebtn')?.setAttribute('aria-expanded', 'false'); $('#morebtn')?.focus(); } });

let MDIFF = '', RF = 'all', LT = 'login', LSENT = null, AT = 'review', AFLASH = '', AUNDO = null, CT = 'all', SUBT = 'rec', SUPT = 'rep', MSUB = 'chat', SUPPRE = '', MPOLL = 0, UNREAD = { mine: 0, team: 0, total: 0 }; // CT: pestaña de Community Levels (Todos / Likes / Favoritos) // pestaña activa y mensaje del panel de admin
async function listPage() {
  const all = levels;
  const guide = opt('howto', '1') === '1' ? `<section class="howto card" aria-labelledby="howto-t"><div class="howto-top"><h2 id="howto-t">¿Cómo funciona?</h2><button type="button" class="ghostx" id="howx" aria-label="Ocultar esta guía">✕</button></div>
      <ol class="howto-steps"><li><b>Juega</b> un nivel de la lista.</li><li><b>Envía</b> tu récord con vídeo desde la web o con <b>/enviar</b> en Discord.</li><li>Un admin lo <b>revisa</b> y ganas <b>puntos</b> (o lunas 🌙 con los Easy, Medium y Hard Demons).</li></ol>
      <div class="howto-acts"><a class="btn sm" href="#/submit">Enviar un récord</a><a class="btn alt sm" href="#/rules">Ver las reglas</a></div></section>` : '';
  app.innerHTML = `<h1>Community Demonlist</h1><p class="sub">Los demons completados por los miembros del servidor, ordenados por dificultad. Los Easy, Medium y Hard Demons dan lunas 🌙.</p>
    ${guide}
    <div class="toolbar"><input id="q" type="search" placeholder="Buscar nivel o creador" aria-label="Buscar nivel" autocomplete="off"></div><div id="rows" class="rows"></div>`;
  const draw = () => {
    const q = norm($('#q').value), R = all.filter(l => !q || norm(l.name).includes(q) || norm(l.creator).includes(q));
    $('#rows').innerHTML = R.map(lvRow).join('') || `<div class="card empty">${all.length ? 'No hay resultados.' : 'Todavía no hay niveles en la lista.'}</div>`;
  };
  $('#q').oninput = draw; draw();
  $('#howx')?.addEventListener('click', () => { setOpt('howto', '0'); app.querySelector('.howto')?.remove(); });
}
const views = {
  async list() { return listPage(); },
  async level(id) {
    const l = levels.find(x => String(x.id) === id);
    if (!l) return app.innerHTML = '<h1>Nivel no encontrado</h1><a href="#/">Volver a la lista</a>';
    const vic = l.victors.filter(v => v.percent === 100), prog = l.victors.filter(v => v.percent < 100), full = vic.length;
    app.innerHTML = `<a class="back" href="#/">← Lista</a><h1>#${l.position} ${esc(l.name)}</h1>${me?.role === 'admin' ? `<div class="lv-admin"><button type="button" class="sm" data-mv="${l.id}">↕ Mover de puesto</button><button type="button" class="sm alt" data-edl="${l.id}">Editar nivel</button></div>` : ''}<p class="sub">${l.moons ? `🌙 ${l.moons} ${l.moons === 1 ? 'luna' : 'lunas'} · <span class="tag ${dcls(l.difficulty)}">${esc(l.difficulty)}</span>` : `${l.points} puntos`}</p>
      ${ytId(l.video) ? `<iframe src="https://www.youtube.com/embed/${ytId(l.video)}" allowfullscreen title="Vídeo del nivel"></iframe>` : ''}
      <div class="card grid"><div class="stat"><span>Creador</span><b>${esc(l.creator)}</b></div><div class="stat"><span>ID del nivel</span><b>${esc(l.gdId) || '—'}</b></div>
      <div class="stat"><span>Completado por</span><b>${full} jugadores</b></div>${l.difficulty ? `<div class="stat"><span>Dificultad</span><b><span class="tag ${dcls(l.difficulty)}">${esc(l.difficulty)}</span></b></div>` : ''}${l.difficulty === 'Extreme Demon' && l.aredlPos ? `<div class="stat"><span>Puesto en la AREDL</span><b>#${l.aredlPos}</b></div>` : ''}</div>
      ${gddlCard(l.gddl)}
      <h2>Victors (${vic.length})</h2>${vic.length ? `<div class="victors">${vic.map(victorCard).join('')}</div>` : '<div class="card">Todavía nadie de la comunidad ha completado este nivel.</div>'}
      <h2>Progress (${prog.length})</h2>${prog.length ? `<div class="victors">${prog.map(victorCard).join('')}</div>` : '<div class="card">Todavía nadie tiene progreso en este nivel.</div>'}`;
  },
  async moons() {
    let p;
    try { p = await api('/moons'); } catch (er) { return app.innerHTML = `<h1>Lunas</h1><p class="msg">${esc(er.message)}</p>`; }
    app.innerHTML = `<h1>Jugadores</h1><p class="sub">Los jugadores con más lunas 🌙 por completar Easy, Medium o Hard Demons</p>
      ${switcher('Clasificaciones', [['#/leaderboard', 'Puntos'], ['#/moons', 'Lunas']], '#/moons')}
      ${lbStats(p, 'moons')}<div class="toolbar"><input id="q" type="search" placeholder="Buscar jugador" aria-label="Buscar jugador" autocomplete="off"></div><div id="res"></div>`;
    const draw = () => { const q = norm($('#q').value); $('#res').innerHTML = q ? lbList(p.filter(x => norm(x.name).includes(q)), 'moons', p[0]?.moons) : lbBoard(p, 'moons'); };
    $('#q').oninput = draw; draw();
  },
  async leaderboard() {
    const p = await api('/leaderboard');
    app.innerHTML = `<h1>Jugadores</h1><p class="sub">La clasificación por puntos de la Lista. Los jugadores sin puntos aparecen al final.</p>
      ${switcher('Clasificaciones', [['#/leaderboard', 'Puntos'], ['#/moons', 'Lunas']], '#/leaderboard')}
      ${lbStats(p, 'pts')}<div class="toolbar"><input id="q" type="search" placeholder="Buscar jugador o perfil" aria-label="Buscar jugador" autocomplete="off"></div><div id="res"></div>`;
    const lead = p.find(x => x.points > 0)?.points || 0;
    let t;
    const draw = async () => {
      const q = $('#q').value.trim();
      if (!q) { $('#res').innerHTML = lbBoard(p, 'pts'); return; }
      try { const r = await api('/search/' + enc(q)); if ($('#q').value.trim() === q) $('#res').innerHTML = lbList(r, 'pts', lead); } catch (er) { $('#res').innerHTML = `<p class="msg">${esc(er.message)}</p>`; }
    };
    $('#q').oninput = () => { clearTimeout(t); t = setTimeout(draw, 250); };
    $('#q').onkeydown = async e => { if (e.key === 'Enter' && $('#q').value.trim()) { const r = await api('/search/' + enc($('#q').value.trim())); if (r[0]) location.hash = prof(r[0].name); } };
    draw();
  },
  async player(name) {
    let p;
    try { p = await api('/players/' + enc(name)); } catch { return app.innerHTML = '<h1>Jugador no encontrado</h1><a href="#/leaderboard">Ver jugadores</a>'; }
    app.innerHTML = `<a class="back" href="#/leaderboard">← Jugadores</a>` + profileHTML(p, me && norm(me.username) !== norm(p.name) ? `<p class="pacts">${p.pid ? `<button id="fw" class="${p.iFollow ? 'alt' : ''}" style="margin:0 8px 0 0">${p.iFollow ? 'Siguiendo ✓' : 'Seguir'}</button>` : ''}${p.pid ? `<a class="btn alt" href="#/messages/${enc('@' + p.name)}" style="margin:0 8px 0 0">✉ Enviar mensaje</a>` : ''}<a class="btn alt" href="#/support/${enc(p.name)}">⚑ Reportar</a></p>` : '') + (me?.role !== 'admin' ? '' : `<h2>Administrar jugador</h2><form class="card" id="ap"><label for="apt">Título o rango</label><input id="apt" name="title" maxlength="30" value="${esc(p.title)}" placeholder="Ej: Moderador, Leyenda"><button>Guardar</button><div class="msg" id="am"></div></form>`);
    $('#fw')?.addEventListener('click', async () => { try { await api('/follow/' + p.pid, 'POST', { on: !p.iFollow }); views.player(p.name); } catch (er) { alert(er.message); } });
    $('#ap')?.addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      try { await api(`/players/${enc(p.name)}/admin`, 'PUT', { title: f.title.value }); views.player(p.name); } catch (er) { $('#am').textContent = er.message; }
    });
  },
  async submit() {
    if (!me) return app.innerHTML = '<h1>Envíos</h1><p class="sub">Necesitas iniciar sesión para enviar récords y niveles.</p><a class="btn" href="#/login">Iniciar sesión</a>';
    const [bans, subs, lsubs, sugs] = await Promise.all([api('/bans/mine'), api('/submissions/mine'), api('/lvsubs/mine'), api('/suggest/mine')]);
    const ban = bans.find(b => !b.ends_at || new Date(b.ends_at) > new Date());
    const pend = [...subs, ...lsubs, ...sugs].filter(x => x.status === 'pending').length;
    const recFields = `<div class="grid"><div><label for="vd">Enlace del vídeo</label><input id="vd" name="vd" type="url" placeholder="https://youtube.com/..." required></div>
      <div><label for="pc">Porcentaje <small>(100 = completado; progresos desde 61)</small></label><input id="pc" name="pc" type="number" min="61" max="100" value="100" required></div></div>
      <p class="hint">Recuerda: Cheat Indicator activado, audio del micrófono y progresos superiores al 60 %. <a href="#/rules">Ver reglas</a></p>
      <label for="nt">Notas <small>(opcional)</small></label><textarea id="nt" name="nt" rows="2" maxlength="300"></textarea><button>Enviar récord</button>`;
    const forms = {
      rec: () => `<form class="card" id="f"><label for="lv">Nombre del nivel</label><input id="lv" name="lv" maxlength="60" required list="lvs" placeholder="Escribe el nombre del nivel" autocomplete="off"><datalist id="lvs">${levels.map(l => `<option value="${esc(l.name)}">`).join('')}</datalist>${recFields}</form>`,
      lvl: () => `<form class="card" id="f"><p class="hint">Puedes enviar 1 nivel cada 2 horas.</p><div class="grid">
        <div><label for="nm">Nombre del nivel</label><input id="nm" name="nm" maxlength="60" required></div><div><label for="cr">Creador</label><input id="cr" name="cr" maxlength="60" required></div>
        <div><label for="gd">ID del nivel</label><input id="gd" name="gd" inputmode="numeric" pattern="[0-9]{1,12}" required></div>
        <div><label for="df">Dificultad</label><select id="df" name="df">${DIFFS.map(d => `<option>${d}</option>`).join('')}</select></div></div>
        <label for="vd">Vídeo de YouTube <small>(opcional)</small></label><input id="vd" name="vd" placeholder="https://youtube.com/..."><button>Enviar nivel</button></form>`,
      sug: () => `<form class="card" id="f"><div class="card warn sugwarn" role="note"><b>⚠️ NO envíes niveles imposibles</b>, en caso de hacerlo tu sugerencia será rechazada inmediatamente.</div>
        <p class="hint">Sugiere un nivel que todavía no esté en la lista. Solo demons: de <b>Easy Demon</b> a <b>Extreme Demon</b>. Puedes enviar 1 sugerencia cada 30 minutos.</p><div class="grid">
        <div><label for="nm">Nombre del nivel</label><input id="nm" name="nm" maxlength="60" required></div><div><label for="cr">Creador</label><input id="cr" name="cr" maxlength="60" required></div>
        <div><label for="gd">ID del nivel</label><input id="gd" name="gd" inputmode="numeric" pattern="[0-9]{1,12}" required></div>
        <div><label for="df">Dificultad</label><select id="df" name="df">${DEMONS.map(d => `<option>${d}</option>`).join('')}</select></div></div>
        <label for="vd">Showcase <small>(vídeo de YouTube)</small></label><input id="vd" name="vd" type="url" placeholder="https://youtube.com/..." required><button>Enviar sugerencia</button></form>`,
      mine: () => `<div class="card">${mySubs(subs, lsubs, sugs)}<p class="hint" style="margin:10px 0 0">Puedes retirar un envío mientras siga pendiente.</p></div>`
    };
    const tabs = [['rec', 'Récord', 'Da puntos o lunas 🌙'], ['lvl', 'Nivel tuyo', 'Para Community Levels'], ['sug', 'Sugerir', 'Un nivel para la lista'], ['mine', `Mis envíos${pend ? ` <span class="cnt" aria-label="${pend} pendientes">${pend}</span>` : ''}`, 'Ver o retirar']];
    const draw = () => {
      app.innerHTML = `<h1>Envíos</h1><p class="sub">Envía tus récords y tus niveles a los admins. También puedes usar <b>/enviar</b> en Discord.</p>
        ${ban ? `<div class="card warn" role="alert"><b>Estás baneado ${ban.ends_at ? 'hasta ' + fmt(ban.ends_at) : 'de forma permanente'}.</b><br>Razón: ${esc(ban.reason)}</div>` : ''}
        <p class="step-l">¿Qué quieres enviar?</p><div class="choices" role="group" aria-label="Tipo de envío">${tabs.map(([k, t, d]) => `<button type="button" class="choice${SUBT === k ? ' on' : ''}" aria-pressed="${SUBT === k}" data-t="${k}"><b>${t}</b><small>${d}</small></button>`).join('')}</div>
        ${forms[SUBT]()}<div class="msg" id="m" role="status" aria-live="polite"></div>`;
      app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { SUBT = b.dataset.t; SUBT === 'mine' ? views.submit() : draw(); }); // "Mis envíos" se recarga para estar al día
      const fm = $('#f');
      if (fm) fm.onsubmit = async e => {
        e.preventDefault(); const f = e.target, btn = f.querySelector('button:not([type=button])'), m = $('#m'), kind = { lvl: 'lvsubs', sug: 'suggest' }[SUBT] || 'submissions'; btn.disabled = true; m.className = 'msg'; m.textContent = '';
        try {
          const r = SUBT === 'sug' ? await api('/suggest', 'POST', { name: f.nm.value, creator: f.cr.value, gdId: f.gd.value, video: f.vd.value, difficulty: f.df.value, main: true })
            : SUBT === 'lvl' ? await api('/lvsubs', 'POST', { name: f.nm.value, creator: f.cr.value, gdId: f.gd.value, video: f.vd.value, difficulty: f.df.value })
            : await api('/submissions', 'POST', { level: f.lv.value, video: f.vd.value, percent: f.pc.value, notes: f.nt.value });
          f.reset(); m.className = 'msg ok';
          m.innerHTML = `Enviado. Un admin lo revisará y te avisaremos en las notificaciones.${r?.id ? ` <button type="button" class="sm alt" id="undo">Deshacer</button>` : ''}`;
          $('#undo')?.addEventListener('click', async () => {
            try { await api(`/${kind}/${r.id}`, 'DELETE'); m.textContent = 'Envío retirado. Los admins ya no lo verán.'; } catch (er) { m.className = 'msg'; m.textContent = er.message; }
          });
        } catch (er) { m.textContent = er.message; }
        btn.disabled = false;
      };
    };
    draw();
  },
  async community() {
    const [L, V, F] = await Promise.all([api('/lvsubs/accepted'), api('/votes'), api('/favs').catch(() => [])]), fav = new Set(F), admin = me?.role === 'admin';
    CL = {}; L.forEach(l => { CL[l.id] = l; });
    const tabs = [['all', 'Todos'], ['likes', '👍 Likes'], ['favs', '⭐ Favoritos']];
    app.innerHTML = `<h1>Community Levels</h1><p class="sub">Niveles enviados por jugadores y aprobados por los admins</p>
      <div class="toolbar ctool"><input id="q" placeholder="Buscar nivel, creador o ID" aria-label="Buscar" autocomplete="off"><select id="df" aria-label="Filtrar por dificultad" style="width:auto"><option value="">Todas las dificultades</option>${DIFFS.map(d => `<option>${d}</option>`).join('')}</select>
      <div class="ctabs" role="group" aria-label="Mostrar">${tabs.map(([k, t]) => `<button type="button" class="vote" data-ct="${k}" aria-pressed="${CT === k}">${t}</button>`).join('')}</div></div><div id="rows" aria-live="polite"></div>`;
    const card = l => {
      const c = V.counts[l.id] || { l: 0, d: 0 }, mine = V.mine[l.id], f = fav.has(l.id), pin = !!l.pinned_at;
      return `<div class="row crow${pin ? ' pinned' : ''}"><a class="thumb" ${thumb(l)} ${l.video ? `href="${esc(l.video)}" target="_blank" rel="noopener nofollow" aria-label="Ver vídeo de ${esc(l.name)}"` : ''}>${ytId(l.video) ? '' : '<span>Sin vídeo</span>'}</a>
        <div class="info">${pin ? '<span class="pinbadge">📌 Fijado</span>' : ''}<h3>${esc(l.name)} <span class="tag ${dcls(l.difficulty)}">${esc(l.difficulty)}</span></h3><small>por ${esc(l.creator)} · ID ${esc(l.gd_id)} · enviado por <a href="${prof(l.profiles?.username)}">${esc(l.profiles?.username)}</a></small></div>
        <div class="pts"><button class="vote${mine === 1 ? ' on' : ''}" data-vote="${l.id}" data-v="1" aria-label="Me gusta" aria-pressed="${mine === 1}">👍 ${c.l}</button><button class="vote${mine === -1 ? ' on' : ''}" data-vote="${l.id}" data-v="-1" aria-label="No me gusta" aria-pressed="${mine === -1}">👎 ${c.d}</button>
        <button class="vote fav${f ? ' on' : ''}" data-fav="${l.id}" aria-pressed="${f}" title="${f ? 'Quitar de favoritos' : 'Añadir a favoritos'}">${f ? '★ En favoritos' : '+ Favoritos'}</button>
        ${admin ? `<span class="aact"><button class="sm alt" data-pin="${l.id}" data-on="${pin ? 0 : 1}">${pin ? 'Desfijar' : '📌 Fijar'}</button><button class="sm alt" data-edc="${l.id}">Editar</button><button class="sm ghost" data-rmc="${l.id}">Quitar</button></span>` : ''}</div></div>`;
    };
    const draw = () => {
      const q = norm($('#q').value), d = $('#df').value;
      app.querySelectorAll('[data-ct]').forEach(b => { const on = b.dataset.ct === CT; b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on); });
      if (CT !== 'all' && !me) return $('#rows').innerHTML = `<div class="card">Inicia sesión para ver tus ${CT === 'likes' ? 'likes' : 'favoritos'}. <a href="#/login">Iniciar sesión</a></div>`;
      const R = L.filter(l => (CT !== 'likes' || V.mine[l.id] === 1) && (CT !== 'favs' || fav.has(l.id)) && (!d || l.difficulty === d) && (!q || [l.name, l.creator, l.gd_id, l.profiles?.username].some(x => norm(x).includes(q))));
      const none = q || d ? 'No se encontró ningún nivel.' : CT === 'likes' ? 'Todavía no le has dado like a ningún nivel.' : CT === 'favs' ? 'Todavía no tienes niveles en favoritos. Pulsa «+ Favoritos» en un nivel para guardarlo.' : 'No se encontró ningún nivel.';
      $('#rows').innerHTML = R.map(card).join('') || `<div class="card">${none}</div>`;
    };
    $('#q').oninput = draw; $('#df').onchange = draw;
    app.querySelector('.ctabs').onclick = e => { const b = e.target.closest('[data-ct]'); if (b) { CT = b.dataset.ct; draw(); } };
    $('#rows').onclick = async e => {
      const vb = e.target.closest('[data-vote]'), fb = e.target.closest('[data-fav]'), pb = e.target.closest('[data-pin]'), rm = e.target.closest('[data-rmc]');
      if ((vb || fb) && !me) { location.hash = '#/login'; return; }
      if (vb) {
        const id = vb.dataset.vote, v = +vb.dataset.v, cur = V.mine[id] || 0, next = cur === v ? 0 : v;
        try { await api('/votes/' + id, 'POST', { vote: next }); } catch (er) { alert(er.message); return; }
        const c = V.counts[id] || (V.counts[id] = { l: 0, d: 0 });
        if (cur === 1) c.l--; if (cur === -1) c.d--; if (next === 1) c.l++; if (next === -1) c.d++;
        if (next) V.mine[id] = next; else delete V.mine[id];
        draw();
      } else if (fb) {
        const id = +fb.dataset.fav, on = !fav.has(id); fb.disabled = true;
        try { await api('/favs/' + id, 'POST', { on }); } catch (er) { alert(er.message); fb.disabled = false; return; }
        if (on) fav.add(id); else fav.delete(id);
        draw();
      } else if (pb) {
        pb.disabled = true;
        try { await api(`/lvsubs/${pb.dataset.pin}/pin`, 'PUT', { on: pb.dataset.on === '1' }); views.community(); } catch (er) { alert(er.message); pb.disabled = false; }
      } else if (rm && await confirmBox('¿Quitar este nivel de Community Levels?', 'Quitar')) { await api('/lvsubs/' + rm.dataset.rmc, 'DELETE'); views.community(); }
    };
    draw();
  },
  async support(prefill, root) { // root: dentro de la conversación "Administradores" de Mensajes
    const R = root || app, embedded = !!root;
    if (!me) return app.innerHTML = '<h1>Soporte</h1><p class="sub">Inicia sesión para reportar usuarios o contactar con los admins.</p><a class="btn" href="#/login">Iniciar sesión</a>';
    if (prefill) SUPT = 'rep';
    if (!prefill && SUPPRE) { prefill = SUPPRE; SUPPRE = ''; }
    let mr = [], mm = [];
    const load = async () => { [mr, mm] = await Promise.all([api('/reports/mine'), api('/messages/mine')]); };
    const tkTag = { pending: ['Pendiente', 'pending'], resolved: ['Resuelto', 'approved'], dismissed: ['Descartado', 'rejected'], unread: ['Enviado', 'pending'], read: ['Leído', 'read'], closed: ['Cerrado', 'approved'] };
    const tk = s => `<span class="tag ${tkTag[s][1]}">${tkTag[s][0]}</span>`;
    const draw = () => {
      const tickets = [...mr.map(r => ({ k: 'reports', at: r.created_at, open: r.status === 'pending', html: `<span class="kind">Reporte</span><b>${esc(r.reported_name)}</b> ${tk(r.status)} <span class="tag reason">${esc(r.reason)}</span>
          ${r.admin_note ? `<small>Nota de los admins: ${esc(r.admin_note)}</small>` : ''}<small>${fmt(r.created_at)}</small>`, id: r.id })),
        ...mm.map(m => ({ k: 'messages', at: m.created_at, open: m.status !== 'closed', html: `<span class="kind">Mensaje</span><b>${esc(m.subject)}</b> ${tk(m.status)}
          <p class="pre">${esc(m.body)}</p>${m.reply ? `<small><b>Respuesta:</b> ${esc(m.reply)}</small>` : ''}<small>${fmt(m.created_at)}</small>`, id: m.id }))]
        .sort((a, b) => String(b.at).localeCompare(String(a.at)));
      const open = tickets.filter(t => t.open).length;
      const forms = {
        rep: `<form class="card" id="f"><div class="grid"><div><label for="nm">Usuario a reportar</label><input id="nm" name="nm" required maxlength="40" value="${esc(prefill)}" placeholder="Nombre de perfil"></div>
          <div><label for="rs">Infracción</label><select id="rs" name="rs">${REASONS.map(r => `<option>${r}</option>`).join('')}</select></div></div>
          <label for="dt">Detalles</label><textarea id="dt" name="dt" rows="4" maxlength="1000" required placeholder="Explica qué pasó"></textarea>
          <label for="ev">Enlace de evidencia <small>(opcional)</small></label><input id="ev" name="ev" placeholder="https://..."><button>Enviar reporte</button></form>`,
        msg: `<form class="card" id="f"><label for="sb">Asunto</label><input id="sb" name="sb" required maxlength="80"><label for="bd">Mensaje</label><textarea id="bd" name="bd" rows="5" maxlength="2000" required placeholder="Cuéntanos tu duda o tema"></textarea>
          <button>Enviar mensaje</button></form>`,
        mine: `<div class="card">${tickets.length ? `<ul class="ilist">${tickets.map(t => `<li class="irow"><div class="irow-main">${t.html}</div>${t.open ? `<button class="sm ghost" data-wd="${t.k}/${t.id}">Retirar</button>` : ''}</li>`).join('')}</ul>
          <p class="hint" style="margin:10px 0 0">Puedes retirar un reporte mientras siga pendiente, y un mensaje mientras no esté respondido ni archivado.</p>` : '<p class="empty">Todavía no has enviado reportes ni mensajes.</p>'}</div>`
      };
      const tabs = [['rep', 'Reportar usuario'], ['msg', 'Contactar admins'], ['mine', `Mis tickets${open ? ` <span class="cnt" aria-label="${open} abiertos">${open}</span>` : ''}`]];
      R.innerHTML = `${embedded ? '' : `<h1>Soporte</h1><p class="sub">Reporta a un usuario o escribe a los administradores.</p>
        <div class="tabs" role="group" aria-label="Soporte">${tabs.map(([k, t]) => `<button type="button" class="alt${SUPT === k ? ' on' : ''}" aria-pressed="${SUPT === k}" data-t="${k}">${t}</button>`).join('')}</div>`}${forms[SUPT]}<div class="msg" id="m" role="status" aria-live="polite"></div>`;
      R.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { SUPT = b.dataset.t; draw(); });
      if (SUPT !== 'mine') R.querySelector('#f').onsubmit = async e => {
        e.preventDefault(); const f = e.target, btn = f.querySelector('button'), m = R.querySelector('#m'), kind = SUPT === 'rep' ? 'reports' : 'messages'; btn.disabled = true; m.className = 'msg'; m.textContent = '';
        try {
          const r = kind === 'reports' ? await api('/reports', 'POST', { name: f.nm.value, reason: f.rs.value, details: f.dt.value, evidence: f.ev.value })
            : await api('/messages', 'POST', { subject: f.sb.value, body: f.bd.value });
          await load(); f.reset(); m.className = 'msg ok';
          m.innerHTML = (kind === 'reports' ? 'Reporte enviado. Los admins lo revisarán y te avisaremos.' : 'Mensaje enviado. Los admins lo leerán y, si hace falta, te responderán.') + (r?.id ? ` <button type="button" class="sm alt" id="undo">Deshacer</button>` : '');
          R.querySelector('#undo')?.addEventListener('click', async () => {
            try { await api(`/${kind}/${r.id}`, 'DELETE'); await load(); m.textContent = kind === 'reports' ? 'Reporte retirado.' : 'Mensaje retirado.'; } catch (er) { m.className = 'msg'; m.textContent = er.message; }
          });
        } catch (er) { m.textContent = er.message; }
        btn.disabled = false;
      };
    };
    await load(); draw();
  },
  async supportGo(prefill) { // la antigua página de Soporte ahora vive en Mensajes → Administradores
    if (!me) return views.support(prefill);
    if (prefill) { SUPPRE = prefill; SUPT = 'rep'; }
    MSUB = SUPT; location.replace('#/messages/admins');
  },
  async messages(key) {
    if (!me) return app.innerHTML = '<h1>Mensajes</h1><p class="sub">Inicia sesión para enviar mensajes a otros usuarios y a los administradores.</p><a class="btn" href="#/login">Iniciar sesión</a>';
    const admin = me.role === 'admin';
    let list = await api('/dms');
    const build = () => {
      const T = { admins: { key: 'admins', admins: true, title: 'Administradores', items: [], unread: 0, last: Infinity } };
      for (const d of list) {
        let k, o, team = false;
        if (d.to_admins || d.from_admins) {
          const uid = d.to_admins ? d.sender_id : d.recipient_id;
          if (uid === me.id || !admin) k = 'admins';
          else { o = { id: uid, ...(d.to_admins ? d.sender : d.recipient) }; k = 'team:' + (o.username || '?'); team = true; }
        } else {
          const mine = d.sender_id === me.id; o = { id: mine ? d.recipient_id : d.sender_id, ...(mine ? d.recipient : d.sender) }; k = '@' + (o.username || '?');
        }
        const t = T[k] ||= { key: k, team, other: o, title: o?.username || 'Usuario', items: [], unread: 0, last: 0 };
        t.items.push(d); if (k !== 'admins') t.last = Math.max(t.last, +new Date(d.created_at));
        if (!d.read_at && d.sender_id !== me.id && (d.recipient_id === me.id || (team && d.to_admins))) t.unread++;
      }
      return T;
    };
    let T = build(), th = key ? T[key] : null;
    if (key && !th) { // conversación nueva con alguien a quien aún no escribiste
      const nm = key.replace(/^@|^team:/, ''), team = key.startsWith('team:');
      try {
        if (!/^(@|team:)/.test(key) || (team && !admin)) throw new Error('Conversación no encontrada.');
        const u = await api('/users/' + enc(nm));
        if (u.id === me.id) throw new Error('No puedes enviarte mensajes a ti mismo.');
        th = T[key] = { key, team, other: u, title: u.username, items: [], unread: 0, last: Date.now() };
      } catch (er) { app.innerHTML = `<h1>Mensajes</h1><p class="msg">${esc(er.message)}</p><a class="back" href="#/messages">← Volver a Mensajes</a>`; return; }
    }
    const right = (t, d) => t.team ? d.from_admins : (d.sender_id === me.id && !d.from_admins); // mis mensajes van a la derecha
    const preview = t => { const d = t.items.at(-1); if (!d) return t.admins ? 'Notas, respuestas, tickets y reportes' : 'Escribe el primer mensaje'; return (right(t, d) ? 'Tú: ' : '') + d.body.replace(/\s+/g, ' ').slice(0, 60); };
    const conv = t => `<a class="conv${th && t.key === th.key ? ' on' : ''}${t.unread ? ' unread' : ''}" href="#/messages/${enc(t.key)}"${th && t.key === th.key ? ' aria-current="true"' : ''}>
      ${t.admins ? '<span class="av adm-av" aria-hidden="true">🛡️</span>' : avatar({ name: t.title, avatar: t.other?.avatar_url })}<span class="c-main"><b>${esc(t.title)}</b><small>${esc(preview(t))}</small></span>
      ${t.unread ? `<span class="cnt" aria-label="${t.unread} sin leer">${t.unread}</span>` : ''}</a>`;
    const convList = () => {
      const all = Object.values(T), mineT = all.filter(t => !t.team).sort((a, b) => b.last - a.last), teamT = all.filter(t => t.team).sort((a, b) => b.unread - a.unread || b.last - a.last);
      return `${mineT.map(conv).join('')}${admin ? `<p class="c-sec">🛡️ Bandeja de admins</p>${teamT.map(conv).join('') || '<p class="empty" style="padding:0 12px">Nadie ha escrito a los admins todavía.</p>'}` : ''}`;
    };
    const bub = (t, d) => {
      const r = right(t, d), who = d.from_admins ? `🛡️ Administradores${d.sender?.username ? ' · ' + esc(d.sender.username) : ''}` : r ? 'Tú' : esc(d.sender?.username || t.title);
      return `<div class="bub${r ? ' me' : ''}${d.from_admins ? ' team' : ''}"><div class="b-meta">${who} · <time>${fmt(d.created_at)}</time>${d.sender_id === me.id ? ` <button type="button" class="b-del" data-deldm="${d.id}" aria-label="Eliminar este mensaje" title="Eliminar">✕</button>` : ''}</div>
        ${d.ref ? `<div class="b-ref">${esc(d.ref)}</div>` : ''}<p>${esc(d.body)}</p></div>`;
    };
    const msgsHTML = t => t.items.length ? t.items.map(d => bub(t, d)).join('') : `<p class="empty m-empty">${t.admins ? 'Aquí te llegarán las notas de los admins sobre tus envíos y las respuestas a tus tickets. También puedes escribirles directamente.' : 'Todavía no hay mensajes. ¡Saluda!'}</p>`;
    const subTabs = [['chat', 'Chat'], ['rep', 'Reportar usuario'], ['msg', 'Abrir ticket'], ['mine', 'Mis tickets']];
    if (!th || !th.admins) MSUB = 'chat';
    app.innerHTML = `<h1>Mensajes</h1><p class="sub">Habla con otros usuarios y con los administradores.</p>
      <div class="msgs${th ? ' has-thread' : ''}">
        <aside class="mlist card" aria-label="Conversaciones"><form class="newdm" id="nd"><label for="ndu" class="sr">Escribir a un usuario</label><input id="ndu" placeholder="✎ Escribir a un usuario…" autocomplete="off" maxlength="30"><button class="sm" aria-label="Abrir conversación">Ir</button></form>
          <div class="msg" id="ndm" role="status"></div><nav id="convs" aria-label="Lista de conversaciones">${convList()}</nav></aside>
        <section class="mthread card" aria-label="Conversación">${th ? `
          <div class="mt-head"><a class="back mt-back" href="#/messages">← Conversaciones</a>
            <div class="mt-title">${th.admins ? '<span class="av adm-av" aria-hidden="true">🛡️</span>' : `<a href="${prof(th.title)}">${avatar({ name: th.title, avatar: th.other?.avatar_url })}</a>`}
              <div><h2>${th.admins ? 'Administradores' : `<a href="${prof(th.title)}">${esc(th.title)}</a>`}</h2><small>${th.admins ? 'Notas, respuestas, tickets y reportes' : th.team ? 'Bandeja de admins · respondes en nombre de los Administradores' : 'Mensajes privados'}</small></div></div>
            ${!th.admins && !th.team ? `<a class="btn alt sm" href="#/support/${enc(th.title)}">⚑ Reportar</a>` : ''}</div>
          ${th.admins ? `<div class="tabs mt-tabs" role="group" aria-label="Opciones">${subTabs.map(([k, t]) => `<button type="button" class="alt${MSUB === k ? ' on' : ''}" aria-pressed="${MSUB === k}" data-ms="${k}">${t}</button>`).join('')}</div>` : ''}
          ${MSUB === 'chat' ? `<div class="mmsgs" id="mmsgs" aria-live="polite">${msgsHTML(th)}</div>
          <form class="composer" id="mc"><label for="mtext" class="sr">Mensaje</label><textarea id="mtext" rows="1" maxlength="1000" placeholder="${th.team ? 'Responder como admins…' : 'Escribe un mensaje…'}" required></textarea><button aria-label="Enviar mensaje">Enviar</button></form>
          <div class="msg" id="mcm" role="status"></div>` : '<div id="msup"></div>'}` : '<p class="empty m-pick">Elige una conversación o escribe a un usuario.</p>'}</section>
      </div>`;

    // Abrir conversación con un usuario por su nombre
    $('#nd').onsubmit = async e => {
      e.preventDefault(); const v = $('#ndu').value.trim(); if (!v) return;
      try { const u = await api('/users/' + enc(v)); if (u.id === me.id) throw new Error('No puedes enviarte mensajes a ti mismo.'); location.hash = '#/messages/' + enc('@' + u.username); }
      catch (er) { $('#ndm').textContent = er.message; }
    };
    if (!th) return;
    app.querySelectorAll('[data-ms]').forEach(b => b.onclick = () => { MSUB = b.dataset.ms; if (MSUB !== 'chat') SUPT = MSUB; views.messages(key); });
    if (MSUB !== 'chat') { SUPT = MSUB; return views.support('', $('#msup')); }

    const box = $('#mmsgs'), ta = $('#mtext');
    const toBottom = () => { box.scrollTop = box.scrollHeight; };
    const markRead = async () => {
      const ids = th.items.filter(d => !d.read_at && d.sender_id !== me.id && (d.recipient_id === me.id || (th.team && d.to_admins))).map(d => d.id);
      if (!ids.length) return;
      try { await api('/dms', 'PUT', { ids }); ids.forEach(id => { const d = th.items.find(x => x.id === id); if (d) d.read_at = new Date().toISOString(); }); th.unread = 0; $('#convs').innerHTML = convList(); refreshMail(); } catch {}
    };
    const redraw = () => { const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 60; box.innerHTML = msgsHTML(th); $('#convs').innerHTML = convList(); if (atEnd) toBottom(); };
    toBottom(); markRead();
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; };
    ta.oninput = grow;
    ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#mc').requestSubmit(); } };
    $('#mc').onsubmit = async e => {
      e.preventDefault(); const btn = e.target.querySelector('button'), body = ta.value.trim(); if (!body) return;
      btn.disabled = true; $('#mcm').textContent = '';
      try {
        const d = await api('/dms', 'POST', th.admins ? { to: 'admins', body } : { uid: th.other.id, team: th.team, body });
        th.items.push({ ...d, sender: { username: me.username }, recipient: th.other }); th.last = Date.now(); list.push(th.items.at(-1));
        ta.value = ''; grow(); redraw(); toBottom();
      } catch (er) { $('#mcm').textContent = er.message; }
      btn.disabled = false; ta.focus();
    };
    box.onclick = async e => {
      const b = e.target.closest('[data-deldm]'); if (!b) return;
      if (!await confirmBox('¿Eliminar este mensaje? Desaparecerá para los dos.', 'Eliminar')) return;
      try { await api('/dms/' + b.dataset.deldm, 'DELETE'); th.items = th.items.filter(d => d.id !== +b.dataset.deldm); list = list.filter(d => d.id !== +b.dataset.deldm); redraw(); }
      catch (er) { toast(er.message); }
    };
    // Nuevos mensajes cada 15 segundos mientras la conversación esté abierta (sin borrar lo que escribes)
    clearInterval(MPOLL);
    MPOLL = setInterval(async () => {
      if (document.hidden || !location.hash.startsWith('#/messages') || !document.body.contains(box)) return;
      try { list = await api('/dms'); const nT = build(), cur = nT[th.key]; if (cur) { th.items = cur.items; } T = Object.assign(nT, { [th.key]: th }); redraw(); markRead(); } catch {}
    }, 15000);
  },
  async rules() {
    // Iconos (SVG en línea, heredan el color del texto)
    const ic = {
      eye: '<path d="M12 5C6.5 5 2.7 8.6 1.5 12c1.2 3.4 5 7 10.5 7s9.3-3.6 10.5-7C21.3 8.6 17.5 5 12 5zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9zm0-7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/>',
      mic: '<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11h-2z"/>',
      bar: '<path d="M3 13h2v8H3zm4-4h2v12H7zm4-6h2v18h-2zm4 9h2v9h-2zm4-4h2v13h-2z"/>',
      ok: '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3zm-1.2 14.2L7 12.4l1.4-1.4 2.4 2.4 4.8-4.8L17 10l-6.2 6.2z"/>',
      ban: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 0 1 6.3 12.9L7.1 5.7A8 8 0 0 1 12 4zM4 12c0-1.8.6-3.5 1.7-4.9l11.2 11.2A8 8 0 0 1 4 12z"/>',
      users: '<path d="M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1a4.2 4.2 0 0 1 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/>'
    };
    const svg = k => `<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true">${ic[k]}</svg>`;
    const R = [
      { ic: 'eye', t: 'Cheat Indicator siempre activado', d: 'Tus récords deben tener <b>SIEMPRE</b> el <b>Cheat Indicator</b> activado y visible en el vídeo.', c: 'Si no se ve, tu récord será rechazado.', lv: 'hard', lab: 'Rechazo seguro',
        ok: 'El Cheat Indicator se ve siempre o durante la pantalla final.', no: 'Lo tienes desactivado, oculto o recortado del vídeo.' },
      { ic: 'mic', t: 'Audio de tu micrófono', d: 'Tus récords deben incluir <b>SIEMPRE</b> el <b>audio de tu micrófono</b> (clicks y sonido ambiente).', c: 'Si no tiene audio del micrófono, probablemente tu récord será rechazado.', lv: 'soft', lab: 'Rechazo probable',
        ok: 'Se escuchan tus clicks durante el intento.', no: 'El vídeo solo tiene la música del juego o está en silencio.' },
      { ic: 'bar', t: 'Progresos superiores al 60 %', d: 'Si envías un <b>progreso</b> (no un 100 %), debe ser <b>superior al 60 %</b>.', c: 'Los progresos de 60 % o menos serán rechazados.', lv: 'hard', lab: 'Rechazo seguro', meter: true,
        ok: '61 %, 75 %, 99 %…', no: '60 % o menos.' },
      { ic: 'users', t: 'Community Levels, solo de miembros', d: 'La pestaña <a href="#/community">Community Levels</a> es exclusiva para niveles creados por <b>miembros del servidor de Discord</b>.', c: 'Si envías un nivel que no es tuyo o en el que no participaste, tu petición será rechazada.', lv: 'hard', lab: 'Rechazo seguro',
        ok: 'Un nivel que creaste tú o en el que colaboraste.', no: 'Un nivel que no es de tu propiedad o en el que no hayas participado.' },
      { ic: 'ok', t: 'CBF y FPS Bypass permitidos', d: 'Puedes usar <b>CBF</b> (Click Between Frames) y <b>FPS Bypass</b> en tus récords.', c: 'Los récords hechos con CBF o FPS Bypass son válidos.', lv: 'ok', lab: 'Permitido' },
      { ic: 'ban', t: 'Input Buffer y Dynamics prohibidos', d: 'Mods como <b>Input Buffer</b> o <b>Dynamics</b> están <b>completamente prohibidos</b>.', c: 'Si usas alguno de estos mods, tu récord será rechazado.', lv: 'hard', lab: 'Prohibido' }
    ];
    app.innerHTML = `<h1>Reglas</h1><p class="sub">Léelas antes de enviar un récord o un nivel. Los admins revisan cada envío con estas reglas.</p>
      <div class="rules-top card"><span>📋 <b>${R.length} reglas</b> para que tus envíos sean aceptados a la primera.</span><a class="btn sm" href="#/submit">Ir a Envíos</a></div>
      <section class="card rules-lunas" aria-labelledby="rl-lunas"><h2 id="rl-lunas">🌙 Lunas de Easy, Medium y Hard Demon</h2>
        <p>Cada nivel de las categorías Easy Demon, Medium Demon y Hard Demon tiene un valor fijo de lunas asignado al ingresar a la lista. Este valor no cambia cuando el nivel cambia de posición.</p>
        <p class="hint">Aclaración sobre las correcciones: si un valor se asignó por error, un administrador puede solicitar una corrección individual. La corrección exige un motivo y la aprueba otro administrador distinto; queda registrada con el valor anterior, el nuevo, quién la pidió y quién la aprobó, la fecha y el motivo. No hay recálculos globales, y una corrección solo cambia el nivel indicado.</p>
        <p class="hint">Extreme Demon e Insane Demon no dan lunas. Sus puntos dependen de su posición dentro de Extreme e Insane (top 150) y no cambian con esta regla.</p></section>
      <ol class="rulelist">${R.map((r, i) => `<li class="rule card lv-${r.lv}" aria-labelledby="rt${i}">
        <div class="rule-ic ic-${r.ic}">${svg(r.ic)}<span class="rule-n" aria-hidden="true">${i + 1}</span></div>
        <div class="rule-body"><p class="rule-k">Regla ${i + 1}</p><h2 id="rt${i}">${r.t}</h2><p>${r.d}</p>
          ${r.meter ? `<div class="meter" role="img" aria-label="Barra de progreso: hasta el 60 % se rechaza, desde el 61 % se acepta"><span class="m-no">0–60 % ✕</span><span class="m-ok">61–100 % ✓</span></div>` : ''}
          ${r.ok ? `<div class="rule-ex"><span class="ex ok"><b>✓ Válido:</b> ${r.ok}</span><span class="ex no"><b>✕ No válido:</b> ${r.no}</span></div>` : ''}
          <p class="rule-c"><span class="tag ${{ hard: 'rejected', soft: 'warn', ok: 'approved' }[r.lv]}">${r.lab}</span> ${r.c}</p></div></li>`).join('')}</ol>
      <div class="card rules-help"><div><b>¿Tienes dudas sobre alguna regla?</b><br><span class="hint" style="margin:0">Escríbeles a los admins desde Soporte y te responderán por notificación.</span></div><a class="btn alt sm" href="#/support" id="ask">Contactar admins</a></div>`;
    $('#ask').onclick = () => { SUPT = 'msg'; };
  },
  async login() {
    if (me) return location.hash = me.setup ? '#/setup' : '#/account';
    const mail = ic => `<svg viewBox="0 0 24 24" width="${ic}" height="${ic}" fill="currentColor" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5z"/></svg>`;
    const draw = () => {
      const err = loginError; loginError = '';
      let body;
      if (LSENT) body = `<div class="sent" role="status"><span class="sent-ic">${mail(30)}</span><h2>Revisa tu correo</h2>
          <p>${LSENT.kind === 'signup' ? 'Te enviamos un correo para <b>confirmar tu cuenta</b>' : LSENT.kind === 'login' ? 'Tu contraseña es correcta. Te enviamos un <b>enlace para entrar</b>' : 'Si existe una cuenta con ese correo, te enviamos un <b>enlace para cambiar la contraseña</b>'} a <b>${esc(LSENT.email)}</b>.</p>
          <p class="hint">${LSENT.kind === 'signup' ? 'Ábrelo y después podrás crear tu perfil.' : 'Ábrelo desde este dispositivo para entrar aquí.'} Si no lo ves en unos minutos, revisa la carpeta de spam.</p>
          <button type="button" class="alt" id="again" disabled>Reenviar correo</button> <button type="button" class="alt" id="other">Usar otro correo</button><div class="msg" id="lm" role="status"></div></div>`;
      else {
        const forms = {
          login: `<form id="lf" novalidate><label for="le">Correo electrónico</label><input id="le" name="le" type="email" autocomplete="email" required>
            ${pwField('lp', 'Contraseña', 'current-password')}<button>Iniciar sesión</button>
            <p class="hint lf-foot">Por seguridad, después de la contraseña te enviaremos un enlace a tu correo para confirmar que eres tú. <button type="button" class="linkbtn" id="forgot">¿Olvidaste tu contraseña?</button></p></form>`,
          signup: `<form id="lf" novalidate><label for="le">Correo electrónico</label><input id="le" name="le" type="email" autocomplete="email" required>
            ${pwField('lp', 'Contraseña <small>(mínimo 8 caracteres)</small>', 'new-password', 'minlength="8"')}${pwField('lp2', 'Repite la contraseña', 'new-password', 'minlength="8"')}
            <button>Crear cuenta</button><p class="hint lf-foot">Te enviaremos un correo para confirmar que eres tú. Después eliges tu nombre (no se puede cambiar) y tu foto.</p></form>`,
          forgot: `<form id="lf" novalidate><p class="hint" style="margin-top:0">Escribe tu correo y te enviaremos un enlace para elegir una contraseña nueva.</p><label for="le">Correo electrónico</label><input id="le" name="le" type="email" autocomplete="email" required>
            <button>Enviar enlace</button> <button type="button" class="alt" id="backlog">Volver</button></form>`
        };
        body = `${LT === 'forgot' ? '<h2 class="af-title">Recuperar contraseña</h2>' : `<div class="tabs auth-tabs" role="group" aria-label="Cuenta">${[['login', 'Iniciar sesión'], ['signup', 'Registrarse']].map(([k, t]) => `<button type="button" class="alt${LT === k ? ' on' : ''}" aria-pressed="${LT === k}" data-lt="${k}">${t}</button>`).join('')}</div>`}
          ${forms[LT]}<div class="msg" id="lm" role="status" aria-live="polite"></div>`;
      }
      app.innerHTML = `<div class="auth"><h1>${LT === 'signup' && !LSENT ? 'Crear cuenta' : 'Iniciar sesión'}</h1><p class="sub">Entra para enviar récords y niveles, escribir mensajes y tener tu perfil.</p>
        ${err ? `<p class="msg" role="alert">${esc(err)}</p>` : ''}
        <div class="card auth-card"><a class="btn discord wide" href="${SB}/auth/v1/authorize?provider=discord&redirect_to=${enc(SITE)}">Continuar con Discord</a>
          <div class="or"><span>o con tu correo</span></div>${body}</div></div>`;
      const m = $('#lm');
      if (LSENT) {
        const again = $('#again'); let left = 60;
        const tick = () => { if (!document.body.contains(again)) return clearInterval(tm); left--; again.textContent = left > 0 ? `Reenviar correo (${left} s)` : 'Reenviar correo'; again.disabled = left > 0; if (left <= 0) clearInterval(tm); };
        const tm = setInterval(tick, 1000); tick();
        again.onclick = async () => {
          again.disabled = true; m.className = 'msg'; m.textContent = '';
          try { await sendMail(LSENT.kind, LSENT.email); m.className = 'msg ok'; m.textContent = 'Correo reenviado.'; left = 61; const t2 = setInterval(() => { if (!document.body.contains(again)) return clearInterval(t2); left--; again.textContent = left > 0 ? `Reenviar correo (${left} s)` : 'Reenviar correo'; again.disabled = left > 0; if (left <= 0) clearInterval(t2); }, 1000); }
          catch (er) { m.textContent = er.message; again.disabled = false; }
        };
        $('#other').onclick = () => { LSENT = null; draw(); };
        return;
      }
      app.querySelectorAll('[data-lt]').forEach(b => b.onclick = () => { LT = b.dataset.lt; draw(); });
      $('#forgot')?.addEventListener('click', () => { LT = 'forgot'; draw(); });
      $('#backlog')?.addEventListener('click', () => { LT = 'login'; draw(); });
      eyes(app);
      $('#lf').onsubmit = async e => {
        e.preventDefault(); const f = e.target, btn = f.querySelector('button:not([type=button])'), email = f.le.value.trim();
        m.className = 'msg'; m.textContent = '';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { m.textContent = 'Escribe un correo válido.'; f.le.focus(); return; }
        if (LT !== 'forgot' && !f.lp.value) { m.textContent = 'Escribe tu contraseña.'; f.lp.focus(); return; }
        if (LT === 'signup') {
          if (f.lp.value.length < 8) { m.textContent = 'La contraseña debe tener al menos 8 caracteres.'; f.lp.focus(); return; }
          if (f.lp.value !== f.lp2.value) { m.textContent = 'Las contraseñas no coinciden.'; f.lp2.focus(); return; }
        }
        btn.disabled = true;
        try {
          if (LT === 'signup') {
            const d = await authApi(`signup?redirect_to=${enc(SITE)}`, { email, password: f.lp.value });
            if (d.access_token) { // el proyecto no pide confirmar el correo: entra directamente
              S = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: d.expires_at || Math.floor(Date.now() / 1000) + d.expires_in };
              store.setItem('sb', JSON.stringify(S)); me = await loadMe(); refreshBell(); location.hash = '#/setup'; return;
            }
            if (Array.isArray(d.identities ?? d.user?.identities) && !(d.identities ?? d.user?.identities).length) throw new Error(AUTH_ERR.user_already_exists);
            LSENT = { kind: 'signup', email };
          } else if (LT === 'login') {
            const d = await authApi('token?grant_type=password', { email, password: f.lp.value });
            authApi('logout?scope=local', null, { token: d.access_token }).catch(() => {}); // la contraseña es correcta: ahora se confirma con el correo
            await sendMail('login', email); LSENT = { kind: 'login', email };
          } else { await sendMail('forgot', email); LSENT = { kind: 'forgot', email }; }
          draw();
        } catch (er) { m.textContent = er.message; btn.disabled = false; }
      };
    };
    draw();
  },
  async setup() { // crear el perfil (cuentas con correo): nombre permanente y foto
    if (!me) return location.hash = '#/login';
    if (!me.setup) return location.hash = '#/account';
    let pic = null;
    app.innerHTML = `<div class="auth"><h1>Crea tu perfil</h1><p class="sub">¡Tu correo está confirmado! Último paso: elige cómo te verán los demás.</p>
      <form class="card auth-card" id="su" novalidate>
        <div class="su-av"><div id="avp" class="avp">${avatar({ name: '?' }, 1)}</div>
          <div><p class="su-l">Foto de perfil <small>(opcional)</small></p><label class="btn alt sm" for="avf">Elegir foto</label> <button type="button" class="sm ghost" id="avx" hidden>Quitar</button>
            <input type="file" id="avf" class="sr" accept="image/png,image/jpeg,image/webp"><p class="hint" style="margin:6px 0 0">JPG, PNG o WebP. Se recorta en cuadrado. Puedes cambiarla cuando quieras.</p></div></div>
        <label for="un">Nombre de jugador</label><input id="un" name="un" maxlength="20" required autocomplete="nickname" autocapitalize="off" spellcheck="false" placeholder="Ej: SubZax" aria-describedby="unh">
        <p class="hint" id="unh"><span id="unc">0</span>/20 · Letras, números, espacios, puntos, guiones y guiones bajos.</p>
        <div class="warnbox" role="note"><b>⚠️ Elige bien tu nombre:</b> no se puede cambiar después de crear el perfil. La foto sí.</div>
        <button>Crear perfil</button><div class="msg" id="sm" role="status" aria-live="polite"></div></form></div>`;
    const un = $('#un'), m = $('#sm'), prev = () => { if (!pic) $('#avp').innerHTML = avatar({ name: un.value.trim() || '?' }, 1); };
    un.oninput = () => { $('#unc').textContent = un.value.length; prev(); };
    $('#avf').onchange = async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return; m.className = 'msg'; m.textContent = '';
      try { pic = await squareImage(f); $('#avp').innerHTML = avatar({ name: '', avatar: pic.preview }, 1); $('#avx').hidden = false; } catch (er) { m.textContent = er.message; }
    };
    $('#avx').onclick = () => { pic = null; $('#avx').hidden = true; prev(); };
    $('#su').onsubmit = async e => {
      e.preventDefault(); const nm = un.value.trim().replace(/\s+/g, ' '), btn = e.target.querySelector('button:not([type=button])'); m.className = 'msg'; m.textContent = '';
      if (nm.length < 3) { m.textContent = 'El nombre debe tener entre 3 y 20 caracteres.'; un.focus(); return; }
      if (!/^[\p{L}\p{N}_ .-]+$/u.test(nm)) { m.textContent = 'Usa solo letras, números, espacios, puntos, guiones y guiones bajos.'; un.focus(); return; }
      if (!await confirmBox(`¿Usar el nombre «${nm}»? No podrás cambiarlo después.`, 'Sí, crear perfil')) return;
      btn.disabled = true;
      try {
        const r = await api('/setup', 'POST', { username: nm }); me.username = r.username; me.setup = false;
        let warn = '';
        if (pic) { try { await api('/avatar', 'POST', { blob: pic.blob }); } catch (er) { warn = ' No se pudo subir la foto: puedes intentarlo desde tu perfil.'; } }
        me = await loadMe(); nav(); location.hash = '#/account'; toast(`¡Perfil creado! Bienvenido, ${me.username}.${warn}`, !warn);
      } catch (er) { m.textContent = er.message; btn.disabled = false; }
    };
    un.focus();
  },
  async reset() { // elegir contraseña nueva desde el enlace del correo
    if (!S) return location.hash = '#/login';
    app.innerHTML = `<div class="auth"><h1>Nueva contraseña</h1><p class="sub">Elige una contraseña nueva para tu cuenta.</p>
      <form class="card auth-card" id="rf" novalidate>${pwField('np', 'Contraseña nueva <small>(mínimo 8 caracteres)</small>', 'new-password', 'minlength="8"')}${pwField('np2', 'Repite la contraseña', 'new-password', 'minlength="8"')}
      <button>Guardar contraseña</button><div class="msg" id="rm" role="status" aria-live="polite"></div></form></div>`;
    eyes(app);
    $('#rf').onsubmit = async e => {
      e.preventDefault(); const f = e.target, m = $('#rm'), btn = f.querySelector('button:not([type=button])'); m.className = 'msg'; m.textContent = '';
      if (f.np.value.length < 8) { m.textContent = 'La contraseña debe tener al menos 8 caracteres.'; return; }
      if (f.np.value !== f.np2.value) { m.textContent = 'Las contraseñas no coinciden.'; return; }
      btn.disabled = true;
      try { await authApi('user', { password: f.np.value }, { method: 'PUT', token: await token() }); toast('Contraseña cambiada.', true); location.hash = me?.setup ? '#/setup' : '#/account'; }
      catch (er) { m.textContent = er.message; btn.disabled = false; }
    };
  },
  async account() {
    if (!me) return location.hash = '#/login';
    const [p, subs, lsubs, sugs] = await Promise.all([api('/players/' + enc(me.username)), api('/submissions/mine'), api('/lvsubs/mine'), api('/suggest/mine')]);
    const pr = p.profile || {};
    const byMail = me.provider === 'email';
    app.innerHTML = profileHTML(p) + `<h2>Editar perfil</h2>${byMail ? `<div class="card photo-card"><div id="avp" class="avp">${avatar({ name: me.username, avatar: me.avatar }, 1)}</div>
        <div><p class="su-l">Foto de perfil</p><label class="btn alt sm" for="avf">Cambiar foto</label> ${me.avatar ? '<button type="button" class="sm ghost" id="avx">Quitar foto</button>' : ''}
        <input type="file" id="avf" class="sr" accept="image/png,image/jpeg,image/webp"><p class="hint" style="margin:6px 0 0">Tu nombre (<b>${esc(me.username)}</b>) no se puede cambiar.</p><div class="msg" id="avm" role="status"></div></div></div>` : ''}
      <form class="card" id="ep">${byMail ? '' : `<p class="sub" style="margin:0 0 6px">Tu foto de perfil se toma de tu cuenta de Discord. Si la cambiaste, <a href="${AUTH_URL}">actualízala aquí</a> (vuelves a entrar con Discord y se sincroniza).</p>`}
      <fieldset class="frames"><legend>Marco del perfil</legend>${[['', 'Sin marco'], ...Object.entries(FRAMES)].map(([k, n]) => `<label class="frm"><input type="radio" name="frame" value="${k}"${(pr.frame || '') === k ? ' checked' : ''}><span class="frm-sw${k ? ' fr fr-' + k : ''}" aria-hidden="true"></span><span>${n}</span></label>`).join('')}</fieldset>
      <label>Nota del perfil</label><textarea name="bio" rows="3" maxlength="300">${esc(pr.bio)}</textarea>
      <div class="grid">${Object.entries(socials).map(([k, n]) => `<div><label for="sl-${k}" class="soc-l soc-${k}">${socIcon(k)} ${n}</label><input id="sl-${k}" name="${k}" placeholder="https://..." value="${esc(pr.links?.[k])}"></div>`).join('')}</div>
      <button>Guardar perfil</button><div class="msg" id="pm2"></div></form>
      <h2>Mis envíos</h2><div class="card">${mySubs(subs, lsubs, sugs)}</div>
      ${byMail ? `<h2>Cuenta</h2><div class="card acc-row"><div><b>Correo</b><br><span class="hint" style="margin:0">${esc(me.email)}</span></div><button type="button" class="alt sm" id="chpw">Cambiar contraseña</button></div><div class="msg" id="pwm" role="status"></div>` : ''}
      <button id="out" class="ghost">Cerrar sesión</button>`;
    $('#avf')?.addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return; const m = $('#avm'); m.className = 'msg'; m.textContent = 'Subiendo…';
      try { const pic = await squareImage(f); await api('/avatar', 'POST', { blob: pic.blob }); await views.account(); toast('Foto actualizada.', true); } catch (er) { m.className = 'msg'; m.textContent = er.message; }
    });
    $('#avx')?.addEventListener('click', async () => {
      if (!await confirmBox('¿Quitar tu foto de perfil?', 'Quitar')) return;
      try { await rest(`profiles?id=eq.${me.id}`, { method: 'PATCH', headers: min, body: { avatar_url: null } }); me.avatar = ''; inv(); await views.account(); toast('Foto quitada.', true); } catch (er) { toast(er.message); }
    });
    $('#chpw')?.addEventListener('click', async e => {
      e.target.disabled = true; const m = $('#pwm');
      try { await sendMail('forgot', me.email); m.className = 'msg ok'; m.textContent = `Te enviamos un enlace a ${me.email} para elegir una contraseña nueva.`; }
      catch (er) { m.className = 'msg'; m.textContent = er.message; e.target.disabled = false; }
    });
    $('#ep').onchange = e => { // vista previa del marco al elegirlo
      if (e.target.name !== 'frame') return;
      const c = app.querySelector('.card.prof'), v = e.target.value; if (c) c.className = 'card prof' + (v ? ' fr fr-' + v : '');
    };
    $('#ep').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      try {
        await api('/profile', 'PUT', { bio: f.bio.value, frame: f.frame.value, links: Object.fromEntries(Object.keys(socials).map(k => [k, f[k].value])) });
        await views.account(); $('#pm2').className = 'msg ok'; $('#pm2').textContent = 'Perfil guardado.';
      } catch (er) { $('#pm2').textContent = er.message; }
    };
    $('#out').onclick = async () => { if (!await confirmBox('¿Quieres cerrar sesión?', 'Cerrar sesión')) return; await api('/logout', 'POST'); me = null; location.hash = '#/'; nav(); refreshBell(); };
  },
  async admin() {
    if (me?.role !== 'admin') return app.innerHTML = '<h1>Acceso denegado</h1>';
    const [pend, lpend, spend, bansAll, rpend, minbox, hist, dmu] = await Promise.all([api('/submissions/pending'), api('/lvsubs/pending'), api('/suggest/pending'), api('/bans/active'), api('/reports/pending'), api('/messages/inbox'), api('/history').catch(() => null), api('/dms/unread').catch(() => ({ team: 0 }))]);
    const bans = bansAll.filter(b => !b.ends_at || new Date(b.ends_at) > new Date());
    const main = levels;
    const opts = list => list.map(l => `<option value="${l.id}">#${l.position} ${esc(l.name)}</option>`).join('');
    const empty = t => `<p class="empty">${t}</p>`;
    const head = (title, n) => `<h2 class="ah">${title}${n === undefined ? '' : ` <span class="pill">${n}</span>`}</h2>`;
    const fl = (label, input) => `<label class="fl"><span>${label}</span>${input}</label>`;
    const user = u => `<a href="${prof(u)}">${esc(u)}</a>`;
    const note = (ph, name = 'data-note', len = 300) => `<input ${name} aria-label="${ph}" placeholder="${ph}" maxlength="${len}">`;
    const levelOpts = s => { // preselecciona el nivel de la lista a la que se envió el récord
      const hit = l => norm(l.name) === norm(s.level_name), pick = levels.find(hit);
      const o = l => `<option value="${l.id}"${pick && pick.id === l.id ? ' selected' : ''}>#${l.position} ${esc(l.name)}</option>`;
      return `<option value="">(no añadir a ninguna lista)</option>${main.map(o).join('')}`;
    };
    // ===== Revisión: tarjetas con miniatura del vídeo y filtros =====
    const since = d => { const m = Math.max(1, Math.round((Date.now() - new Date(d)) / 6e4)); return m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`; };
    const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
    const KIND = { main: ['🏆', 'Lista'], lvl: ['🧩', 'Community'], sug: ['💡', 'Sugerencia'] };
    const rvThumb = (video, kind, label, none) => { // miniatura: la de YouTube; si es otro sitio (Medal…), un recuadro con el nombre del sitio
      const id = ytId(video), ok = /^https?:\/\//.test(video || ''), [ic, kn] = KIND[kind];
      const inner = `<span class="rv-kind k-${kind}">${ic} ${kn}</span>${ok ? '<span class="rv-play" aria-hidden="true">▶</span>' : ''}${id ? '' : `<span class="rv-none">${ok ? `Ver vídeo<small>${esc(host(video))}</small>` : none}</span>`}`;
      const st = id ? ` style="background-image:url(https://img.youtube.com/vi/${id}/mqdefault.jpg)"` : '';
      return ok ? `<a class="rv-th${id ? '' : ' nov'}"${st} href="${esc(video)}" target="_blank" rel="noopener nofollow" aria-label="${label}">${inner}</a>` : `<div class="rv-th nov">${inner}</div>`;
    };
    const rvWho = x => { const u = x.profiles?.username || '?'; return `<div class="rv-who">${avatar({ name: u, avatar: x.profiles?.avatar_url || '' })}<span>${user(u)}<small> · ${since(x.created_at)}</small></span>${dcTag(x)}</div>`; };
    const rvActs = (extra = '') => `<div class="rv-f">${extra}${note('Nota para el jugador (opcional)')}<div class="rv-btns"><button class="sm" data-act="accepted">✓ Aceptar</button><button class="sm ghost" data-act="rejected">✕ Rechazar</button><button class="sm alt" data-act="note">Enviar nota</button></div></div>`;
    const recItem = s => { const k = 'main', done = s.percent === 100;
      return `<article class="card rv" data-s="${s.id}" data-k="${k}" data-src="${s.source === 'discord' ? 'discord' : 'web'}">
      ${rvThumb(s.video, k, `Ver el vídeo de ${esc(s.profiles?.username)} en ${esc(s.level_name)}`, 'Sin vídeo')}
      <div class="rv-b">${rvWho(s)}<h3 class="rv-t">${esc(s.level_name)}</h3>
        <div class="rv-tags"><span class="tag ${done ? 'approved' : 'prog'}">${done ? 'Completado · 100 %' : `Progreso · ${s.percent} %`}</span><span class="rv-what">Récord de la ${KIND[k][1]}</span></div>
        ${s.notes ? `<p class="rv-q"><b>Nota del jugador:</b> ${esc(s.notes)}</p>` : ''}${s.mod_note ? `<p class="rv-q mine"><b>Tu nota:</b> ${esc(s.mod_note)}</p>` : ''}</div>
      ${rvActs(`<label class="rv-lv"><span>Añadir a</span><select data-lv aria-label="Nivel donde añadir el récord">${levelOpts(s)}</select></label>`)}
      ${!levels.some(l => norm(l.name) === norm(s.level_name)) ? `<section class="rv-aredl" data-ar="${s.id}" aria-label="Auto-fill con la AREDL" aria-live="polite"><p class="ar-load">${AREDL_ICON} <b>${esc(s.level_name)}</b> no está en la Lista. Buscándolo en la AREDL…</p></section>` : ''}</article>`; };
    const lvlItem = l => `<article class="card rv" data-l="${l.id}" data-k="lvl" data-src="${l.source === 'discord' ? 'discord' : 'web'}">
      ${rvThumb(l.video, 'lvl', `Ver el vídeo showcase de ${esc(l.name)}`, 'Sin vídeo showcase')}
      <div class="rv-b">${rvWho(l)}<h3 class="rv-t">${esc(l.name)}</h3>
        <div class="rv-tags"><span class="tag ${dcls(l.difficulty)}">${esc(l.difficulty)}</span><span class="rv-what">por ${esc(l.creator)} · ID ${esc(l.gd_id)}</span></div>
        ${l.mod_note ? `<p class="rv-q mine"><b>Tu nota:</b> ${esc(l.mod_note)}</p>` : ''}</div>
      ${rvActs()}</article>`;
    const sugItem = g => `<article class="card rv" data-g="${g.id}" data-k="sug" data-src="${g.source === 'discord' ? 'discord' : 'web'}">
      ${rvThumb(g.video, 'sug', `Ver el showcase de ${esc(g.name)}`, 'Sin showcase')}
      <div class="rv-b">${rvWho(g)}<h3 class="rv-t">${esc(g.name)}</h3>
        <div class="rv-tags"><span class="tag ${dcls(g.difficulty)}">${esc(g.difficulty)}</span><span class="rv-what">por ${esc(g.creator)} · ID ${esc(g.gd_id)}</span></div>
        <p class="rv-to">Sugerido para: <span class="tag">🏆 Lista</span></p>
        ${g.mod_note ? `<p class="rv-q mine"><b>Tu nota:</b> ${esc(g.mod_note)}</p>` : ''}</div>
      ${rvActs()}<div class="rv-fill"><span>¿Lo vas a añadir? Rellena el formulario con estos datos:</span><button type="button" class="sm alt" data-fill="list">🏆 Añadir a la Lista</button></div></article>`;
    const allPend = [...pend.map(s => ({ t: s.created_at, h: recItem(s) })), ...lpend.map(l => ({ t: l.created_at, h: lvlItem(l) })), ...spend.map(g => ({ t: g.created_at, h: sugItem(g) }))].sort((a, b) => new Date(a.t) - new Date(b.t)); // los más antiguos primero
    const nF = { all: pend.length + lpend.length + spend.length, main: pend.length, lvl: lpend.length, sug: spend.length, dc: [...pend, ...lpend, ...spend].filter(x => x.source === 'discord').length };
    const RFS = [['all', 'Todos'], ['main', '🏆 Lista'], ['lvl', '🧩 Community Levels'], ['sug', '💡 Sugerencias'], ['dc', `${nic('discord', 14)} Desde Discord`]];
    if (!RFS.some(f => f[0] === RF)) RF = 'all';
    const reviewPanel = `<div class="rvbar"><h2 class="ah">Pendientes de revisar <span class="pill">${nF.all}</span></h2><p class="hint">Los más antiguos salen primero. Toca la miniatura para abrir el vídeo.</p>
      <div class="rvf" role="group" aria-label="Filtrar envíos">${RFS.map(([k, t]) => `<button type="button" class="chip" data-rf="${k}" aria-pressed="${RF === k}">${t} <span class="n">${nF[k]}</span></button>`).join('')}</div></div>
      <div class="rvlist">${allPend.map(x => x.h).join('')}</div><p class="empty" id="rvnone" hidden></p>`;
    const repItem = r => `<article class="card it" data-r="${r.id}"><div class="it-h"><b>${user(r.reported_name)}</b> <span class="tag reason">${esc(r.reason)}</span> reportado por ${user(r.profiles?.username)} · ${fmt(r.created_at)}</div>
      <p class="it-n" style="white-space:pre-wrap">${esc(r.details)}</p>${r.evidence ? `<a href="${esc(r.evidence)}" target="_blank" rel="noopener nofollow">Ver evidencia</a>` : ''}
      <div class="it-f">${note('Nota para quien reportó (opcional)', 'data-note', 500)}<button class="sm" data-ra="resolved">Resolver</button><button class="sm alt" data-ra="dismissed">Descartar</button></div></article>`;
    const msgItem = m => `<article class="card it" data-m="${m.id}"><div class="it-h"><b>${esc(m.subject)}</b> <span class="tag ${m.status === 'unread' ? 'new' : 'read'}">${m.status === 'unread' ? 'Nuevo' : 'Leído'}</span> de ${user(m.profiles?.username)} · ${fmt(m.created_at)}</div>
      <p class="it-n" style="white-space:pre-wrap">${esc(m.body)}</p>
      <div class="it-f">${note('Respuesta (le llegará como notificación)', 'data-reply', 1000)}<button class="sm" data-ma="reply">Responder</button><button class="sm alt" data-ma="read">Marcar leído</button><button class="sm ghost" data-ma="close">Archivar</button></div></article>`;
    const dif = list => `<select name="df">${list.map(d => `<option>${d}</option>`).join('')}</select>`;
    const fLevel = `<form class="card af" id="nl" aria-label="Añadir un nivel a la Lista"><div class="arbox"><button type="button" class="sm alt" id="arfill">${AREDL_ICON} Auto-rellenar con la AREDL</button><small>Solo extreme demons: escribe el nombre o el ID y pulsa el botón.</small><p class="arhint" id="arhint" role="status"></p></div>
      ${fl('Nombre', '<input name="nm" required maxlength="60">')}${fl('Posición (vacío = al final)', '<input name="ps" type="number" min="1">')}${fl('Creador', '<input name="cr" maxlength="60">')}${fl('ID en Geometry Dash', '<input name="gd" inputmode="numeric">')}${fl('Dificultad', `<select name="df"><option value="">Sin dificultad</option>${DEMONS.map(d => `<option>${d}</option>`).join('')}</select>`)}${fl('Vídeo (YouTube)', '<input name="vd">')}<input type="hidden" name="ap"><button>Añadir nivel</button></form>`;
    const fPlayer = (id, list, label) => `<form class="card af" id="${id}" aria-label="${label}">${fl('Nivel', `<select name="lv" required>${opts(list) || '<option value="">(todavía no hay niveles)</option>'}</select>`)}${fl('Jugador', '<input name="us" required maxlength="30">')}${fl('Porcentaje', '<input name="pc" type="number" min="1" max="100" value="100" required>')}${fl('Vídeo (opcional)', '<input name="vd" placeholder="https://...">')}<button>Añadir jugador</button></form>`;
    const fComm = `<form class="card af" id="nc" aria-label="Añadir un nivel de la comunidad">${fl('Nombre', '<input name="nm" required maxlength="60">')}${fl('Creador', '<input name="cr" required maxlength="60">')}${fl('ID en Geometry Dash', '<input name="gd" inputmode="numeric" required>')}${fl('Dificultad', dif(DIFFS))}${fl('Vídeo de YouTube (opcional)', '<input name="vd" placeholder="https://youtube.com/...">')}${fl('Enviado por (opcional)', '<input name="by" placeholder="Nombre de perfil">')}<button>Añadir nivel</button></form>`;
    const fBan = `<form class="card af" id="bn" aria-label="Banear a un usuario">${fl('Usuario (nombre de perfil)', '<input name="us" required>')}${fl('Duración', '<select name="h"><option value="1">1 hora</option><option value="24">1 día</option><option value="168">7 días</option><option value="720">30 días</option><option value="">Permanente</option></select>')}${fl('Razón', '<input name="rs" required maxlength="300">')}<button>Banear</button></form>`;
    const mrow = l => `<div class="mrow" data-d="${esc(l.difficulty || '')}" data-q="${esc((l.name + ' ' + l.creator + ' ' + l.gdId).toLowerCase())}">
      <a class="m-th" ${thumb(l)} href="#/level/${l.id}" aria-label="Abrir ${esc(l.name)}"><span class="lvl-pos">#${l.position}</span></a>
      <div class="m-info"><a class="m-name" href="#/level/${l.id}">${esc(l.name)}</a><small>por ${esc(l.creator) || '—'} · ID ${esc(l.gdId) || '—'} · ${l.moons ? '🌙 ' + l.moons : l.points + ' pts'}${l.difficulty ? ` <span class="tag ${dcls(l.difficulty)}">${esc(l.difficulty)}</span>` : ''}${l.difficulty === 'Extreme Demon' && l.aredlPos ? ` · AREDL #${l.aredlPos}` : ''}</small></div>
      <div class="m-act"><button class="sm alt" data-edl="${l.id}" aria-label="Editar ${esc(l.name)}">Editar</button><button class="sm" data-mv="${l.id}" aria-label="Mover ${esc(l.name)}">Mover</button><button class="sm ghost" data-del="${l.id}" aria-label="Eliminar ${esc(l.name)}">Eliminar</button></div>
      <details class="m-v"><summary>Victors y progreso (${l.victors.length})</summary><div class="chips">${l.victors.map(v => `<span class="chip"><a href="${prof(v.user)}">${esc(v.user)}</a> <span class="tag ${v.percent === 100 ? 'approved' : 'prog'}">${v.percent}%</span><button class="sm alt" data-edv="${v.id}" aria-label="Editar victor de ${esc(v.user)}">Editar</button><button class="sm ghost" data-rm="${v.id}" aria-label="Quitar a ${esc(v.user)}">Quitar</button></span>`).join('') || '<span class="empty">Sin jugadores todavía</span>'}</div></details></div>`;
    const manage = (id, title, list) => `${head(title, list.length)}<input class="mfilter" type="search" data-mf="${id}" placeholder="Filtrar por nombre, creador o ID" aria-label="Filtrar ${title}"><div id="${id}">${list.map(mrow).join('') || empty('Todavía no hay niveles.')}</div>`;
    const hstat = { accepted: ['Aceptado', 'approved'], rejected: ['Rechazado', 'rejected'], resolved: ['Resuelto', 'approved'], dismissed: ['Descartado', 'rejected'], read: ['Leído', 'read'], closed: ['Respondido / archivado', 'approved'] };
    const htag = st => `<span class="tag ${hstat[st]?.[1] || ''}">${hstat[st]?.[0] || esc(st)}</span>`;
    const when = x => x.reviewed_at || x.lifted_at ? ` · ${fmt(x.reviewed_at || x.lifted_at)}` : '';
    const hrow = (kind, main, url, label = 'Revertir', hint = 'Vuelve a quedar pendiente') => `<li class="irow"><div class="irow-main"><span class="kind">${kind}</span>${main}</div><button class="sm alt" data-rv="${url}" title="${hint}">${label}</button></li>`;
    const hsec = (title, list) => `${head(title, list.length)}${list.length ? `<ul class="ilist card">${list.join('')}</ul>` : empty('Nada por aquí todavía.')}`;
    const H2 = { recs: [], lvls: [], reps: [], msgs: [], bans: [], sugs: [], ...(hist || {}) };
    const histPanel = `<p class="hint">Lo último que revisaron los admins. <b>Revertir</b> lo devuelve a pendiente y deshace sus cambios (por ejemplo, quita de la lista el récord que se añadió al aceptarlo).</p>
      ${hsec('Récords revisados', H2.recs.map(x => hrow('Récord', `${user(x.profiles?.username)} → <b>${esc(x.level_name)}</b>${dcTag(x)} <span class="tag ${(x.percent ?? 100) < 100 ? 'prog' : 'approved'}">${x.percent ?? 100}%</span> ${htag(x.status)}<small>${x.mod_note ? 'Nota: ' + esc(x.mod_note) : ''}${when(x)}</small>`, `/submissions/${x.id}/revert`)))}
      ${hsec('Niveles revisados', H2.lvls.map(x => hrow('Nivel', `<b>${esc(x.name)}</b>${dcTag(x)} por ${esc(x.creator)} · enviado por ${user(x.profiles?.username)} ${htag(x.status)}<small>${x.status === 'accepted' ? 'Está en Community Levels' : ''}${when(x)}</small>`, `/lvsubs/${x.id}/revert`)))}
      ${hsec('Sugerencias revisadas', H2.sugs.map(x => hrow('Sugerencia', `<b>${esc(x.name)}</b> <span class="tag ${dcls(x.difficulty)}">${esc(x.difficulty)}</span> para ${sugTo(x)} · de ${user(x.profiles?.username)} ${htag(x.status)}<small>${when(x).replace(/^ · /, '')}</small>`, `/suggest/${x.id}/revert`)))}
      ${hsec('Reportes revisados', H2.reps.map(x => hrow('Reporte', `<b>${esc(x.reported_name)}</b> <span class="tag reason">${esc(x.reason)}</span> ${htag(x.status)}<small>de ${esc(x.profiles?.username)}${when(x)}</small>`, `/reports/${x.id}/revert`)))}
      ${hsec('Mensajes atendidos', H2.msgs.map(x => hrow('Mensaje', `<b>${esc(x.subject)}</b> de ${user(x.profiles?.username)} ${htag(x.status)}<small>${x.reply ? 'Respuesta: ' + esc(x.reply) : ''}${when(x)}</small>`, `/messages/${x.id}/revert`, 'Revertir', x.status === 'read' ? 'Vuelve a quedar sin leer' : 'Se reabre y se borra la respuesta')))}
      ${hsec('Baneos quitados', H2.bans.map(x => hrow('Baneo', `<b>${esc(x.profiles?.username)}</b> · ${esc(x.reason)}<small>${x.ends_at ? 'hasta ' + fmt(x.ends_at) : 'permanente'}${when(x)}</small>`, `/bans/${x.id}/restore`, 'Volver a banear', 'Restaura el baneo')))}`;
    const DF = [['', 'Todos'], ['Extreme Demon', 'Extreme'], ['Insane Demon', 'Insane'], ['Easy Demon', 'Easy'], ['Medium Demon', 'Medium'], ['Hard Demon', 'Hard']];
    const manageAll = () => `${head('Gestionar la lista', levels.length)}<div class="chips" role="group" aria-label="Filtrar por dificultad">${DF.map(([v, t]) => `<button type="button" class="sm alt" aria-pressed="${MDIFF === v}" data-dfilt="${v}">${t}</button>`).join('')}</div><input class="mfilter" type="search" data-mf="m-list" placeholder="Filtrar por nombre, creador o ID" aria-label="Filtrar la lista"><div id="m-list">${main.map(mrow).join('') || empty('Todavía no hay niveles.')}</div>`;
    const P = {
      history: histPanel,
      review: reviewPanel,
      support: `<div class="card it dmcard"><span>✉ <b>Mensajes a los admins</b> · ${dmu.team ? `<span class="cnt">${dmu.team}</span> sin leer` : 'nada sin leer'}</span><a class="btn sm" href="#/messages">Abrir bandeja</a></div>${head('Reportes pendientes', rpend.length)}${rpend.map(repItem).join('') || empty('No hay reportes pendientes.')}${head('Mensajes de usuarios', minbox.length)}${minbox.map(msgItem).join('') || empty('No hay mensajes pendientes.')}`,
      bans: `${head('Baneos')}${fBan}${head('Baneos activos', bans.length)}<ul class="bans">${bans.map(b => `<li class="ban"><span><b>${esc(b.profiles?.username)}</b> · ${b.ends_at ? 'hasta ' + fmt(b.ends_at) : 'permanente'} · ${esc(b.reason)}</span><button class="sm alt" data-unban="${b.id}" aria-label="Quitar baneo a ${esc(b.profiles?.username)}">Quitar baneo</button></li>`).join('')}</ul>${bans.length ? '' : empty('No hay baneos activos.')}`,
      list: `<div class="two"><section>${head('Añadir un nivel a la lista')}${fLevel}</section><section>${head('Añadir jugador a un nivel')}${fPlayer('pl', main, 'Añadir jugador a un nivel de la lista')}</section></div><div class="card arsync"><div><b>${AREDL_ICON} Caras de dificultad con la AREDL</b><p class="hint">Los niveles de la Lista que están en la AREDL llevan la cara de <b>Extreme Demon</b> (y su puesto en la AREDL); los demás, la de <b>Insane Demon</b>. Los Easy, Medium y Hard Demon no se tocan. Se revisa sola cada vez que abres el panel; este botón lo hace al momento. No cambia el orden de tu Lista.</p></div><button type="button" class="sm alt" id="arsync">Actualizar con la AREDL</button></div>${manageAll()}`,
      gddl: gddlPanel(),
      lunas: lunasPanel(),
      community: `${head('Añadir un nivel de la comunidad')}${fComm}`
    };
    const tabs = [['review', 'Revisión', pend.length + lpend.length + spend.length], ['support', 'Soporte', rpend.length + minbox.length + (dmu.team || 0)], ['bans', 'Baneos'], ['list', 'Lista'], ['gddl', 'GDDL'], ['lunas', 'Lunas'], ['community', 'Comunidad'], ['history', 'Historial']];
    if (me.owner) { tabs.push(['admins', 'Admins']); P.admins = `${head('Administradores')}<form class="card af" id="ad" aria-label="Dar o quitar rango de admin">${fl('Nombre de perfil', '<input name="us" required>')}<button>Dar rango admin</button><button type="button" class="alt" id="adx">Quitar rango admin</button></form>
      ${head('Bot de Discord')}<div class="card botcard"><p class="hint" style="margin:0 0 10px">Con el bot, los jugadores envían récords y niveles desde Discord con <b>/enviar</b>. Llegan a <b>Revisión</b> con la etiqueta <span class="tag discord">Discord</span>.</p>
        <label for="boturl">1. URL para Discord <small>(Developer Portal → General Information → Interactions Endpoint URL)</small></label>
        <div class="copyrow"><input id="boturl" readonly value="${esc(SB)}/functions/v1/discord-bot"><button type="button" class="alt sm" id="botcopy">Copiar</button></div>
        <p class="su-l" style="margin:14px 0 6px">2. Crear o actualizar los comandos en Discord</p>
        <button type="button" class="sm" id="botreg">Registrar comandos del bot</button><div class="msg" id="botmsg" role="status" aria-live="polite"></div></div>`; }
    if (!tabs.some(t => t[0] === AT)) AT = 'review';
    const flashNow = AFLASH, undoNow = AUNDO; AFLASH = ''; AUNDO = null;
    app.innerHTML = `<div id="adm" class="adm"><h1>Panel de administración</h1><p class="sub">Revisa envíos, gestiona las listas y modera la comunidad.</p>
      <div id="admsg" class="msg${flashNow ? ' ok' : ''}" role="status" aria-live="polite">${esc(flashNow)}${undoNow ? ' <button type="button" class="sm alt" data-undo="1">Deshacer</button>' : ''}</div>
      <div class="atabs" role="tablist" aria-label="Secciones del panel">${tabs.map(([k, t, n]) => `<button type="button" class="at" role="tab" id="t-${k}" aria-controls="p-${k}" aria-selected="${AT === k}" tabindex="${AT === k ? 0 : -1}" data-at="${k}">${t}${n ? ` <span class="cnt" aria-label="${n} pendientes">${n}</span>` : ''}</button>`).join('')}</div>
      ${tabs.map(([k]) => `<div role="tabpanel" id="p-${k}" aria-labelledby="t-${k}" tabindex="0"${AT === k ? '' : ' hidden'}>${P[k]}</div>`).join('')}</div>`;

    const adm = $('#adm');
    const applyRF = () => { // muestra solo los envíos del filtro elegido (sin recargar, así no se pierden las notas escritas)
      let n = 0;
      adm.querySelectorAll('.rvlist .rv').forEach(c => { const on = RF === 'all' || (RF === 'dc' ? c.dataset.src === 'discord' : c.dataset.k === RF); c.hidden = !on; n += on; });
      adm.querySelectorAll('[data-rf]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.rf === RF)));
      const e = $('#rvnone'); if (e) { e.hidden = n > 0; e.textContent = RF === 'all' ? 'No hay envíos pendientes. ¡Todo al día!' : 'No hay envíos pendientes con este filtro.'; }
    };
    applyRF();
    // ===== Auto-fill con la AREDL para récords de niveles que no están en la Lista (solo extreme demons) =====
    const AR = {}; // datos encontrados por envío
    const arPanel = async (box, q) => {
      const sid = box.dataset.ar, s = pend.find(x => String(x.id) === sid); if (!s) return;
      const retry = (msg, cls) => `<p class="ar-msg ${cls || ''}">${msg}</p><div class="ar-retry"><input data-arq-in aria-label="Buscar en la AREDL con otro nombre o ID" placeholder="Probar con otro nombre o ID" value="${esc(q || s.level_name)}" maxlength="60"><button type="button" class="sm alt" data-arq>Buscar</button></div>`;
      box.innerHTML = `<p class="ar-load">${AREDL_ICON} Buscando <b>${esc(q || s.level_name)}</b> en la AREDL…</p>`;
      try {
        const hit = await aredlFind(q || s.level_name);
        if (!hit) { box.innerHTML = retry(`${AREDL_ICON} <b>${esc(q || s.level_name)}</b> no aparece en la AREDL. El auto-fill solo funciona con <b>extreme demons</b>: si no lo es, añádelo a mano en la pestaña <b>Lista</b>. Si el nombre está mal escrito, prueba otra vez:`, 'warn'); return; }
        if (levels.some(l => aredlMatch([hit], l.name, l.gdId))) { box.innerHTML = retry(`<b>${esc(hit.name)}</b> ya está en la Lista. Elige ese nivel en «Añadir a» y acepta el récord.`, 'warn'); return; }
        const [info, spot] = await Promise.all([aredlInfo(hit), aredlSpot(hit.position, main)]); AR[sid] = info;
        const near = x => x ? `#${x.l.position} ${esc(x.l.name)}${x.p ? ` (AREDL #${x.p})` : ''}` : '';
        box.innerHTML = `<div class="ar-h"><span class="ar-face d-extreme-demon" aria-hidden="true"></span><div><b>Auto-fill con la AREDL</b><div class="ar-tags"><span class="tag d-extreme-demon">Extreme Demon</span><span class="tag ar-rank">AREDL #${hit.position}</span>${info.legacy ? '<span class="tag warn">Legacy en la AREDL</span>' : ''}</div></div></div>
          <p class="ar-spot">Puesto sugerido en la Lista: <b>#${spot.position}</b>${spot.above ? ` — debajo de ${near(spot.above)}` : ' — será el nuevo #1'}${spot.below ? `${spot.above ? ' y' : ' —'} encima de ${near(spot.below)}` : spot.above ? ' (al final de los extreme demons)' : ''}.</p>
          <div class="ar-grid"><label>Nombre<input data-af="nm" value="${esc(info.name)}" maxlength="60"></label><label>Puesto<input data-af="ps" type="number" min="1" value="${spot.position}"></label>
            <label>ID<input data-af="gd" inputmode="numeric" value="${esc(info.gdId)}"></label><label class="arcr">Creador<input data-af="cr" value="${esc(info.creator)}" maxlength="60"></label>
            <label class="wide">Vídeo showcase${info.verifier ? ` <small>(verificación de ${esc(info.verifier)})</small>` : ''}<input data-af="vd" value="${esc(info.video)}"></label></div>
          <div class="ar-acts"><button type="button" class="sm" data-arok>✓ Añadir a la Lista y aceptar el récord</button>${info.video ? `<a class="btn alt sm" href="${esc(info.video)}" target="_blank" rel="noopener">Ver showcase</a>` : ''}</div>
          <small class="ar-src">Datos de aredl.net. Revísalos antes de confirmar: puedes cambiar cualquier campo.</small>`;
      } catch (er) { box.innerHTML = retry(esc(er.message), 'bad'); }
    };
    adm.querySelectorAll('.rv-aredl').forEach(b => arPanel(b));
    if (!AUTO_AR && main.length) { AUTO_AR = true; // revisa en segundo plano que todos los niveles de la Lista tengan su cara (Extreme / Insane)
      aredlAll().then(L => { const items = aredlPlan(L, main); if (!items.length) return;
        return api('/levels/0/aredl', 'PUT', { items }).then(async () => { levels = await api('/levels'); if ($('#admsg')) flash('Caras de dificultad al día: ' + planMsg(items), true); }); }).catch(() => { AUTO_AR = false; });
    }
    adm.addEventListener('click', async e => {
      const b = e.target.closest('[data-arq],[data-arok],#arfill,#arsync'); if (!b) return;
      if (b.dataset.arq !== undefined) { const box = b.closest('.rv-aredl'); return arPanel(box, box.querySelector('[data-arq-in]').value.trim()); }
      if (b.dataset.arok !== undefined) {
        const box = b.closest('.rv-aredl'), card = b.closest('[data-s]'), sid = card.dataset.s, v = k => box.querySelector(`[data-af="${k}"]`).value.trim();
        const note = card.querySelector('[data-note]')?.value || '', aredl = (await aredlFind(v('gd') || v('nm')).catch(() => null))?.position || '';
        return run(async () => { const r = await api('/levels', 'POST', { name: v('nm'), position: v('ps'), creator: v('cr'), gdId: v('gd'), video: v('vd'), difficulty: 'Extreme Demon', aredlPos: aredl }); await api(`/submissions/${sid}`, 'PUT', { action: 'accepted', note, levelId: r.id }); },
          `"${v('nm')}" añadido a la Lista en el puesto #${v('ps') || '?'} y récord aceptado.`);
      }
      if (b.id === 'arfill') { // formulario "Añadir un nivel a la Lista"
        const f = $('#nl'), h = $('#arhint'), q = f.nm.value.trim() || f.gd.value.trim();
        if (!q) { h.className = 'arhint bad'; h.textContent = 'Escribe primero el nombre o el ID del nivel.'; return f.nm.focus(); }
        h.className = 'arhint'; h.textContent = 'Buscando en la AREDL…'; b.disabled = true;
        try {
          const hit = await aredlFind(q, f.gd.value.trim());
          if (!hit) { h.className = 'arhint bad'; h.textContent = `"${q}" no está en la AREDL: no es un extreme demon o el nombre está mal escrito. Rellena los datos a mano.`; return; }
          const [info, spot] = await Promise.all([aredlInfo(hit), aredlSpot(hit.position, main)]);
          Object.entries({ nm: info.name, ps: spot.position, cr: info.creator, gd: info.gdId, vd: info.video, df: 'Extreme Demon', ap: hit.position }).forEach(([k, val]) => { if (f.elements[k]) f.elements[k].value = val; });
          h.className = 'arhint ok'; h.textContent = `Listo: ${info.name} es el #${hit.position} de la AREDL. Puesto sugerido en tu Lista: #${spot.position}${spot.above ? ` (debajo de ${spot.above.l.name})` : ''}. Revisa los datos y pulsa "Añadir nivel".`;
        } catch (er) { h.className = 'arhint bad'; h.textContent = er.message; } finally { b.disabled = false; }
        return;
      }
      if (b.id === 'arsync') {
        b.disabled = true; const t = b.textContent; b.textContent = 'Buscando…';
        try {
          const items = aredlPlan(await aredlAll(), main);
          if (!items.length) { flash('Todo al día: todos los niveles de la Lista ya tienen su cara de dificultad y su puesto AREDL.', true); return; }
          run(() => api('/levels/0/aredl', 'PUT', { items }), planMsg(items));
        } catch (er) { flash(er.message); } finally { b.disabled = false; b.textContent = t; }
      }
    });
    const flash = (t, ok) => { const el = $('#admsg'); el.className = 'msg' + (ok ? ' ok' : ''); el.textContent = t; };
    const run = async (fn, ok, undo) => { // ejecuta una acción, recarga el panel y avisa del resultado (con "Deshacer" si se puede)
      try { const r = await fn(); AFLASH = ok || 'Hecho.'; AUNDO = undo ? undo(r) : null; const y = scrollY; levels = await api('/levels'); await views.admin(); scrollTo(0, y); } catch (er) { flash(er.message); }
    };
    const put = url => () => ({ url, method: 'PUT' });
    const showTab = (k, focus) => {
      AT = k;
      app.querySelectorAll('[data-at]').forEach(b => { const on = b.dataset.at === k; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
      app.querySelectorAll('[role=tabpanel]').forEach(p => { p.hidden = p.id !== 'p-' + k; });
      if (k === 'lunas') lunasLoad();
    };
    const setAdmin = async make => {
      const f = $('#ad');
      try { await api('/admins', 'PUT', { username: f.elements.us.value, make }); flash('Rango actualizado.', true); } catch (er) { flash(er.message); }
    };
    adm.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.gddl) return gddlAct(b.dataset.gddl);
      if (b.dataset.lunas) return lunasAct(b.dataset.lunas, b);
      const box = b.closest('[data-s],[data-l],[data-g],[data-r],[data-m]');
      if (b.dataset.at) return showTab(b.dataset.at);
      if (b.dataset.dfilt !== undefined) { MDIFF = b.dataset.dfilt; app.querySelectorAll('[data-dfilt]').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.dfilt === MDIFF))); return applyMF('m-list'); }
      if (b.dataset.rf) { RF = b.dataset.rf; return applyRF(); }
      if (b.dataset.fill && box) { // copia los datos de la sugerencia al formulario "Añadir un nivel" de la lista
        const g = spend.find(x => String(x.id) === box.dataset.g); if (!g) return;
        showTab('list'); const f = $('#nl');
        Object.entries({ nm: g.name, cr: g.creator, gd: g.gd_id, vd: g.video, df: g.difficulty }).forEach(([k, v]) => { if (f.elements[k]) f.elements[k].value = v; });
        flash(`Datos de "${g.name}" copiados. Elige la posición y pulsa "Añadir nivel". Después acepta la sugerencia en Revisión.`, true);
        f.scrollIntoView({ block: 'center' }); f.elements.ps.focus(); return;
      }
      if (b.id === 'botcopy') { const i = $('#boturl'); i.select(); try { await navigator.clipboard.writeText(i.value); b.textContent = '¡Copiado!'; } catch { document.execCommand?.('copy'); b.textContent = '¡Copiado!'; } setTimeout(() => { b.textContent = 'Copiar'; }, 1800); return; }
      if (b.id === 'botreg') { // la función del bot comprueba que eres admin y registra /enviar en Discord
        const m = $('#botmsg'); b.disabled = true; m.className = 'msg'; m.textContent = 'Registrando…';
        try {
          const r = await fetch(`${SB}/functions/v1/discord-bot?accion=registrar`, { method: 'POST', headers: { Authorization: `Bearer ${await token()}`, apikey: KEY } });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(r.status === 404 ? 'No se encontró la función "discord-bot" en Supabase. Revisa que esté publicada con ese nombre.' : d.error || d.message || `Error ${r.status}`);
          m.className = 'msg ok'; m.textContent = `¡Listo! /enviar ya está en: ${(d.servers || []).join(', ') || 'tu servidor'}. Recarga Discord (Ctrl+R) si no lo ves.${d.failed?.length ? ' No se pudo en: ' + d.failed.join(', ') + '.' : ''}`;
        } catch (er) { m.textContent = /fetch/i.test(er.message) ? 'No se pudo conectar con la función del bot. Revisa que esté publicada en Supabase.' : er.message; }
        b.disabled = false; return;
      }
      if (b.dataset.undo && undoNow) return run(() => api(undoNow.url, undoNow.method), 'Acción deshecha.');
      if (b.dataset.rv) { if (await confirmBox('¿Revertir esta acción?', 'Revertir')) run(() => api(b.dataset.rv, 'PUT'), 'Acción revertida.'); return; }
      if (b.dataset.act && box) {
        const rec = !!box.dataset.s, nt = box.querySelector('[data-note]').value;
        if (b.dataset.act === 'note' && !nt.trim()) return flash('Escribe la nota primero.');
        const sid = box.dataset.s || box.dataset.l || box.dataset.g, kind = rec ? 'submissions' : box.dataset.g ? 'suggest' : 'lvsubs';
        return run(() => api(`/${kind}/${sid}`, 'PUT', { action: b.dataset.act, note: nt, levelId: box.querySelector('[data-lv]')?.value }), { accepted: 'Envío aceptado.', rejected: 'Envío rechazado.', note: 'Nota enviada.' }[b.dataset.act],
          b.dataset.act === 'note' ? null : put(`/${kind}/${sid}/revert`));
      }
      if (b.dataset.ra && box) return run(() => api('/reports/' + box.dataset.r, 'PUT', { action: b.dataset.ra, note: box.querySelector('[data-note]').value }), b.dataset.ra === 'resolved' ? 'Reporte resuelto.' : 'Reporte descartado.', put(`/reports/${box.dataset.r}/revert`));
      if (b.dataset.ma && box) {
        const reply = box.querySelector('[data-reply]').value;
        if (b.dataset.ma === 'reply' && !reply.trim()) return flash('Escribe la respuesta primero.');
        return run(() => api('/messages/' + box.dataset.m, 'PUT', { action: b.dataset.ma, reply }), { reply: 'Respuesta enviada.', read: 'Marcado como leído.', close: 'Mensaje archivado.' }[b.dataset.ma], put(`/messages/${box.dataset.m}/revert`));
      }
      if (b.dataset.unban) return run(() => api('/bans/' + b.dataset.unban, 'PUT'), 'Baneo quitado.', put(`/bans/${b.dataset.unban}/restore`));
      if (b.dataset.rm) { if (await confirmBox('¿Quitar a este jugador del nivel?', 'Quitar')) run(() => api('/records/' + b.dataset.rm, 'DELETE'), 'Jugador quitado.'); return; }
      if (b.dataset.del) { if (await confirmBox('¿Eliminar este nivel? También se borrarán sus victors.', 'Eliminar')) run(() => api('/levels/' + b.dataset.del, 'DELETE'), 'Nivel eliminado.'); return; }
      if (b.id === 'adx') return setAdmin(false);
    };
    adm.onsubmit = e => {
      e.preventDefault(); const f = e.target, g = n => f.elements[n]?.value ?? '';
      if (f.id === 'bn') return run(() => api('/bans', 'POST', { username: g('us'), hours: g('h') ? +g('h') : 0, reason: g('rs') }), 'Usuario baneado.', r => r?.id ? { url: `/bans/${r.id}`, method: 'PUT' } : null);
      if (f.id === 'ad') return setAdmin(true);
      if (f.id === 'pl') return run(() => api(`/levels/${g('lv')}/victors`, 'POST', { user: g('us'), percent: +g('pc'), video: g('vd') }), 'Jugador añadido.');
      if (f.id === 'nl') return run(() => api('/levels', 'POST', { name: g('nm'), position: g('ps'), creator: g('cr'), gdId: g('gd'), video: g('vd'), difficulty: g('df'), aredlPos: g('df') === 'Extreme Demon' ? g('ap') : '' }), 'Nivel añadido a la Lista.');
      if (f.id === 'nc') return run(() => api('/communitylevels', 'POST', { name: g('nm'), creator: g('cr'), gdId: g('gd'), difficulty: g('df'), video: g('vd'), by: g('by') }), 'Nivel añadido a Community Levels.');
    };
    const applyMF = id => { // filtra por texto y, en la lista de niveles, por dificultad
      const v = norm($(`[data-mf="${id}"]`)?.value);
      $('#' + id).querySelectorAll('.mrow').forEach(r => { r.hidden = (id === 'm-list' && !!MDIFF && r.dataset.d !== MDIFF) || (!!v && !r.dataset.q.includes(v)); });
    };
    applyMF('m-list');
    adm.oninput = e => {
      const q = e.target.closest('[data-mf]'); if (!q) return;
      applyMF(q.dataset.mf);
    };
    adm.onkeydown = e => { // navegación por teclado entre pestañas
      const b = e.target.closest('[data-at]'); if (!b) return;
      const ks = Array.from(app.querySelectorAll('[data-at]')), i = ks.indexOf(b);
      const nx = e.key === 'ArrowRight' ? ks[(i + 1) % ks.length] : e.key === 'ArrowLeft' ? ks[(i - 1 + ks.length) % ks.length] : e.key === 'Home' ? ks[0] : e.key === 'End' ? ks[ks.length - 1] : null;
      if (nx) { e.preventDefault(); showTab(nx.dataset.at, true); }
    };
  }
};

// ===== GDDL: actualización manual con vista previa y confirmación (solo administradores) =====
// Nada se sincroniza al abrir el panel. Preview = solo lectura en GDDL + fila de vista previa en la base.
// Apply = requiere la casilla de confirmación; la base vuelve a comprobar que la lista no cambió.
const GDDL_FN = `${SB}/functions/v1/gddl-sync`;
let GDDL_RUN = null;                                   // { id, summary } de la última vista previa
const GDDL_ERR = { config: 'Falta configurar la clave de GDDL en el servidor. Avisa a Subzax.', catalog_unavailable: 'No se pudo leer el catálogo de tags de GDDL. Inténtalo más tarde.',
  catalog_incoherent: 'El catálogo de tags de GDDL llegó incompleto. No se ha previsualizado nada.', fetch_error: 'GDDL no respondió con datos completos (red o límite de peticiones). No se ha previsualizado nada; vuelve a intentarlo.',
  time_budget: 'La consulta tardó demasiado. Vuelve a intentarlo.', forbidden: 'Solo administradores.', db_unavailable: 'No se pudo guardar la vista previa.', internal: 'Error inesperado.' };
const GDDL_REASON = { not_found: 'No está en GDDL (404)', unrated: 'Sin rating válido: conserva su puesto', showcase_invalid: 'Showcase inválido: no se guarda enlace',
  tags_incomplete: 'Tags incompletos: no se actualiza', tag_not_in_catalog: 'Tag fuera del catálogo', gd_id_invalid: 'gd_id no numérico', incomplete: 'Respuesta incompleta',
  fetch_error: 'Error de consulta', no_fetch: 'No consultado' };
const gddlPanel = () => `<div class="card gddl"><h2 class="ah">GDDL</h2>
  <p class="sub">Consulta GDDL y prepara una vista previa de los niveles Easy, Medium, Hard e Insane. No cambia nada hasta que confirmes.</p>
  <button type="button" class="sm" data-gddl="preview">Actualizar datos de GDDL</button>
  <div id="gddl-out" aria-live="polite"></div></div>`;
async function gddlCall(action, extra = {}) {
  const t = await token();
  if (!t) throw new Error('Inicia sesión como administrador.');
  let r;
  try { r = await fetch(GDDL_FN, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) }); }
  catch { throw new Error('No se pudo conectar con el servidor.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(GDDL_ERR[d.error] || GDDL_ERR.internal);
  return d;
}
const gddlFmt = v => v === null || v === undefined ? '—' : v;
const gddlDelta = d => d === 0 ? '0' : (d > 0 ? '+' : '') + d;
function renderGddlPreview(run) {
  const s = run.summary;
  const rows = s.levels.map(l => `<article class="card gddl-lv">
    <h3>${esc(l.name)} <small>gd_id ${esc(l.gd_id)} · ${esc(l.difficulty || '')}</small></h3>
    <ul class="gddl-kv">
      <li><b>Rating:</b> ${gddlFmt(l.rating.old)} → ${gddlFmt(l.rating.new)}</li>
      <li><b>Tier:</b> ${gddlFmt(l.tier.old)} → ${gddlFmt(l.tier.new)}</li>
      <li><b>Nombre GDDL:</b> ${esc(gddlFmt(l.gddl_name.new))}</li>
      <li><b>Showcase:</b> ${l.showcase.valid ? `<a href="https://www.youtube.com/watch?v=${esc(l.showcase.new)}" target="_blank" rel="noopener nofollow">vídeo</a>` : 'no válido'}</li>
      <li><b>Dos tags representativos:</b> ${l.representatives.length ? esc(l.representatives.join(', ')) : 'ninguno'}</li>
      <li><b>Posición:</b> ${l.position ? `#${l.position.from} → #${l.position.to}` : 'sin cambio'}</li>
      <li><b>score_pos:</b> ${gddlFmt(l.score_pos.old)} → ${gddlFmt(l.score_pos.new)}</li>
      <li><b>Puntos:</b> ${l.points.old} → ${l.points.new} (${gddlDelta(l.points.delta)})</li>
    </ul>
    <details><summary>Tags encontrados (${l.tags.length})</summary><ul>${l.tags.map(t => `<li>${esc(t.name)} · ${t.react_count} reacciones${t.rep_rank ? ` · representativo ${t.rep_rank}` : ''}</li>`).join('')}</ul></details>
  </article>`).join('') || '<p class="empty">Ningún nivel se actualizaría.</p>';
  const im = s.impact;
  const impact = `<h3>Impacto en jugadores</h3>
    <p class="gddl-sum">Jugadores afectados: ${im.affected_players} · Diferencia total de puntos: ${gddlDelta(im.points_diff_total)} · Diferencia total de lunas: ${gddlDelta(im.moons_diff_total)}</p>
    ${im.players.length ? `<div class="tw"><table class="gddl-imp"><thead><tr><th>Jugador</th><th>Puntos actuales</th><th>Puntos estimados</th><th>Diferencia</th><th>Lunas actuales</th><th>Lunas estimadas</th><th>Diferencia</th></tr></thead><tbody>${im.players.map(p => `<tr><td>${esc(p.name)}</td><td>${p.points.current}</td><td>${p.points.estimated}</td><td>${gddlDelta(p.points.diff)}</td><td>${p.moons.current}</td><td>${p.moons.estimated}</td><td>${gddlDelta(p.moons.diff)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="sub">Ningún jugador cambia de puntos ni de lunas.</p>'}
    <p class="sub">Decisión pendiente: ${esc(s.decisions.join(' '))}</p>`;
  const others = s.other_score_effects.length ? `<h3>Otros niveles con cambio de score_pos</h3><ul>${s.other_score_effects.map(o => `<li>${esc(o.name)}: score_pos ${o.score_pos.old} → ${o.score_pos.new} (puntos ${gddlDelta(o.points.delta)})</li>`).join('')}</ul>` : '';
  const flagged = s.flagged.length ? `<h3>Niveles omitidos o marcados</h3><ul>${s.flagged.map(f => `<li>${esc(f.name || 'nivel ' + f.id)} (gd_id ${esc(f.gd_id)}): ${esc(GDDL_REASON[f.reason] || f.reason)}</li>`).join('')}</ul>` : '';
  return `<p class="gddl-sum">Revisados: ${s.checked} · Se actualizan: ${s.updated} · Cambian de posición: ${s.moves} · Cambian de puntos: ${s.points_changed} · Omitidos: ${s.flagged.length}</p>
    <p class="sub">Pendiente: ${esc(s.pending.join('; '))}</p>
    ${rows}${impact}${others}${flagged}
    <label class="gddl-ok"><input type="checkbox" id="gddl-ok"> Revisé la vista previa y confirmo que quiero aplicar estos cambios</label>
    <button type="button" class="sm" id="gddl-apply" data-gddl="apply" disabled>Aplicar cambios</button>`;
}
async function gddlAct(kind) {
  const out = document.getElementById('gddl-out');
  if (!out) return;
  if (kind === 'preview') {
    out.innerHTML = '<p class="sub">Consultando GDDL…</p>';
    try { const r = await gddlCall('preview'); GDDL_RUN = { id: r.run_id, summary: r.summary }; out.innerHTML = renderGddlPreview(GDDL_RUN); }
    catch (er) { GDDL_RUN = null; out.innerHTML = `<p class="msg">${esc(er.message)}</p>`; }
    return;
  }
  if (kind === 'apply') {
    if (!GDDL_RUN || !document.getElementById('gddl-ok')?.checked) return;
    const btn = document.getElementById('gddl-apply'); btn.disabled = true;
    try { const r = await gddlCall('apply', { run_id: GDDL_RUN.id, confirm: true }); GDDL_RUN = null; AFLASH = `GDDL aplicado: ${r.applied_levels} niveles, ${r.reordered} reordenados.`; await views.admin(); }
    catch (er) { out.insertAdjacentHTML('beforeend', `<p class="msg">${esc(er.message)}</p>`); btn.disabled = false; }
  }
}
document.addEventListener('change', e => { if (e.target?.id === 'gddl-ok') { const b = document.getElementById('gddl-apply'); if (b) b.disabled = !e.target.checked; } });
// ---------- Lunas: consulta, solicitud, aprobación e historial (panel admin) ----------
// Toda comprobación real está en la base de datos (RPC con is_admin y capacidades). Aquí solo se ocultan acciones no permitidas.
const LUNAS_EMH = ['Easy Demon', 'Medium Demon', 'Hard Demon'];
const lunasPanel = () => `<div class="card lunas" id="lunas-root"><h2 class="ah">Lunas de niveles</h2>
  <p class="hint">Cada nivel Easy, Medium y Hard Demon tiene un valor fijo de lunas. Solo se corrige de forma individual: la corrección exige un motivo y la aprueba otro administrador con permiso. No hay recálculos globales.</p>
  <div class="msg" id="lunas-msg" role="status" aria-live="polite"></div>
  <div id="lunas-out" aria-live="polite"><p class="hint">Cargando…</p></div></div>`;
let LUNAS = null; // { caps, levels, pend, hist, aud, users }
const lunasCap = c => !!LUNAS && LUNAS.caps.includes(c);
const lunasUser = id => (LUNAS?.users?.[id]) || (id ? String(id).slice(0, 8) : '—');
const lunasWhen = t => t ? new Date(t).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const lunasMsg = (t, ok) => { const m = document.getElementById('lunas-msg'); if (m) { m.textContent = t; m.className = 'msg' + (ok ? ' ok' : ''); } };
const lunasLevelName = id => LUNAS?.levels.find(l => String(l.id) === String(id))?.name || `#${id}`;
async function lunasLoad() {
  const out = document.getElementById('lunas-out'); if (!out || !me) return;
  try {
    const [caps, levels, pend, hist, aud] = await Promise.all([
      rest(`admin_capabilities?select=capability&user_id=eq.${me.id}`),
      rest(`levels?select=id,name,difficulty,pos,moon_value&difficulty=in.(${LUNAS_EMH.map(x => `"${x}"`).join(',')})&order=pos.asc`),
      rest('moon_corrections?select=*&status=eq.pending&order=requested_at.asc'),
      rest('moon_corrections?select=*&order=requested_at.desc&limit=200'),
      rest('moon_value_audit?select=*&order=created_at.desc&limit=200')]);
    const ids = [...new Set([...pend, ...hist, ...aud].flatMap(x => [x.requested_by, x.decided_by, x.actor]).filter(Boolean))];
    const users = {};
    if (ids.length) (await rest(`profiles?select=id,username&id=in.(${ids.join(',')})`)).forEach(p => { users[p.id] = p.username; });
    // Defensa en cliente: el selector solo admite Easy, Medium y Hard Demon.
    const emh = levels.filter(l => LUNAS_EMH.includes(l.difficulty));
    LUNAS = { caps: caps.map(c => c.capability), levels: emh, pend, hist, aud, users };
    lunasRender();
  } catch (er) { out.innerHTML = `<p class="msg">${esc(er.message)}</p>`; }
}
function lunasRender() {
  const out = document.getElementById('lunas-out'); if (!out || !LUNAS) return;
  const sel = document.getElementById('lunas-level')?.value || (LUNAS.levels[0] ? String(LUNAS.levels[0].id) : '');
  const opts = LUNAS.levels.map(l => `<option value="${l.id}"${String(l.id) === sel ? ' selected' : ''}>#${l.pos} ${esc(l.name)} · ${esc(l.difficulty)} · 🌙 ${l.moon_value ?? '—'}</option>`).join('');
  const lv = LUNAS.levels.find(l => String(l.id) === sel);
  const canReq = lunasCap('moon_request'), canApp = lunasCap('moon_approve');
  const pendLevel = id => LUNAS.pend.some(p => String(p.level_id) === String(id));
  const capNote = `<p class="hint">Tus permisos: ${canReq ? 'solicitar correcciones' : 'sin permiso para solicitar'} · ${canApp ? 'aprobar o rechazar' : 'sin permiso para aprobar'}.</p>`;
  const form = `<div class="lunas-form">
    <label for="lunas-level">Nivel</label><select id="lunas-level">${opts}</select>
    <p class="lunas-cur">Valor actual: <b>🌙 ${lv?.moon_value ?? '—'}</b>${pendLevel(sel) ? ' · <span class="tag prog">corrección pendiente</span>' : ''}</p>
    <label for="lunas-val">Nuevo valor (1–65)</label><input id="lunas-val" type="number" min="1" max="65" step="1">
    <label for="lunas-why">Motivo (obligatorio, mínimo 10 caracteres)</label><textarea id="lunas-why" rows="2" maxlength="500"></textarea>
    <button type="button" class="sm" data-lunas="request"${canReq && !pendLevel(sel) ? '' : ' disabled'}>Solicitar corrección</button>
    <p class="hint">La solicitud no cambia nada. Otro administrador con permiso debe aprobarla.</p></div>`;
  const pendRows = LUNAS.pend.map(p => {
    const mine = String(p.requested_by) === String(me.id);
    return `<li class="lunas-row"><span><b>${esc(lunasLevelName(p.level_id))}</b>: 🌙 ${p.old_value} → <b>${p.new_value}</b> · pedida por ${esc(lunasUser(p.requested_by))} · ${lunasWhen(p.requested_at)}<small>${esc(p.reason)}</small></span>
      ${canApp && !mine ? `<label class="sr" for="ln-${p.id}">Nota</label><input id="ln-${p.id}" placeholder="Nota (opcional)"><button type="button" class="sm" data-lunas="approve" data-id="${p.id}">Aprobar</button><button type="button" class="sm alt" data-lunas="reject" data-id="${p.id}">Rechazar</button>` : ''}
      ${mine ? `<button type="button" class="sm alt" data-lunas="cancel" data-id="${p.id}">Cancelar mi solicitud</button>` : ''}</li>`;
  }).join('');
  const pending = `<h3>Pendientes de aprobación</h3>${LUNAS.pend.length ? `<ul class="lunas-list">${pendRows}</ul>` : '<p class="hint">No hay correcciones pendientes.</p>'}`;
  const hf = document.getElementById('lunas-hf')?.value || '';
  const histRows = LUNAS.hist.filter(h => !hf || String(h.level_id) === hf).map(h =>
    `<tr><td>${lunasWhen(h.requested_at)}</td><td>${esc(lunasLevelName(h.level_id))}</td><td>${h.old_value} → ${h.new_value}</td><td>${esc(h.status)}</td><td>${esc(lunasUser(h.requested_by))}</td><td>${h.decided_by ? esc(lunasUser(h.decided_by)) : '—'}</td><td>${esc(h.reason)}${h.decision_note ? `<small> · Nota: ${esc(h.decision_note)}</small>` : ''}</td></tr>`).join('');
  const audRows = LUNAS.aud.filter(a => !hf || String(a.level_id) === hf).map(a =>
    `<tr><td>${lunasWhen(a.created_at)}</td><td>${esc(lunasLevelName(a.level_id))}</td><td>${a.old_value ?? '—'} → ${a.new_value ?? '—'}</td><td>${esc(lunasUser(a.actor))}</td><td>${a.requested_by ? esc(lunasUser(a.requested_by)) : '—'}</td><td>${esc(a.reason)}</td></tr>`).join('');
  const levelOpts = `<option value="">Todos los niveles</option>` + LUNAS.levels.map(l => `<option value="${l.id}"${String(l.id) === hf ? ' selected' : ''}>${esc(l.name)}</option>`).join('');
  out.innerHTML = `${capNote}${form}${pending}
    <h3>Historial</h3><label for="lunas-hf">Filtrar por nivel</label><select id="lunas-hf">${levelOpts}</select>
    <h4>Correcciones</h4><div class="tw"><table class="lunas-tbl"><thead><tr><th>Fecha</th><th>Nivel</th><th>Antes → después</th><th>Estado</th><th>Solicitó</th><th>Decidió</th><th>Motivo / nota</th></tr></thead><tbody>${histRows || '<tr><td colspan="7">Sin registros.</td></tr>'}</tbody></table></div>
    <h4>Auditoría de cambios de valor</h4><div class="tw"><table class="lunas-tbl"><thead><tr><th>Fecha</th><th>Nivel</th><th>Antes → después</th><th>Cambió</th><th>Solicitó</th><th>Motivo</th></tr></thead><tbody>${audRows || '<tr><td colspan="6">Sin registros.</td></tr>'}</tbody></table></div>`;
  const rq = out.querySelector('[data-lunas="request"]'); if (rq) rq.closest('.lunas-form')?.querySelector('#lunas-val')?.setAttribute('placeholder', lv?.moon_value ?? '');
}
async function lunasAct(kind, b) {
  if (kind === 'request') {
    const id = +document.getElementById('lunas-level').value, val = +document.getElementById('lunas-val').value, why = document.getElementById('lunas-why').value.trim();
    if (!(val >= 1 && val <= 65)) return lunasMsg('El valor debe estar entre 1 y 65.');
    if (why.length < 10) return lunasMsg('El motivo debe tener al menos 10 caracteres.');
    try { await rest('rpc/admin_request_moon_correction', { method: 'POST', body: { p_level: id, p_value: val, p_reason: why } }); lunasMsg('Corrección solicitada. Queda pendiente de aprobación.', true); }
    catch (er) { return lunasMsg(er.message); }
  } else if (kind === 'approve' || kind === 'reject') {
    const id = +b.dataset.id, note = document.getElementById(`ln-${id}`)?.value.trim() || null;
    try { await rest('rpc/admin_decide_moon_correction', { method: 'POST', body: { p_id: id, p_approve: kind === 'approve', p_note: note } }); lunasMsg(kind === 'approve' ? 'Corrección aprobada y aplicada.' : 'Corrección rechazada.', true); }
    catch (er) { return lunasMsg(er.message); }
  } else if (kind === 'cancel') {
    try { await rest('rpc/admin_cancel_moon_correction', { method: 'POST', body: { p_id: +b.dataset.id } }); lunasMsg('Solicitud cancelada.', true); }
    catch (er) { return lunasMsg(er.message); }
  }
  await lunasLoad();
  lunasMsg(document.getElementById('lunas-msg').textContent, true);
}
document.addEventListener('change', e => {
  if (e.target?.id === 'lunas-level' || e.target?.id === 'lunas-hf') { if (LUNAS) lunasRender(); }
});

async function route() {
  const [, r, rawId] = (location.hash || '#/').slice(1).split('/'), id = decodeURIComponent(rawId || '');
  if (r === 'plus') return location.replace('#/'); // la Lista + ya no existe: se redirige a la lista única
  const view = { '': 'list', level: 'level', leaderboard: 'leaderboard', submit: 'submit', rules: 'rules', login: 'login', player: 'player', account: 'account', admin: 'admin', community: 'community', support: 'supportGo', messages: 'messages', moons: 'moons', setup: 'setup', reset: 'reset' }[r || ''] || 'list';
  if (me?.setup && !['setup', 'reset', 'rules', 'login'].includes(view)) return location.replace('#/setup'); // cuenta de correo sin perfil terminado
  if (view !== 'messages') { clearInterval(MPOLL); MPOLL = 0; }
  try { levels = await api('/levels'); await views[view](id); } catch (e) { if (/inicia(r)? sesión/i.test(e.message)) { me = null; nav(); return location.hash = '#/login'; } app.innerHTML = `<p class="msg">${esc(e.message)}</p>`; }
  app.classList.remove('in'); void app.offsetWidth; app.classList.add('in'); nav(); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
(async () => { try { authReturn(); } catch {} try { me = await loadMe(); await syncAvatar(); } catch {} route(); refreshBell(); })();

// Efecto de parallax del fondo con el ratón
const art = document.querySelector('.bg-art');
if (art && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  addEventListener('pointermove', e => { art.style.setProperty('--px', ((e.clientX / innerWidth - .5) * -26) + 'px'); art.style.setProperty('--py', ((e.clientY / innerHeight - .5) * -26) + 'px'); });

app.addEventListener('click', async e => {
  const w = e.target.closest('[data-wd]');
  if (w) { // el jugador retira algo que envió
    if (!await confirmBox('¿Retirar este envío? Los admins ya no lo verán.', 'Retirar')) return;
    w.disabled = true; const y = scrollY;
    try { await api('/' + w.dataset.wd, 'DELETE'); await route(); scrollTo(0, y); toast('Retirado correctamente.', true); }
    catch (er) { w.disabled = false; toast(er.message); }
    return;
  }
  const b = e.target.closest('[data-edv],[data-edl],[data-edc],[data-mv]'); if (!b) return;
  if (b.dataset.mv) return moveLevel(b.dataset.mv);
  if (b.dataset.edv) editVictor(+b.dataset.edv); else editLevel(b.dataset.edl ? 'l' : 'c', b.dataset.edl || b.dataset.edc);
});

// Campana de notificaciones
const bellIcon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12 22a2.5 2.5 0 0 0 2.4-1.8h-4.8A2.5 2.5 0 0 0 12 22zm7-6.5V11a7 7 0 0 0-5.5-6.8V3.5a1.5 1.5 0 0 0-3 0v.7A7 7 0 0 0 5 11v4.5L3 17.5V19h18v-1.5z"/></svg>';
const mailIcon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5z"/></svg>';
async function refreshMail() { // sobre con los mensajes sin leer
  const el = $('#mail'); if (!el) return;
  if (!me) { el.innerHTML = ''; UNREAD = { mine: 0, team: 0, total: 0 }; return; }
  try { UNREAD = await api('/dms/unread'); } catch { return; }
  const n = UNREAD.total;
  el.innerHTML = `<a class="mailbtn" href="#/messages" aria-label="Mensajes${n ? ` (${n} sin leer)` : ''}">${mailIcon}</a>${n ? `<span class="badge">${n > 9 ? '9+' : n}</span>` : ''}`;
  nav();
}
async function refreshBell() {
  refreshMail();
  const el = $('#bell'); if (!el) return;
  if (!me) { el.innerHTML = ''; return; }
  let list; try { list = await api('/notifications'); } catch { return; }
  list = list.filter(x => x.type !== 'note' && x.type !== 'reply'); // las notas y respuestas de los admins ahora llegan a Mensajes
  if (opt('ignorefw') === '1') list = list.filter(x => x.type !== 'follow'); // opción: ignorar avisos de nuevos seguidores
  const n = list.filter(x => !x.is_read).length;
  el.innerHTML = `<button class="bellbtn" aria-label="Notificaciones">${bellIcon}</button>${n ? `<span class="badge">${n > 9 ? '9+' : n}</span>` : ''}
    <div class="bellpanel" hidden><div class="bphead"><b>Notificaciones</b></div>${list.map(x => `<div class="nt${x.is_read ? '' : ' new'}"><b>${x.link && /^#\//.test(x.link) ? `<a href="${esc(x.link)}">${esc(x.title)}</a>` : esc(x.title)}</b><div>${esc(x.body)}</div><small>${fmt(x.created_at)}</small></div>`).join('') || '<div class="nt">No tienes notificaciones.</div>'}</div>`;
  const panel = el.querySelector('.bellpanel');
  panel.onclick = e => { if (e.target.closest('a')) panel.hidden = true; };
  el.querySelector('.bellbtn').onclick = async e => {
    e.stopPropagation(); panel.hidden = !panel.hidden;
    if (!panel.hidden && n) { try { await api('/notifications', 'PUT'); el.querySelector('.badge')?.remove(); } catch {} }
  };
}
document.addEventListener('click', e => { const p = document.querySelector('.bellpanel'); if (p && !p.hidden && !e.target.closest('#bell')) p.hidden = true; });
setInterval(() => { if (!document.hidden && me && document.querySelector('.bellpanel')?.hidden !== false) refreshBell(); }, 60000);

window.addEventListener('error', () => { if (!app.textContent.trim() || /Cargando/.test(app.textContent)) app.innerHTML = '<p class="msg">No se pudo cargar la página. Actualiza tu navegador o prueba a abrirla en otro.</p>'; });

// Secreto: al pulsar la esquina inferior derecha aparece el cubo durante 3 segundos
(() => {
  const b = $('#secret'); if (!b) return; let busy = false;
  b.onclick = () => {
    if (busy) return; busy = true;
    const d = document.createElement('div'); d.className = 'secret-cube'; d.setAttribute('aria-hidden', 'true');
    d.innerHTML = '<img src="img/secreto.png" alt="" width="128" height="128">';
    document.body.append(d);
    setTimeout(() => d.classList.add('out'), 2700); // se desvanece al final de los 3 segundos
    setTimeout(() => { d.remove(); busy = false; }, 3000);
  };
})();
// Enlace "Saltar al contenido" (no cambia la ruta, solo mueve el foco)
$('.skip')?.addEventListener('click', e => { e.preventDefault(); app.focus(); });
// Si una foto de perfil no carga, se muestra la inicial del nombre en su lugar
document.addEventListener('error', e => {
  const i = e.target; if (!(i instanceof HTMLImageElement) || !i.classList.contains('av')) return;
  const d = document.createElement('div'); d.className = i.className; d.textContent = (i.closest('a,td,div')?.textContent.trim()[0] || '?').toUpperCase(); i.replaceWith(d);
}, true);
