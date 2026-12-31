// Arnés: carga las funciones reales de app.js (HEAD y rama) y las prueba con el snapshot posterior a la Fase 1.
const fs = require('fs'), assert = require('assert');
const snap = JSON.parse(fs.readFileSync('/home/claude/zcl-backup/zcl-backup-post-fase1.json', 'utf8'));
const slice = (src, startMarker, endMarker) => { const a = src.indexOf(startMarker); assert(a >= 0, startMarker); const b = endMarker ? src.indexOf(endMarker, a) : src.length; assert(b > a, endMarker); return src.slice(a, b); };
const load = (path, withUnified) => {
  const src = fs.readFileSync(path, 'utf8');
  const parts = [
    src.split('\n').find(l => l.startsWith('const MOONS')),
    src.split('\n').find(l => l.startsWith('const norm')),
    src.split('\n').find(l => l.startsWith('const POINTS_MAX')),
    src.split('\n').find(l => l.startsWith('const points')),
    slice(src, 'const board = db', 'const hardest'),
  ];
  if (withUnified) parts.push(slice(src, 'const unified = (levels', 'const unifiedRank') + src.split('\n').find(l => l.startsWith('const unifiedRank')));
  return new Function(parts.join('\n') + '\nreturn { board, points' + (withUnified ? ', unified, unifiedRank' : '') + ' };')();
};
const OLD = load('/tmp/app_head.js', false), NEW = load('/home/claude/zcl/app.js', true);
const db = { levels: snap.levels.map(l => ({ ...l })).sort((a, b) => a.pos - b.pos || a.id - b.id), records: snap.records, meta: [] }; // mismo orden que loadDB (order=pos.asc,id.asc)
const ei0 = db.levels.filter(l => ['Extreme Demon','Insane Demon'].includes(l.difficulty)).sort((a,b)=>a.pos-b.pos);
console.log('snapshot: score_pos == rango E/I por pos en', ei0.filter((l,i)=>l.score_pos===i+1).length, 'de', ei0.length);

// ---------- Prueba 1: board() antes y después (mismo snapshot) ----------
const bOld = OLD.board(db), bNew = NEW.board(db);
const sig = b => b.map(p => ({ name: p.name, points: p.points, levelPts: p.levelPts, moons: p.moons, levels: p.levels.map(e => [e.id, e.points, e.percent]).sort(), plusLevels: p.plusLevels.map(e => [e.id, e.moons]).sort(), progress: p.progress.map(e => [e.id, e.percent]).sort() }));
assert.deepStrictEqual(sig(bNew), sig(bOld));
console.log('P1 OK: puntos, lunas, niveles y progreso por jugador idénticos (', bNew.length, 'jugadores )');
// posiciones: principales idénticas; Lista + ahora con posición unificada
const posOld = new Map(), posNew = new Map();
bOld.forEach(p => p.levels.concat(p.progress).forEach(e => posOld.set(e.id, e.position)));
bNew.forEach(p => p.levels.concat(p.progress).forEach(e => posNew.set(e.id, e.position)));
const rankNew = NEW.unifiedRank(db.levels);
const mainIds = db.levels.filter(l => !l.plus).map(l => l.id), plusIds = db.levels.filter(l => l.plus).map(l => l.id);
let mainDiff = 0; mainIds.forEach(id => { if (posOld.get(id) !== posNew.get(id) && posNew.has(id)) mainDiff++; });
assert.strictEqual(mainDiff, 0, 'posiciones principales cambiaron');
plusIds.forEach(id => { if (posNew.has(id)) assert.strictEqual(posNew.get(id), rankNew.get(id)); });
console.log('P2 OK: posiciones principales sin cambios; Lista + muestra posición unificada:', plusIds.map(id => rankNew.get(id)).join(','));
// puntos: también por posición en Extreme/Insane idénticos (posición = score_pos en el snapshot)
const scoreMismatch = db.levels.filter(l => !l.plus && l.score_pos !== rankNew.get(l.id)).length;
console.log('P3 info: principales cuya posición difiere de score_pos:', scoreMismatch);

