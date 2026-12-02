const $ = s => document.querySelector(s), app = $('#app');
let me = null, levels = [], cfg = {};
// <<STATIC-START>>
// ===== Configuración (edita esto) =====
const DISCORD = 'https://discord.gg/ksaPrF2Un';   // enlace al servidor de Zambrano
const CLIENT_ID = '1577583695911719014';          // ID público de tu aplicación de Discord
const GH_REPO = 'subzax/ZCL';       // usuario/repositorio de GitHub
const GH_BRANCH = 'main';
const WEBHOOK = '';                               // opcional: webhook de un canal de Discord para recibir los récords enviados
// =====================================
// Sin servidor: los datos viven en data.json (en este repositorio). Los admins lo editan con la API de GitHub y un token.
let DB = null, S = JSON.parse(localStorage.getItem('session') || 'null');
const norm = x => String(x ?? '').trim().toLowerCase();
const points = pos => Math.round(100 * Math.pow(0.94, pos - 1) * 100) / 100;
const rl = r => norm(r.level);
const loadDB = async () => DB ||= await (await fetch('data.json', { cache: 'no-cache' })).json();
const isAdmin = () => !!S && !!DB && (DB.owner === S.id || (DB.admins || []).includes(S.id));
const b64 = s => { let o = ''; new TextEncoder().encode(s).forEach(b => o += String.fromCharCode(b)); return btoa(o); };
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), c => c.charCodeAt(0)));
const chkVideo = v => { if (v && !/^https?:\/\//.test(v)) throw new Error('El enlace debe empezar por https://'); };

async function discordReturn() { // vuelta del login de Discord (flujo implícito, sin secreto)
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.get('access_token')) return;
  try {
    const u = await (await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${p.get('access_token')}` } })).json();
    if (u.id) { S = { id: u.id, name: String(u.global_name || u.username).slice(0, 30) }; localStorage.setItem('session', JSON.stringify(S)); }
  } catch {}
  history.replaceState(null, '', location.pathname + '#/account');
}

async function commit(fn, msg) { // lee data.json de GitHub, aplica el cambio y lo guarda (todos los cambios son commits)
  const tk = localStorage.getItem('ghtoken');
  if (!tk) throw new Error('Falta el token de GitHub. Añádelo en el Panel Admin.');
  const url = `https://api.github.com/repos/${GH_REPO}/contents/data.json`, h = { Authorization: `Bearer ${tk}`, Accept: 'application/vnd.github+json' };
  const r = await fetch(`${url}?ref=${GH_BRANCH}`, { headers: h, cache: 'no-store' });
  if (!r.ok) throw new Error([401, 403, 404].includes(r.status) ? 'Token de GitHub no válido o sin permiso sobre este repositorio.' : `No se pudo leer data.json (${r.status}).`);
  const f = await r.json(), db = JSON.parse(unb64(f.content));
  fn(db);
  const w = await fetch(url, { method: 'PUT', headers: h, body: JSON.stringify({ message: msg, branch: GH_BRANCH, sha: f.sha, content: b64(JSON.stringify(db, null, 2)) }) });
  if (!w.ok) throw new Error(`No se pudo guardar en GitHub (${w.status}).`);
  DB = db; return { ok: true };
}

const board = db => {
  const t = {}, get = n => (t[norm(n)] ||= { name: n, levelPts: 0, levels: [], progress: [] });
  db.levels.forEach((l, i) => db.records.filter(r => rl(r) === norm(l.name)).forEach(r => {
    const p = get(r.user), pc = r.percent ?? 100, e = { id: l.id, name: l.name, position: i + 1, percent: pc, points: pc === 100 ? points(i + 1) : 0, video: r.video, rid: r.id };
    if (pc === 100) { p.levels.push(e); p.levelPts += e.points; } else p.progress.push(e);
  }));
  Object.values(db.meta || {}).forEach(m => { if (m.bonus) get(m.name); });
  return Object.entries(t).map(([k, p]) => {
    const m = (db.meta || {})[k] || {}, lp = Math.round(p.levelPts * 100) / 100, bonus = m.bonus || 0;
    return { ...p, avatar: ((db.profiles || {})[k] || {}).avatar || '', levelPts: lp, bonus, title: m.title || '', points: Math.round((lp + bonus) * 100) / 100 };
  }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name)).map((p, i) => ({ ...p, rank: i + 1 }));
};

const A = fn => x => { if (!isAdmin()) throw new Error('Solo administradores.'); return fn(x); };
const H = {
  'GET config': () => ({ discordLogin: true }),
  'GET me': () => S ? { id: S.id, username: S.name, role: isAdmin() ? 'admin' : 'user', owner: DB.owner === S.id } : null,
  'GET levels': () => DB.levels.map((l, i) => ({ ...l, position: i + 1, points: points(i + 1),
    victors: DB.records.filter(r => rl(r) === norm(l.name)).map(r => ({ id: r.id, user: r.user, video: r.video, percent: r.percent ?? 100, avatar: ((DB.profiles || {})[norm(r.user)] || {}).avatar || '' })).sort((a, b) => b.percent - a.percent) })),
  'GET leaderboard': () => board(DB).map(({ progress, ...p }) => ({ ...p, levels: p.levels.length })),
  'GET players': x => {
    const b = board(DB), i = b.findIndex(p => norm(p.name) === x.key), pr = (DB.profiles || {})[x.key] || {};
    const p = b[i] || { name: x.name, avatar: pr.avatar || '', levelPts: 0, bonus: 0, title: ((DB.meta || {})[x.key] || {}).title || '', points: 0, levels: [], progress: [] };
    return { ...p, rank: i < 0 ? null : i + 1, role: null, owner: false, profile: { bio: pr.bio || '', links: pr.links || {} } };
  },
  'GET records': () => [],
  'POST logout': () => { localStorage.removeItem('session'); S = null; return { ok: true }; },
  'POST records': async x => { // envía el récord a un canal de Discord para que un admin lo revise
    if (!S) throw new Error('Inicia sesión primero.');
    if (!WEBHOOK) throw new Error('El envío automático no está activado. Envía tu récord por Discord a un admin.');
    const { level = '', video = '', notes = '' } = x.body;
    if (!level.trim()) throw new Error('Escribe el nombre del nivel.');
    if (!/^https?:\/\//.test(video)) throw new Error('Añade un enlace de vídeo válido (https://...).');
    const r = await fetch(WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allowed_mentions: { parse: [] },
      content: `**Nuevo récord**\nJugador: ${S.name} (ID ${S.id})\nNivel: ${level.slice(0, 60)}\nVídeo: ${video}\nNotas: ${String(notes).slice(0, 300)}` }) });
    if (!r.ok) throw new Error('No se pudo enviar el récord.');
    return { ok: true };
  },
  'POST levels': A(x => {
    const { name, creator = '', gdId = '', video = '', position } = x.body;
    if (!name) throw new Error('El nombre es obligatorio.'); chkVideo(video);
    return commit(db => { const i = Math.min(Math.max((parseInt(position) || db.levels.length + 1) - 1, 0), db.levels.length); db.levels.splice(i, 0, { id: Date.now(), name, creator, gdId, video }); }, 'Añadir nivel: ' + name);
  }),
  'PUT levels/move': A(x => commit(db => {
    const i = db.levels.findIndex(l => String(l.id) === x.id); if (i < 0) throw new Error('Nivel no encontrado.');
    const [l] = db.levels.splice(i, 1); db.levels.splice(Math.min(Math.max((parseInt(x.body.position) || 1) - 1, 0), db.levels.length), 0, l);
  }, 'Mover nivel')),
  'DELETE levels': A(x => commit(db => { db.levels = db.levels.filter(l => String(l.id) !== x.id); }, 'Eliminar nivel')),
  'POST levels/victors': A(x => {
    const user = String(x.body.user || '').trim().slice(0, 30), percent = Math.round(+x.body.percent), video = String(x.body.video || '').trim().slice(0, 300);
    if (!user) throw new Error('Escribe el nombre del jugador.');
    if (!(percent >= 1 && percent <= 100)) throw new Error('El porcentaje debe estar entre 1 y 100.'); chkVideo(video);
    return commit(db => {
      const l = db.levels.find(v => String(v.id) === x.id); if (!l) throw new Error('Nivel no encontrado.');
      db.records = db.records.filter(r => !(norm(r.user) === norm(user) && rl(r) === norm(l.name)));
      db.records.push({ id: Date.now(), user, level: l.name, percent, video });
    }, 'Añadir victor: ' + user);
  }),
  'PUT records': A(x => {
    const b = x.body, user = String(b.user || '').trim().slice(0, 30), percent = Math.round(+b.percent), video = String(b.video || '').trim().slice(0, 300);
    if (!user) throw new Error('Escribe el nombre del jugador.');
    if (!(percent >= 1 && percent <= 100)) throw new Error('El porcentaje debe estar entre 1 y 100.'); chkVideo(video);
    return commit(db => {
      const r = db.records.find(q => String(q.id) === x.id), l = db.levels.find(v => String(v.id) === String(b.levelId));
      if (!r) throw new Error('Victor no encontrada.'); if (!l) throw new Error('Nivel no válido.');
      if (db.records.some(q => q !== r && norm(q.user) === norm(user) && rl(q) === norm(l.name))) throw new Error('Ese jugador ya tiene este nivel registrado.');
      Object.assign(r, { user, percent, video, level: l.name });
    }, 'Editar victor de ' + user);
  }),
  'DELETE records': A(x => commit(db => { db.records = db.records.filter(r => String(r.id) !== x.id); }, 'Quitar victor')),
  'PUT players/admin': A(x => commit(db => {
    const bonus = Math.round((+x.body.bonus || 0) * 100) / 100; if (Math.abs(bonus) > 100000) throw new Error('Puntos fuera de rango.');
    (db.meta ||= {})[x.key] = { name: x.name, bonus, title: String(x.body.title || '').trim().slice(0, 30) };
  }, 'Puntos de ' + x.name)),
  'PUT players/profile': A(x => {
    const links = {};
    for (const k of Object.keys(socials)) { const v = String((x.body.links || {})[k] || '').trim(); if (!v) continue; if (!/^https:\/\/\S{3,200}$/.test(v)) throw new Error(`El enlace de ${k} debe empezar por https://`); links[k] = v; }
    const avatar = String(x.body.avatar || '').trim(); if (avatar && !/^https:\/\/\S{3,300}$/.test(avatar)) throw new Error('La foto debe ser un enlace https://');
    return commit(db => { (db.profiles ||= {})[x.key] = { bio: String(x.body.bio || '').slice(0, 300), links, avatar }; }, 'Perfil de ' + x.name);
  }),
  'PUT admins': x => { // solo el propietario
    if (!S || DB.owner !== S.id) throw new Error('Solo el propietario puede cambiar admins.');
    const ids = String(x.body.ids || '').split(/[\s,]+/).filter(i => /^\d{5,25}$/.test(i));
    return commit(db => { db.admins = ids; }, 'Actualizar admins');
  }
};
const api = async (url, method = 'GET', body = {}) => {
  await loadDB();
  const [, a, b, c] = url.split('?')[0].split('/'), name = decodeURIComponent(b || '');
  const h = H[`${method} ${a}${c ? '/' + c : ''}`];
  if (!h) throw new Error('Esta acción no está disponible en la versión de GitHub Pages.');
  return h({ id: b, name, key: norm(name), body });
};
// <<STATIC-END>>

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ytId = u => (String(u).match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/) || [])[1];
const thumb = l => ytId(l.video) ? `style="background-image:url(https://img.youtube.com/vi/${ytId(l.video)}/mqdefault.jpg)"` : '';
const status = { pending: 'Pendiente', approved: 'Aprobado', rejected: 'Rechazado' };

