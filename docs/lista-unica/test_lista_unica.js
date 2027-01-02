// Regresión de la lista única (sin Lista +): compara la lógica de app.js de main (antes) con la nueva.
// Datos: snapshot de producción previo a la unificación. La migración unify-single-list.sql equivale a plus = false en todos los niveles.
// Uso: node docs/lista-unica/test_lista_unica.js <app_main.js> <app.js> <snapshot.json> <baseline.json>
const fs = require('fs'), assert = require('assert');
const [, , OLD_PATH, NEW_PATH, SNAP_PATH, BASE_PATH] = process.argv;
const snap = JSON.parse(fs.readFileSync(SNAP_PATH, "utf8")), base = JSON.parse(fs.readFileSync(BASE_PATH, "utf8")).baseline;
const lines = src => src.split('\n');
const line = (src, prefix) => { const l = lines(src).find(x => x.startsWith(prefix)); assert(l, 'falta ' + prefix); return l; };
const opt = (src, prefix) => lines(src).find(x => x.startsWith(prefix)) || '';
const slice = (src, a, b) => { const i = src.indexOf(a); assert(i >= 0, 'falta ' + a); const j = src.indexOf(b, i); assert(j > i, 'falta ' + b); return src.slice(i, j); };
const load = path => {
  const src = fs.readFileSync(path, 'utf8');
  const parts = [
    opt(src, 'const MOONS'), opt(src, 'const MOON_DIFFS'), opt(src, 'const moonMap'), line(src, 'const DIFFS'), line(src, 'const DEMONS'), line(src, 'const norm'), line(src, 'const POINTS_MAX'), line(src, 'const points'),
    line(src, 'const aKey'),
    slice(src, 'const board = db', 'const hardest'),
    slice(src, 'const unified', 'const review') ,
    slice(src, 'const aredlMatch', 'const aredlFind'),
    slice(src, 'const aredlPlan', 'const planMsg'),
  ];
  const body = parts.join('\n');
  // DEMONS/DIFFS necesitan su definición completa; solo se usan en la parte de sugerencias, no aquí.
  return new Function(body + '\nreturn { MOON_DIFFS: typeof MOON_DIFFS !== "undefined" ? MOON_DIFFS : [], moonMap: typeof moonMap !== "undefined" ? moonMap : null, points, board, unified, unifiedRank, aredlMatch, aredlPlan };')();
};
const OLD = load(OLD_PATH), NEW = load(NEW_PATH);

// Datos antes (tal cual producción) y después (migración: ningún nivel marcado como Lista +)
const before = snap.levels.map(l => ({ ...l })).sort((a, b) => a.pos - b.pos || a.id - b.id);
// Tras la migración de lunas congeladas, cada E/M/H guarda el valor que la curva le asignó (moon_value).
const frozen = new Map(); { // curva por posición de la migración (referencia independiente de app.js)
  const e = before.filter(l => ['Easy Demon', 'Medium Demon', 'Hard Demon'].includes(l.difficulty)).sort((a, b) => a.pos - b.pos || a.id - b.id), n = e.length;
  e.forEach((l, i) => frozen.set(l.id, n <= 1 ? 65 : Math.round(1 + 64 * Math.pow((n - 1 - i) / (n - 1), 1.5))));
}
const after = before.map(l => ({ ...l, plus: false, moon_value: frozen.get(l.id) ?? null }));
const recs = snap.records;
const dbBefore = { levels: before, records: recs, meta: [] }, dbAfter = { levels: after, records: recs, meta: [] };

let pass = 0; const ok = (name) => { pass++; console.log('PASS ' + name); };

// T1: posiciones. Antes: principal primero y después la Lista + (main.length + i). Después: pos 1..N.
const rankOld = OLD.unifiedRank(dbBefore.levels), rankNew = NEW.unifiedRank(dbAfter.levels);
assert.deepStrictEqual([...rankNew.entries()].sort((a, b) => a[0] - b[0]), [...rankOld.entries()].sort((a, b) => a[0] - b[0]));
const distinct = new Set(rankNew.values()).size;
assert.strictEqual(distinct, after.length); assert.strictEqual(Math.max(...rankNew.values()), after.length);
ok(`T1 posiciones unificadas idénticas a las de la web antes del cambio (${after.length} niveles, 1..${after.length} sin huecos)`);

// T2: puntos, lunas y progreso por jugador idénticos. En el antes, la Lista + va en plusLevels; en el después, en levels.
const bOld = OLD.board(dbBefore), bNew = NEW.board(dbAfter);
const sigOld = bOld.map(p => ({ name: p.name, points: p.points, levelPts: p.levelPts,
  done: [...p.levels, ...(p.plusLevels || [])].map(e => [e.id, e.points || 0, e.percent, e.position]).sort((a, b) => a[0] - b[0]),
  progress: p.progress.map(e => [e.id, e.percent, e.position]).sort((a, b) => a[0] - b[0]) }));
const sigNew = bNew.map(p => ({ name: p.name, points: p.points, levelPts: p.levelPts,
  done: p.levels.map(e => [e.id, e.points || 0, e.percent, e.position]).sort((a, b) => a[0] - b[0]),
  progress: p.progress.map(e => [e.id, e.percent, e.position]).sort((a, b) => a[0] - b[0]) }));