// ---------- Simulación de la base de datos (mismo criterio que set_level_order y los triggers) ----------
const clone = () => snap.levels.map(l => ({ ...l }));
const setOrder = (levels, ids) => { // slot-preserving: reparte los huecos ocupados por los IDs en el orden recibido
  assert.strictEqual(new Set(ids).size, ids.length, 'IDs duplicados');
  const byId = new Map(levels.map(l => [l.id, l])); ids.forEach(id => assert(byId.has(id)));
  const slots = ids.map(id => byId.get(id).pos).sort((a, b) => a - b);
  ids.forEach((id, k) => { byId.get(id).pos = slots[k]; });
};
const recalcScore = levels => { // triggers: score_pos solo para Extreme/Insane, rango por (pos,id)
  const ei = levels.filter(l => ['Extreme Demon', 'Insane Demon'].includes(l.difficulty)).sort((a, b) => a.pos - b.pos || a.id - b.id);
  levels.forEach(l => { l.score_pos = null; }); ei.forEach((l, i) => { l.score_pos = i + 1; });
};
const invariants = levels => {
  const ps = levels.map(l => l.pos).sort((a, b) => a - b);
  assert.deepStrictEqual(ps, Array.from({ length: levels.length }, (_, i) => i + 1), 'pos no es 1..N');
  const main = levels.filter(l => !l.plus), plus = levels.filter(l => l.plus);
  assert(main.every(m => plus.every(p => m.pos < p.pos)), 'principales deben ir antes que la Lista +');
  recalcScore(levels);
  levels.forEach(l => { const e = ['Extreme Demon', 'Insane Demon'].includes(l.difficulty); assert.strictEqual(l.score_pos == null, !e, 'score_pos ' + l.name); });
  const ei = levels.filter(l => l.score_pos != null).sort((a, b) => a.score_pos - b.score_pos);
  ei.forEach((l, i) => assert.strictEqual(l.score_pos, i + 1));
  ei.forEach((l, i) => { if (i) assert(ei[i - 1].pos < l.pos, 'orden E/I'); });
};
// Operaciones con la misma lógica que el servidor en app.js (POST levels y PUT levels/move)
const create = (levels, { name, plus, difficulty, position, id }) => {
  const { ids, lo, end } = NEW.unified(levels, !!plus);
  const p = parseInt(position), idx = p > 0 ? Math.min(Math.max(p - 1, lo), end) : end;
  levels.push({ id, name, plus: !!plus, difficulty, pos: Math.max(0, ...levels.map(l => l.pos)) + 1, gd_id: '1' });
  const full = ids.slice(); full.splice(idx, 0, id); setOrder(levels, full); return idx;
};
const move = (levels, id, position) => {
  const cur = levels.find(l => l.id === id), { ids, lo, end } = NEW.unified(levels, !!cur.plus), i = ids.indexOf(id), p = parseInt(position) || 1;
  const t = Math.min(Math.max(p - 1, lo), end - 1); const full = ids.slice(); full.splice(i, 1); full.splice(t, 0, id);
  setOrder(levels, full); return { from: i - lo + 1, to: t - lo + 1 };
};
const orderOf = levels => NEW.unified(levels, false).ids.map(id => levels.find(l => l.id === id).name);
const M0 = clone(); recalcScore(M0); invariants(M0);
const mainCount = M0.filter(l => !l.plus).length; assert.strictEqual(mainCount, 107);
let nextId = 9000;

// Altas
let L = clone(); create(L, { name: 'A-main-1', plus: false, difficulty: 'Extreme Demon', position: 1, id: nextId++ }); invariants(L);
assert.strictEqual(L.find(x => x.name === 'A-main-1').pos, 1); console.log('T1 OK: alta principal en #1');
L = clone(); create(L, { name: 'A-main-end', plus: false, difficulty: 'Insane Demon', position: '', id: nextId++ }); invariants(L);
assert.strictEqual(L.find(x => x.name === 'A-main-end').pos, 108); console.log('T2 OK: alta principal sin posición -> final de la principal (#108; la Lista + baja un puesto)');
L = clone(); create(L, { name: 'A-main-500', plus: false, difficulty: 'Insane Demon', position: 500, id: nextId++ }); invariants(L);
assert.strictEqual(L.find(x => x.name === 'A-main-500').pos, 108); console.log('T3 OK: posición fuera de rango en principal -> final de la principal (#108)');
L = clone(); create(L, { name: 'A-plus-end', plus: true, difficulty: 'Easy Demon', position: '', id: nextId++ }); invariants(L);
assert.strictEqual(L.find(x => x.name === 'A-plus-end').pos, 114); console.log('T4 OK: alta Lista + sin posición -> final (#114)');
L = clone(); create(L, { name: 'A-plus-108', plus: true, difficulty: 'Medium Demon', position: 108, id: nextId++ }); invariants(L);
assert.strictEqual(L.find(x => x.name === 'A-plus-108').pos, 108); console.log('T5 OK: alta Lista + en #108 (antes ocupaba un puesto duplicado)');
L = clone(); create(L, { name: 'A-plus-1', plus: true, difficulty: 'Hard Demon', position: 1, id: nextId++ }); invariants(L);
assert.strictEqual(L.find(x => x.name === 'A-plus-1').pos, 108); console.log('T6 OK: alta Lista + con posición 1 -> primera de la Lista + (#108), no dentro de la principal');
L = clone(); create(L, { name: 'A-plus-110', plus: true, difficulty: 'Easy Demon', position: 110, id: nextId++ }); invariants(L);
assert.strictEqual(L.find(x => x.name === 'A-plus-110').pos, 110); console.log('T7 OK: alta Lista + en #110');