const avatar = (p, big) => p.avatar ? `<img class="av${big ? ' big' : ''}" src="${esc(p.avatar)}" alt="">` : `<div class="av${big ? ' big' : ''}">${esc((p.name || '?')[0].toUpperCase())}</div>`;
const prof = n => `#/player/${encodeURIComponent(n)}`;
const socials = { youtube: 'YouTube', twitter: 'X / Twitter', twitch: 'Twitch', tiktok: 'TikTok', instagram: 'Instagram' };
const resize = f => new Promise((ok, no) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'), s = Math.min(i.width, i.height); c.width = c.height = 200;
  c.getContext('2d').drawImage(i, (i.width - s) / 2, (i.height - s) / 2, s, s, 0, 0, 200, 200); ok(c.toDataURL('image/jpeg', .85)); }; i.onerror = no; i.src = URL.createObjectURL(f); });

function profileHTML(p) {
  const links = Object.entries(p.profile?.links || {}).map(([k, v]) => `<a class="tag" href="${esc(v)}" target="_blank" rel="noopener nofollow">${socials[k] || k}</a>`).join(' ');
  const lv = l => `<div><a href="#/level/${l.id}">#${l.position} ${esc(l.name)}</a> <span class="tag">${l.percent === 100 ? l.points + ' pts' : l.percent + '%'}</span> ${l.video ? `<a href="${esc(l.video)}" target="_blank" rel="noopener">vídeo</a>` : ''} ${me?.role === 'admin' && l.rid ? `<button class="sm alt" data-edv="${l.rid}">Editar</button>` : ''}</div>`;
  return `<div class="card prof">${avatar(p, 1)}<div><h1 style="margin:0">${esc(p.name)}</h1>
    <p class="sub" style="margin:2px 0 8px">${p.rank ? `Top #${p.rank} · ` : ''}${p.points} puntos ${p.title ? `<span class="tag approved">${esc(p.title)}</span>` : ''} ${p.owner ? '<span class="tag pending">Owner</span>' : p.role === 'admin' ? '<span class="tag pending">Admin</span>' : ''}</p>
    ${p.profile?.bio ? `<p style="margin:0 0 8px;white-space:pre-wrap">${esc(p.profile.bio)}</p>` : ''}${links}</div></div>
    <div class="card grid"><div class="stat"><span>Puntos por niveles</span><b>${p.levelPts}</b></div><div class="stat"><span>Puntos extra</span><b>${p.bonus}</b></div></div>
    <h2>Niveles completados (${p.levels.length})</h2><div class="card">${p.levels.map(lv).join('') || 'Todavía no ha completado ningún nivel de la lista.'}</div>
    ${p.progress.length ? `<h2>Progresos</h2><div class="card">${p.progress.map(lv).join('')}</div>` : ''}`;
}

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
  <div class="vinfo"><a class="vname" href="${prof(v.user)}">${esc(v.user)}</a><div><span class="tag ${v.percent === 100 ? 'approved' : 'pending'}">${v.percent}%</span></div></div>
  ${v.video ? `<a class="vlink" href="${esc(v.video)}" target="_blank" rel="noopener nofollow">▶ Completion${host(v.video) ? ` <small>${esc(host(v.video))}</small>` : ''}</a>` : '<span class="tag">Sin vídeo</span>'}
  ${me?.role === 'admin' ? `<button class="sm alt" data-edv="${v.id}">Editar</button>` : ''}</div>`;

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

function nav() {
  const h = location.hash || '#/';
  const l = [['#/', 'Lista'], ['#/leaderboard', 'Jugadores'], ['#/submit', 'Enviar récord'], ['#/rules', 'Normas']];
  if (me?.role === 'admin') l.push(['#/admin', 'Admin']);
  $('#nav').innerHTML = l.map(([u, t]) => `<a href="${u}" class="${h === u ? 'on' : ''}">${t}</a>`).join('')
    + `<a href="${DISCORD}" target="_blank" rel="noopener">Discord</a>`
    + (me ? `<a href="#/account" class="nav-user${h === '#/account' ? ' on' : ''}"><svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/></svg>${esc(me.username)}</a>` : `<a href="#/login">Iniciar sesión</a>`);
}

const views = {
  async list() {
    app.innerHTML = `<h1>Community Demonlist</h1><p class="sub">Niveles completados por miembros del servidor</p>
      <div class="toolbar"><input id="q" placeholder="Buscar nivel" aria-label="Buscar"><a class="btn discord" style="margin:0" href="${DISCORD}" target="_blank" rel="noopener">Unirse al Discord</a></div><div id="rows"></div>`;
    const draw = () => {
      const q = $('#q').value.toLowerCase();
      $('#rows').innerHTML = levels.filter(l => l.name.toLowerCase().includes(q)).map(l =>
        `<a class="row" href="#/level/${l.id}"><div class="rank">#${l.position}</div><div class="thumb" ${thumb(l)}>${ytId(l.video) ? '' : 'Sin vídeo'}</div>
         <div><h3>${esc(l.name)}</h3><small>por ${esc(l.creator)}</small></div><div class="pts">${l.points} pts</div></a>`).join('') || '<p class="sub">No hay resultados.</p>';
    };
    $('#q').oninput = draw; draw();
  },
  async level(id) {
    const l = levels.find(x => String(x.id) === id);
    if (!l) return app.innerHTML = '<h1>Nivel no encontrado</h1><a href="#/">Volver a la lista</a>';
    const full = l.victors.filter(v => v.percent === 100).length;
    app.innerHTML = `<a href="#/">← Lista</a><h1>#${l.position} ${esc(l.name)}</h1><p class="sub">${l.points} puntos</p>
      ${ytId(l.video) ? `<iframe src="https://www.youtube.com/embed/${ytId(l.video)}" allowfullscreen title="Vídeo del nivel"></iframe>` : ''}
      <div class="card grid"><div class="stat"><span>Creador</span><b>${esc(l.creator)}</b></div><div class="stat"><span>ID del nivel</span><b>${esc(l.gdId) || '—'}</b></div>
      <div class="stat"><span>Completado por</span><b>${full} jugadores</b></div></div>
      <h2>Victors (${l.victors.length})</h2>${l.victors.length ? `<div class="victors">${l.victors.map(victorCard).join('')}</div>` : '<div class="card">Todavía nadie de la comunidad ha completado este nivel.</div>'}`;
  },
  async leaderboard() {
    const p = await api('/leaderboard');
    app.innerHTML = `<h1>Leaderboard</h1><p class="sub">Los jugadores con mejores estadísticas</p>
      <div class="toolbar"><input id="q" placeholder="Buscar jugador" aria-label="Buscar jugador" autocomplete="off"></div>
      <div class="card"><table><tr><th>#</th><th>Jugador</th><th>Niveles</th><th>Puntos</th></tr><tbody id="tb"></tbody></table></div>`;
    const draw = () => {
      const q = $('#q').value.toLowerCase(), rows = p.filter(x => x.name.toLowerCase().includes(q));
      $('#tb').innerHTML = rows.map(x => `<tr><td>${x.rank}</td><td><a class="pl" href="${prof(x.name)}">${avatar(x)}${esc(x.name)}</a> ${x.title ? `<span class="tag approved">${esc(x.title)}</span>` : ''}</td><td>${x.levels}</td><td>${x.points}</td></tr>`).join('')
        || '<tr><td colspan="4">No se encontró ningún jugador.</td></tr>';
      return rows;
    };
    $('#q').oninput = draw;
    $('#q').onkeydown = e => { if (e.key === 'Enter') { const r = draw(); if (r[0]) location.hash = prof(r[0].name); } };
    draw();
  },
  async player(name) {
    let p;
    try { p = await api('/players/' + encodeURIComponent(name)); } catch { return app.innerHTML = '<h1>Jugador no encontrado</h1><a href="#/leaderboard">Ver jugadores</a>'; }
    app.innerHTML = `<a href="#/leaderboard">← Jugadores</a>` + profileHTML(p) + (me?.role !== 'admin' ? '' : `<h2>Administrar jugador</h2><form class="card" id="ap"><div class="grid">
      <div><label>Puntos extra (pueden ser negativos)</label><input name="bonus" type="number" step="0.01" value="${p.bonus}"></div>
      <div><label>Título o rango</label><input name="title" maxlength="30" value="${esc(p.title)}" placeholder="Ej: Moderador, Leyenda"></div></div><button>Guardar</button><div class="msg" id="am"></div></form>`)
      + (me?.role === 'admin' ? profileForm(p) : '');
    $('#pf')?.addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      try { await api(`/players/${encodeURIComponent(p.name)}/profile`, 'PUT', { avatar: f.avatar.value, bio: f.bio.value, links: Object.fromEntries(Object.keys(socials).map(k => [k, f[k].value])) }); views.player(p.name); } catch (er) { $('#pfm').textContent = er.message; }
    });
    $('#rolebtn')?.addEventListener('click', async () => { try { await api(`/players/${encodeURIComponent(p.name)}/role`, 'PUT', { admin: p.role !== 'admin' }); views.player(p.name); } catch (er) { alert(er.message); } });
    $('#ap')?.addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      try { await api(`/players/${encodeURIComponent(p.name)}/admin`, 'PUT', { bonus: +f.bonus.value, title: f.title.value }); views.player(p.name); } catch (er) { $('#am').textContent = er.message; }
    });
  },
  async submit() {
    if (!me) return app.innerHTML = '<h1>Enviar récord</h1><p class="sub">Necesitas una cuenta para enviar un récord.</p><a class="btn" href="#/login">Iniciar sesión</a>';
    app.innerHTML = `<h1>Enviar récord</h1><p class="sub">Un moderador lo revisará antes de añadirlo a la lista.</p><form class="card" id="f">
      <label>Nombre del nivel</label><input id="lv" maxlength="60" required list="lvs" placeholder="Escribe el nombre del nivel"><datalist id="lvs">${levels.map(l => `<option value="${esc(l.name)}">`).join('')}</datalist>
      <label>Enlace del vídeo</label><input id="vd" placeholder="https://youtube.com/..." required>
      <label>Notas (opcional)</label><textarea id="nt" rows="3" maxlength="300"></textarea><button>Enviar récord</button><div class="msg" id="m"></div></form>`;
    $('#f').onsubmit = async e => {
      e.preventDefault();
      try { await api('/records', 'POST', { level: $('#lv').value, video: $('#vd').value, notes: $('#nt').value }); $('#m').className = 'msg ok'; $('#m').textContent = 'Récord enviado. Queda pendiente de revisión.'; $('#lv').value = $('#vd').value = $('#nt').value = ''; }
      catch (er) { $('#m').className = 'msg'; $('#m').textContent = er.message; }
    };
  },
  async rules() {
    app.innerHTML = `<h1>Normas</h1><div class="card"><ul>
      <li>Solo se aceptan niveles completados por miembros del servidor de Discord.</li>
      <li>El vídeo debe mostrar el nivel completo, con la pantalla de completion.</li>
      <li>No se permiten hacks, bots ni cheats.</li>
      <li>Si un moderador lo pide, el jugador debe enviar evidencia extra de la completition.</li>
      <li>Debes de tener el Cheat Indicator siempre activado, en caso de que no, tu completition será ignorada.</li></ul>
      <a class="btn discord" href="${DISCORD}" target="_blank" rel="noopener">Hablar con un moderador en Discord</a></div>`;
  },
  async login() {
    if (me) return location.hash = '#/account';
    const back = location.origin + location.pathname.replace(/index\.html$/, '');
    app.innerHTML = `<h1>Iniciar sesión</h1><p class="sub">Entra con tu cuenta de Discord para enviar récords y ver tu perfil.</p>
      <div class="card"><a class="btn discord" style="margin:0 0 14px" href="https://discord.com/oauth2/authorize?client_id=${CLIENT_ID}&response_type=token&scope=identify&redirect_uri=${encodeURIComponent(back)}">Continuar con Discord</a>
      <p class="sub" style="margin:0;font-size:.85rem">Si Discord da error de redirect_uri, añade exactamente esta dirección en Discord Developer Portal > OAuth2 > Redirects:<br><code>${esc(back)}</code></p></div>`;
  },
  async account() {
    if (!me) return location.hash = '#/login';
    const p = await api('/players/' + encodeURIComponent(me.username));
    app.innerHTML = profileHTML(p) + `<div class="card">Tu perfil usa tu nombre de Discord. Para cambiar tu foto, tu nota o tus redes, pídeselo a un admin en <a href="${DISCORD}" target="_blank" rel="noopener">el Discord</a>.</div><button id="out" class="ghost">Cerrar sesión</button>`;
    $('#out').onclick = async () => { if (!await confirmBox('¿Quieres cerrar sesión?', 'Cerrar sesión')) return; await api('/logout', 'POST'); me = null; location.hash = '#/'; nav(); };
  },
  async admin() {
    if (me?.role !== 'admin') return app.innerHTML = '<h1>Acceso denegado</h1>';
    const pend = await api('/records/pending');
    const lname = r => r.level || levels.find(x => x.id === r.levelId)?.name || '?';
    app.innerHTML = `<h1>Panel de administración</h1><h2>Conexión con GitHub</h2><form class="card" id="tk"><p class="sub" style="margin:0 0 6px">Para guardar cambios hace falta un token de GitHub con permiso <b>Contents: Read and write</b> solo sobre este repositorio. Se guarda únicamente en este navegador.</p>
      <input name="t" type="password" placeholder="github_pat_..." value="${esc(localStorage.getItem('ghtoken') || '')}"><button>Guardar token</button><div class="msg" id="tkm"></div></form>
      ${me?.owner ? `<h2>Administradores</h2><form class="card" id="ad"><label>IDs de Discord de los admins (separados por comas)</label><input name="ids" value="${esc((DB.admins || []).join(', '))}"><button>Guardar admins</button><div class="msg" id="adm"></div></form>` : ''}
      <h2>Añadir jugador a un nivel</h2><form class="card" id="pl"><div class="grid"><div><label>Nivel</label><select name="levelId">${levels.map(l => `<option value="${l.id}">#${l.position} ${esc(l.name)}</option>`).join('')}</select></div>
      <div><label>Jugador</label><input name="user" required maxlength="30"></div><div><label>Porcentaje</label><input name="percent" type="number" min="1" max="100" value="100" required></div>
      <div><label>Vídeo (opcional)</label><input name="video" placeholder="https://..."></div></div><button>Añadir jugador</button><div class="msg" id="pm"></div></form>
      <h2>Añadir nivel</h2><form class="card" id="nl"><div class="grid"><div><label>Nombre</label><input name="name" required></div><div><label>Posición (vacío = al final)</label><input name="position" type="number" min="1"></div>
      <div><label>Creador</label><input name="creator"></div><div><label>ID en Geometry Dash</label><input name="gdId"></div><div><label>Vídeo (YouTube)</label><input name="video"></div></div><button>Añadir a la lista</button></form>
      <h2>Gestionar lista (${levels.length} niveles)</h2>${levels.map(l => `<section class="lvl-admin">
        <div class="lvl-thumb" ${thumb(l)}>${ytId(l.video) ? '' : 'Sin vídeo'}<span class="lvl-pos">#${l.position}</span></div>
        <div class="lvl-body"><div class="lvl-head"><div><h3><a href="#/level/${l.id}">${esc(l.name)}</a></h3><small>por ${esc(l.creator) || '—'} · ID ${esc(l.gdId) || '—'} · ${l.points} pts</small></div>
          <div><button class="sm" data-mv="${l.id}">Mover</button><button class="sm ghost" data-del="${l.id}">Eliminar</button></div></div>
          <div class="lvl-vic">${l.victors.map(v => `<div class="chip"><a href="${prof(v.user)}">${esc(v.user)}</a> <span class="tag ${v.percent === 100 ? 'approved' : 'pending'}">${v.percent}%</span><button class="sm alt" data-edv="${v.id}">Editar</button><button class="sm ghost" data-rm="${v.id}">Quitar</button></div>`).join('') || '<span class="sub" style="margin:0">Todavía sin victors</span>'}</div></div></section>`).join('') || '<div class="card">Todavía no hay niveles en la lista.</div>'}`;
    const reload = async () => { levels = await api('/levels'); views.admin(); };
    app.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => { await api(`/records/${b.dataset.id}/${b.dataset.a}`, 'POST'); reload(); });
    app.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { await api('/records/' + b.dataset.rm, 'DELETE'); reload(); });
    app.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (confirm('¿Eliminar este nivel de la lista?')) { await api('/levels/' + b.dataset.del, 'DELETE'); reload(); } });
    app.querySelectorAll('[data-mv]').forEach(b => b.onclick = async () => { const p = prompt('Nueva posición:'); if (p) { await api(`/levels/${b.dataset.mv}/move`, 'PUT', { position: +p }); reload(); } });
    $('#pl').onsubmit = async e => { e.preventDefault(); const f = e.target; try { await api(`/levels/${f.levelId.value}/victors`, 'POST', { user: f.user.value, percent: +f.percent.value, video: f.video.value }); reload(); } catch (er) { $('#pm').textContent = er.message; } };
    $('#tk').onsubmit = e => { e.preventDefault(); localStorage.setItem('ghtoken', e.target.t.value.trim()); $('#tkm').className = 'msg ok'; $('#tkm').textContent = 'Token guardado en este navegador.'; };
    $('#ad')?.addEventListener('submit', async e => { e.preventDefault(); try { await api('/admins', 'PUT', { ids: e.target.ids.value }); $('#adm').className = 'msg ok'; $('#adm').textContent = 'Admins actualizados.'; } catch (er) { $('#adm').textContent = er.message; } });
    $('#nl').onsubmit = async e => { e.preventDefault(); const f = e.target; await api('/levels', 'POST', Object.fromEntries(['name', 'position', 'creator', 'gdId', 'video'].map(k => [k, f[k].value]))); reload(); };
  }
};

async function route() {
  const [, r, rawId] = (location.hash || '#/').slice(1).split('/'), id = decodeURIComponent(rawId || '');
  const view = { '': 'list', level: 'level', leaderboard: 'leaderboard', submit: 'submit', rules: 'rules', login: 'login', player: 'player', account: 'account', admin: 'admin' }[r || ''] || 'list';
  try { levels = await api('/levels'); await views[view](id); } catch (e) { if (/Inicia sesión/.test(e.message)) { me = null; nav(); return location.hash = '#/login'; } app.innerHTML = `<p class="msg">${esc(e.message)}</p>`; }
  app.classList.remove('in'); void app.offsetWidth; app.classList.add('in'); nav(); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
(async () => { await discordReturn(); try { await loadDB(); me = await api('/me'); cfg = await api('/config'); } catch {} route(); })();

// Efecto de parallax del fondo con el ratón
const art = document.querySelector('.bg-art');
if (art && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  addEventListener('pointermove', e => { art.style.setProperty('--px', ((e.clientX / innerWidth - .5) * -26) + 'px'); art.style.setProperty('--py', ((e.clientY / innerHeight - .5) * -26) + 'px'); });

app.addEventListener('click', e => { const b = e.target.closest('[data-edv]'); if (b) editVictor(+b.dataset.edv); });