assert.deepStrictEqual(sigNew, sigOld);
ok(`T2 puntos, niveles completados y progreso por jugador idénticos (${bNew.length} jugadores)`);

// T3: totales frente al baseline de producción (no se pierden puntos ni lunas)
// Curva de lunas (valores de public._level_moons en staging, por id de nivel)
const CURVE = { 133: 65, 120: 50, 117: 36, 118: 24, 94: 13, 98: 5, 84: 1 };
const expMoonsByPlayer = new Map();
recs.filter(r => r.percent === 100).forEach(r => { const k = String(r.player).trim().toLowerCase(); expMoonsByPlayer.set(k, (expMoonsByPlayer.get(k) || 0) + (CURVE[r.level_id] || 0)); });
const expTotMoons = [...expMoonsByPlayer.values()].reduce((a, b) => a + b, 0);
assert.deepStrictEqual(Object.keys(CURVE).map(Number).sort((a, b) => a - b), after.filter(l => NEW.MOON_DIFFS.includes(l.difficulty)).map(l => l.id).sort((a, b) => a - b), 'los niveles con curva no son los E/M/H');
// lunas de la función nueva coinciden con la curva por nivel
const mm = NEW.moonMap(dbAfter.levels);
Object.entries(CURVE).forEach(([id, v]) => assert.strictEqual(mm.get(Number(id)), v, `curva nivel ${id}`));
bNew.forEach(p => assert.strictEqual(p.moons, expMoonsByPlayer.get(String(p.name).trim().toLowerCase()) || 0, `lunas de ${p.name}`));
const totPts = Math.round(bNew.reduce((a, p) => a + p.points, 0) * 100) / 100, totMoons = bNew.reduce((a, p) => a + p.moons, 0);
assert.strictEqual(totPts, Math.round(base.total_pts * 100) / 100, `puntos ${totPts} ≠ ${base.total_pts}`);
assert.strictEqual(totMoons, expTotMoons, `lunas ${totMoons} ≠ ${expTotMoons}`);
assert.strictEqual(bNew.length, base.players, `jugadores ${bNew.length} ≠ ${base.players}`);
ok(`T3 puntos iguales a producción (${totPts}); lunas según la curva: ${totMoons} (antes 29), ${bNew.length} jugadores`);

// T4: puntos solo en Extreme/Insane; Easy/Medium/Hard dan lunas y 0 puntos
const pointsOk = dbAfter.levels.every(l => !NEW.MOON_DIFFS.includes(l.difficulty) || l.score_pos == null);
assert.ok(pointsOk, 'un nivel Easy/Medium/Hard tiene score_pos');
ok('T4 Easy/Medium/Hard sin score_pos: no suman puntos');

// T5: AUTO_AR. Se simula una AREDL que contiene todos los niveles (mitad con puesto) y se compara lo que cambiaría.
const AR = dbBefore.levels.map((l, i) => ({ level_id: l.gd_id, name: l.name, position: i % 2 ? 100 + i : undefined, two_player: false })).filter(x => x.position !== undefined || true);
// Referencia: la lógica antigua aplicada a toda la lista (sin protección). Con la lista única ya no existe el filtro plus.
const planRef = OLD.aredlPlan(AR, after), planNew = NEW.aredlPlan(AR, after);
const easyMedHard = new Set(after.filter(l => NEW.MOON_DIFFS.includes(l.difficulty)).map(l => l.id));
// a) ningún Easy/Medium/Hard figura en el plan nuevo
assert.ok(planNew.every(x => !easyMedHard.has(x.id)), 'el plan nuevo toca un Easy/Medium/Hard');
// b) fuera de Easy/Medium/Hard el plan es idéntico a la lógica antigua
const strip = a => a.filter(x => !easyMedHard.has(x.id)).map(x => [x.id, x.difficulty, x.aredlPos]).sort((p, q) => p[0] - q[0]);
assert.deepStrictEqual(strip(planNew), strip(planRef));
// c) la lógica antigua sí convertía alguno (si no, la prueba no sería significativa)
const convertidosAntes = planRef.filter(x => easyMedHard.has(x.id));
assert.ok(convertidosAntes.length > 0, 'ningún Easy/Medium/Hard se habría convertido: prueba no significativa');
ok(`T5 AUTO_AR: ${planNew.length} cambios iguales a la lógica antigua, sin tocar Easy/Medium/Hard (la lógica sin protección habría convertido ${convertidosAntes.length})`);

// T6: AUTO_AR sin coincidencias en AREDL para Easy/Medium/Hard: Insane/Extreme siguen igual
const planNoPlus = NEW.aredlPlan([], after);
assert.ok(planNoPlus.every(x => x.difficulty === 'Insane Demon' && !easyMedHard.has(x.id)), 'fuera de AREDL solo debe proponer Insane Demon y nunca E/M/H');
ok('T6 fuera de la AREDL: solo Insane Demon, nunca Easy/Medium/Hard');

console.log(`\nRESUMEN lista única (lógica): ${pass}/6 OK`);
