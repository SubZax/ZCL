// Convierte tu data.json antiguo (versión GitHub-only) en datos.sql para pegar en Supabase.
// Uso: node convertir-datos.js ruta/a/data.json
const fs = require('fs'), db = JSON.parse(fs.readFileSync(process.argv[2] || 'data.json', 'utf8'));
const q = s => "'" + String(s ?? '').replace(/'/g, "''") + "'";
let out = '-- Datos importados de data.json\n';
db.levels.forEach((l, i) => { out += `insert into public.levels (name, creator, gd_id, video, pos) values (${q(l.name)}, ${q(l.creator)}, ${q(String(l.gdId || '').replace(/\D/g, ''))}, ${q(l.video)}, ${i + 1});\n`; });
db.records.forEach(r => { out += `insert into public.records (level_id, player, percent, video) select id, ${q(r.user)}, ${r.percent ?? 100}, ${q(r.video)} from public.levels where name = ${q(r.level)} limit 1 on conflict do nothing;\n`; });
Object.values(db.meta || {}).forEach(m => { out += `insert into public.player_meta (key, name, bonus, title) values (${q(String(m.name).trim().toLowerCase())}, ${q(m.name)}, ${+m.bonus || 0}, ${q(m.title || '')}) on conflict (key) do nothing;\n`; });
fs.writeFileSync('datos.sql', out); console.log('Listo: datos.sql');
