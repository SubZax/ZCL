const assert = require('assert'); const { autoposition, previewMoves } = require('./autoposicion');
const L = (id, pos, difficulty, rating = null, found = true) => ({ id, pos, difficulty, rating, found });
let n = 0; const ok = m => { n++; console.log('PASS ' + m); };

// 1. Orden por rating; los Extreme no se mueven
const a = [L(1, 1, 'Easy Demon', 5), L(2, 2, 'Extreme Demon', 99), L(3, 3, 'Hard Demon', 20), L(4, 4, 'Insane Demon', 10)];
const r1 = Object.fromEntries(autoposition(a).map(m => [m.id, m.to]));
assert.deepStrictEqual(r1, { 1: 4, 2: 2, 3: 1, 4: 3 }); ok('mayor rating arriba; Extreme (99) no se mueve');

// 2. Empate: conserva el orden relativo anterior
const b = [L(1, 1, 'Easy Demon', 10), L(2, 2, 'Hard Demon', 10), L(3, 3, 'Medium Demon', 10)];
assert.deepStrictEqual(autoposition(b).map(m => m.to), [1, 2, 3]); ok('empate de rating: orden relativo anterior');

// 3. Sin rating, no encontrado o rating inválido: no se mueve y no ocupa puesto del grupo
const c = [L(1, 1, 'Easy Demon', null), L(2, 2, 'Hard Demon', 5), L(3, 3, 'Medium Demon', 9, false), L(4, 4, 'Insane Demon', NaN), L(5, 5, 'Easy Demon', 7)];
const r3 = Object.fromEntries(autoposition(c).map(m => [m.id, m.to]));
assert.deepStrictEqual(r3, { 1: 1, 2: 5, 3: 3, 4: 4, 5: 2 }); ok('sin rating / no encontrado / NaN: conservan su puesto');

// 4. Sin huecos ni duplicados: los puestos de salida y llegada son el mismo conjunto
const d = [L(1, 1, 'Easy Demon', 1), L(2, 2, 'Extreme Demon', 50), L(3, 3, 'Hard Demon', 9), L(4, 4, 'Insane Demon', 4), L(5, 5, 'Medium Demon', 6), L(6, 6, 'Extreme Demon', 2)];
const rd = autoposition(d); const to = rd.map(m => m.to).sort((x, y) => x - y);
assert.deepStrictEqual(to, [1, 2, 3, 4, 5, 6]); ok('puestos 1..N sin huecos ni duplicados tras reordenar');

// 5. Extreme Demon nunca aparece como cambio
assert.ok(previewMoves(d).every(m => d.find(x => x.id === m.id).difficulty !== 'Extreme Demon')); ok('Extreme Demon no aparece en la vista previa');

// 6. Idempotente: aplicar dos veces no cambia nada
const once = autoposition(d).map(m => ({ ...d.find(x => x.id === m.id), pos: m.to }));
assert.strictEqual(previewMoves(once).length, 0); ok('idempotente: segunda pasada sin cambios');

// 7. Insane Demon entra en el reordenamiento
const e = [L(1, 1, 'Insane Demon', 3), L(2, 2, 'Hard Demon', 30)];
assert.deepStrictEqual(Object.fromEntries(autoposition(e).map(m => [m.id, m.to])), { 1: 2, 2: 1 }); ok('Insane Demon se reordena por rating');

// 8. Insane con puesto en la AREDL: no se reordena (pero conserva su rating en los datos)
const f = [{ ...L(1, 1, 'Insane Demon', 3), aredlPos: 250 }, L(2, 2, 'Hard Demon', 30)];
assert.deepStrictEqual(Object.fromEntries(autoposition(f).map(m => [m.id, m.to])), { 1: 1, 2: 2 }); ok('Insane con puesto AREDL: excluido, su puesto se conserva');

console.log(`\nRESUMEN autoposicionamiento: ${n}/8 OK`);
