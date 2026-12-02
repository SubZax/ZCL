// Convierte tu data/db.json antigua en data.json para GitHub Pages.
// Uso: node convertir.js ruta/a/db.json ID_DE_DISCORD_DEL_PROPIETARIO
const fs = require('fs');
const db = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const name = r => r.level ?? db.levels.find(l => l.id === r.levelId)?.name;
const profiles = {};
(db.users || []).forEach(u => { profiles[u.username.toLowerCase()] = { bio: u.bio || '', links: u.links || {}, avatar: /^https:/.test(u.avatar || '') ? u.avatar : '' }; });
fs.writeFileSync('data.json', JSON.stringify({
  owner: process.argv[3] || '', admins: [],
  levels: db.levels.map(({ id, name, creator, gdId, video }) => ({ id, name, creator: creator || '', gdId: gdId || '', video: video || '' })),
  records: db.records.filter(r => r.status === 'approved').map(r => ({ id: r.id, user: r.user, level: name(r), percent: r.percent ?? 100, video: r.video || '' })),
  meta: db.meta || {}, profiles
}, null, 2));
console.log('Listo: data.json creado');