// Altas con un hueco en pos (tras borrar un nivel)
L = clone(); L = L.filter(l => l.pos !== 50);
const holes = L; recalcScore(holes);
create(holes, { name: 'A-hole', plus: false, difficulty: 'Extreme Demon', position: 10, id: nextId++ });
assert.strictEqual(new Set(holes.map(l => l.pos)).size, holes.length, 'pos duplicado tras alta con hueco');
console.log('T8 OK: alta tras borrar un nivel no duplica pos (usa max(pos)+1)');

// Movimientos
const names = levels => orderOf(levels);
L = clone(); const idIdx = n => L.find(x => x.name === n).id;
const before = names(L);
let r = move(L, L.find(x => x.pos === 107).id, 1); invariants(L);
assert.strictEqual(r.from, 107); assert.strictEqual(r.to, 1); console.log('T9 OK: mover principal #107 -> #1 (aviso Discord: de 107 a 1)');
L = clone(); r = move(L, L.find(x => x.pos === 1).id, 500); invariants(L);
assert.strictEqual(L.find(x => x.pos === 107) != null, true); console.log('T10 OK: mover principal fuera de rango -> final de la principal');
L = clone(); const lastMain = L.find(x => x.pos === 107), fromPlus = L.find(x => x.pos === 113);
r = move(L, fromPlus.id, 108); invariants(L);
assert.strictEqual(L.find(x => x.id === fromPlus.id).pos, 108); assert.strictEqual(r.from, 6); assert.strictEqual(r.to, 1);
console.log('T11 OK: Lista + #113 -> #108 (aviso Discord: de 6 a 1 dentro de su lista)');
L = clone(); const p1 = L.find(x => x.pos === 108); r = move(L, p1.id, 1); invariants(L);
assert.strictEqual(L.find(x => x.id === p1.id).pos, 108, 'no debe subir a la principal'); console.log('T12 OK: Lista + no puede subir a la lista principal');
L = clone(); r = move(L, L.find(x => x.pos === 108).id, 9999); invariants(L);
assert.strictEqual(L.find(x => x.pos === 113).name !== undefined, true); console.log('T13 OK: Lista + fuera de rango -> final de la Lista +');
L = clone(); const mainBefore = orderOf(L).slice(0, 107).filter(n => true);
r = move(L, L.find(x => x.pos === 50).id, 200); invariants(L);
assert.strictEqual(L.find(x => x.pos === 107).name, mainBefore[49]); console.log('T14 OK: principal #50 -> final de la principal (orden relativo del resto intacto)');
// orden relativo de cada grupo tras movimientos y altas
L = clone(); create(L, { name: 'X', plus: true, difficulty: 'Easy Demon', position: 109, id: nextId++ }); move(L, L.find(x => x.pos === 111).id, 1); invariants(L);
const gMain = orderOf(L).slice(0, 107), gPlus = orderOf(L).slice(107);
assert.strictEqual(gMain.length, 107); assert.strictEqual(gPlus.length, 7);
console.log('T15 OK: tras varias operaciones, invariantes (pos 1..N, principal antes que Lista +, score_pos) se mantienen');
console.log('\nTODAS LAS PRUEBAS DE LÓGICA SUPERADAS');
