const assert = require('assert');
const { parseCatalog, parseLevelTags, unknownTagIds, representativeTags, validateShowcase } = require('./tags');
let n = 0; const ok = m => { n++; console.log('PASS ' + m); };

// Catálogo real (20 tags, nombres e ids tal como los reportó el usuario; descripciones no proporcionadas => null)
const CAT = { Count: 20, value: [
  { id: 1, name: 'Cube' }, { id: 2, name: 'Ship' }, { id: 3, name: 'Ball' }, { id: 4, name: 'UFO' },
  { id: 5, name: 'Wave' }, { id: 6, name: 'Robot' }, { id: 7, name: 'Spider' }, { id: 20, name: 'Swing' },
  { id: 8, name: 'Nerve Control' }, { id: 9, name: 'Memory' }, { id: 10, name: 'Learny' }, { id: 11, name: 'Duals' },
  { id: 12, name: 'Chokepoints' }, { id: 13, name: 'High CPS' }, { id: 14, name: 'Timings' }, { id: 15, name: 'Flow' },
  { id: 16, name: 'Overall' }, { id: 17, name: 'Gimmicky' }, { id: 18, name: 'Fast-Paced' }, { id: 19, name: 'Slow-Paced' }
]};
// Acropolis (ID 5155022): respuesta real reportada por el usuario
const ACRO = { Count: 12, value: [
  { tagId: 14, ReactCount: 683, HasVoted: false }, { tagId: 19, ReactCount: 624, HasVoted: false },
  { tagId: 1, ReactCount: 453, HasVoted: false }, { tagId: 12, ReactCount: 304, HasVoted: false },
  { tagId: 8, ReactCount: 256, HasVoted: false }, { tagId: 2, ReactCount: 184, HasVoted: false },
  { tagId: 3, ReactCount: 130, HasVoted: false }, { tagId: 4, ReactCount: 87, HasVoted: false },
  { tagId: 16, ReactCount: 51, HasVoted: false }, { tagId: 10, ReactCount: 47, HasVoted: false },
  { tagId: 5, ReactCount: 37, HasVoted: false }, { tagId: 17, ReactCount: 20, HasVoted: false }
]};

// 1. Catálogo: 20 tags, nombres correctos, id 20 = Swing
const cat = parseCatalog(CAT);
assert.deepStrictEqual(cat.issues, []); assert.strictEqual(cat.tags.size, 20);
assert.strictEqual(cat.tags.get(20).name, 'Swing'); assert.strictEqual(cat.tags.get(14).name, 'Timings');
assert.strictEqual(cat.tags.get(14).description, null);
ok('catálogo: 20 tags, IDs relacionados con nombres; descripción ausente queda null');

// 2. Acropolis: conserva los 12 tags asociados
const acro = parseLevelTags(ACRO);
assert.deepStrictEqual(acro.issues, []); assert.strictEqual(acro.associations.length, 12);
ok('Acropolis: se conservan los 12 tags asociados');

// 3. Dos tags representativos de Acropolis: Timings (683) y Slow-Paced (624)
assert.deepStrictEqual(representativeTags(acro.associations, cat.tags).map(t => [t.name, t.reactCount]),
  [['Timings', 683], ['Slow-Paced', 624]]);
ok('representativos de Acropolis: Timings 683, Slow-Paced 624');

// 4. Empate de ReactCount: gana ordering del catálogo (menor primero)
const tie = [{ tagId: 2, reactCount: 50 }, { tagId: 3, reactCount: 50 }, { tagId: 4, reactCount: 10 }];
const catOrd = new Map([[2, { id: 2, name: 'Ship', ordering: 9 }], [3, { id: 3, name: 'Ball', ordering: 4 }], [4, { id: 4, name: 'UFO', ordering: 1 }]]);
assert.deepStrictEqual(representativeTags(tie, catOrd).map(t => t.name), ['Ball', 'Ship']);
ok('empate: desempata por ordering del catálogo');

// 5. Empate sin ordering: desempata por tagId (determinista)
const catNoOrd = new Map([[7, { id: 7, name: 'Spider', ordering: null }], [5, { id: 5, name: 'Wave', ordering: null }]]);
assert.deepStrictEqual(representativeTags([{ tagId: 7, reactCount: 9 }, { tagId: 5, reactCount: 9 }], catNoOrd).map(t => t.name), ['Wave', 'Spider']);
ok('empate sin ordering: desempata por tagId, determinista');

// 6. Cero tags => []; un tag => uno (no se inventa ninguno)
assert.deepStrictEqual(representativeTags([], cat.tags), []);
assert.strictEqual(representativeTags([{ tagId: 1, reactCount: 3 }], cat.tags).length, 1);
ok('cero tags => []; un tag => un representativo');

// 7. Tag no presente en el catálogo: se marca, no se usa como representativo
const withUnknown = [{ tagId: 999, reactCount: 9999 }, { tagId: 1, reactCount: 3 }];
assert.deepStrictEqual(unknownTagIds(withUnknown, cat.tags), [999]);
assert.deepStrictEqual(representativeTags(withUnknown, cat.tags).map(t => t.tagId), [1]);
ok('tagId desconocido: marcado y excluido de representativos');

// 8. Count no coincide con value => incidencia (el caller no aplica nada)
const bad = parseLevelTags({ Count: 5, value: ACRO.value });
assert.ok(bad.issues.includes('tags_count_mismatch')); ok('Count incoherente => incidencia');

// 9. Entrada inválida o duplicada => incidencia
assert.ok(parseLevelTags({ value: [{ tagId: 1, ReactCount: -1 }] }).issues.includes('tag_entry_invalid'));
assert.ok(parseLevelTags({ value: [{ tagId: 1, ReactCount: 2 }, { tagId: 1, ReactCount: 2 }] }).issues.includes('tag_duplicate'));
ok('ReactCount negativo y tag duplicado => incidencia');

// 10. Respuesta malformada
assert.deepStrictEqual(parseLevelTags(null).issues, ['tags_malformed']);
assert.deepStrictEqual(parseCatalog({}).issues, ['catalog_malformed']);
ok('respuestas malformadas => incidencia');

// 11. Showcase: id válido de 11 caracteres construye el enlace; inválido no
assert.deepStrictEqual(validateShowcase('_i1X9uFYxVE'), { valid: true, url: 'https://www.youtube.com/watch?v=_i1X9uFYxVE' });
assert.strictEqual(validateShowcase('corto').valid, false);
assert.strictEqual(validateShowcase('_i1X9uFYxVE!!').valid, false);
assert.strictEqual(validateShowcase(null).url, null);
ok('showcase: id válido => enlace; corto, con caracteres extra o nulo => sin enlace');

// 12. "eligible" no interviene: el módulo no lo lee y Acropolis (eligible:false) conserva sus tags
assert.strictEqual(parseLevelTags({ eligible: false, ...ACRO }).associations.length, 12);
ok('eligible:false no impide importar tags existentes');

console.log(`\nRESUMEN tags: ${n}/${n} OK`);
