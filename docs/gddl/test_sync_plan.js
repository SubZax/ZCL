const assert = require('assert');
const { buildSyncPlan, simulateSetLevelOrder } = require('./sync_plan');
const { parseCatalog, parseLevelTags } = require('./tags');
const { autoposition } = require('./autoposicion');
let n = 0; const ok = m => { n++; console.log('PASS ' + m); };

// Catálogo: nombres e ids reales; descripción y ordering aún no proporcionados (null)
const CAT = parseCatalog({ Count: 20, value: [
  {id:1,name:'Cube'},{id:2,name:'Ship'},{id:3,name:'Ball'},{id:4,name:'UFO'},{id:5,name:'Wave'},{id:6,name:'Robot'},
  {id:7,name:'Spider'},{id:20,name:'Swing'},{id:8,name:'Nerve Control'},{id:9,name:'Memory'},{id:10,name:'Learny'},
  {id:11,name:'Duals'},{id:12,name:'Chokepoints'},{id:13,name:'High CPS'},{id:14,name:'Timings'},{id:15,name:'Flow'},
  {id:16,name:'Overall'},{id:17,name:'Gimmicky'},{id:18,name:'Fast-Paced'},{id:19,name:'Slow-Paced'}]}).tags;

// Respuesta real: Death Moon (GET /api/levels/8660411)
const DM_JSON = { id:'uuid', levelId:8660411, rating:3.8175438596491227, defaultRating:null, Meta:{ id:8660411, name:'Death Moon',
  description:'Song by SHK.', difficulty:'easy', showcase:'_i1X9uFYxVE' } };
// Tags de Acropolis: respuesta real (GET /api/levels/5155022/tags)
const ACRO_TAGS = parseLevelTags({ Count:12, value:[{tagId:14,ReactCount:683,HasVoted:false},{tagId:19,ReactCount:624,HasVoted:false},
  {tagId:1,ReactCount:453,HasVoted:false},{tagId:12,ReactCount:304,HasVoted:false},{tagId:8,ReactCount:256,HasVoted:false},
  {tagId:2,ReactCount:184,HasVoted:false},{tagId:3,ReactCount:130,HasVoted:false},{tagId:4,ReactCount:87,HasVoted:false},
  {tagId:16,ReactCount:51,HasVoted:false},{tagId:10,ReactCount:47,HasVoted:false},{tagId:5,ReactCount:37,HasVoted:false},
  {tagId:17,ReactCount:20,HasVoted:false}]});
// FIXTURE CONTROLADO: el rating de Acropolis no está verificado; se usa un valor de prueba.
const ACRO_JSON = { levelId:5155022, rating:9.6, Meta:{ name:'Acropolis', description:'FIXTURE descripción', difficulty:'insane', showcase:'FIX' } };
const ok_ = (json, tags) => ({ status:'ok', json, tags });

// Niveles ZCL de prueba (ids internos ficticios; gd_id reales)
const base = () => [
  { id:1, gd_id:'8660411', difficulty:'Easy Demon', pos:10, aredlPos:null },
  { id:2, gd_id:'5155022', difficulty:'Insane Demon', pos:11, aredlPos:null },
  { id:3, gd_id:'111', difficulty:'Extreme Demon', pos:12, aredlPos:250 },
];

// 1. Death Moon: rating, tier 4, nombre Meta.name, descripción Meta.description, showcase validado
{
  const L = [base()[0]];
  const f = new Map([['8660411', ok_(DM_JSON, parseLevelTags({ Count:0, value:[] }))]]);
  const p = buildSyncPlan(L, f, CAT);
  const u = p.updates[0];
  assert.strictEqual(u.gddl_rating, 3.8175438596491227); assert.strictEqual(u.gddl_tier, 4);
  assert.strictEqual(u.gddl_name, 'Death Moon'); assert.strictEqual(u.gddl_description, 'Song by SHK.');
  assert.strictEqual(u.gddl_showcase, '_i1X9uFYxVE');
  assert.ok(!('difficulty' in u)); ok('Death Moon: rating 3.8175, tier 4, nombre/descripción/showcase; sin campo difficulty');
}

// 2. Acropolis (fixture de rating): tags completos y dos representativos
{
  const L = [base()[1]];
  const p = buildSyncPlan(L, new Map([['5155022', ok_(ACRO_JSON, ACRO_TAGS)]]), CAT);
  const u = p.updates[0];
  assert.strictEqual(u.tags.length, 12);
  assert.deepStrictEqual(u.tags.filter(t => t.rep_rank).map(t => [t.tag_id, t.rep_rank]), [[14,1],[19,2]]);
  assert.strictEqual(u.gddl_showcase, null); assert.ok(p.flagged.some(f => f.reason === 'showcase_invalid'));
  ok('Acropolis: 12 tags conservados; representativos Timings(1) y Slow-Paced(2); showcase inválido marcado');
}

// 3. 404 / error de red: se marca, no se actualiza, conserva posición
{
  const L = [base()[0]];
  const p = buildSyncPlan(L, new Map([['8660411', { status:'not_found' }]]), CAT);
  assert.strictEqual(p.updates.length, 0); assert.strictEqual(p.flagged[0].reason, 'not_found');
  assert.strictEqual(p.moves.length, 0);
  const q = buildSyncPlan(L, new Map([['8660411', { status:'error', error:'429' }]]), CAT);
  assert.strictEqual(q.flagged[0].reason, 'fetch_error'); ok('404 y error de red: marcados, sin actualización ni movimiento');
}

// 4. Respuesta incompleta de tags: el nivel entero no se actualiza (sin datos a medias)
{
  const L = [base()[1]];
  const bad = parseLevelTags({ Count:5, value:[{tagId:14,ReactCount:1,HasVoted:false}] });
  const p = buildSyncPlan(L, new Map([['5155022', ok_(ACRO_JSON, bad)]]), CAT);
  assert.strictEqual(p.updates.length, 0); assert.strictEqual(p.flagged[0].reason, 'tags_incomplete'); ok('tags incoherentes: nivel entero sin actualizar');
}

// 5. Tag fuera del catálogo: se marca y no se actualiza
{
  const L = [base()[1]];
  const t = parseLevelTags({ Count:1, value:[{tagId:999,ReactCount:5,HasVoted:false}] });
  const p = buildSyncPlan(L, new Map([['5155022', ok_(ACRO_JSON, t)]]), CAT);
  assert.strictEqual(p.flagged[0].reason, 'tag_not_in_catalog'); ok('tag fuera del catálogo: marcado, sin actualizar');
}

// 6. Extreme Demon: no se toca ni se consulta
{
  const p = buildSyncPlan([base()[2]], new Map([['111', ok_(ACRO_JSON, ACRO_TAGS)]]), CAT);
  assert.strictEqual(p.updates.length, 0); assert.strictEqual(p.flagged.length, 0); assert.strictEqual(p.order_ids.length, 0);
  ok('Extreme Demon: fuera del plan');
}

// 7. Rating ausente: se marca unrated, conserva posición y no entra en el orden
{
  const j = { levelId: 5155022, rating: -1, defaultRating: 7, Meta:{ name:'X', description:null, difficulty:'hard', showcase:null } };
  const L = [base()[1]];
  const p = buildSyncPlan(L, new Map([['5155022', ok_(j, ACRO_TAGS)]]), CAT);
  assert.strictEqual(p.updates[0].gddl_rating, null);          // defaultRating no se usa
  assert.ok(p.flagged.some(f => f.reason === 'unrated'));
  assert.strictEqual(p.order_ids.length, 0); assert.strictEqual(p.moves.length, 0); ok('rating -1: unrated, sin movimiento, defaultRating ignorado');
}

// 8. Insane con puesto AREDL: se actualiza rating/tier, no se reordena
{
  const L = [{ id:2, gd_id:'5155022', difficulty:'Insane Demon', pos:11, aredlPos:40 }];
  const p = buildSyncPlan(L, new Map([['5155022', ok_(ACRO_JSON, ACRO_TAGS)]]), CAT);
  assert.strictEqual(p.updates[0].gddl_tier, 10); assert.strictEqual(p.order_ids.length, 0); ok('Insane con AREDL: rating/tier sí, orden no');
}

// 9. Orden por rating con fixtures controlados (levelId numérico, gd_id texto)
{
  const L = [
    { id:10, gd_id:'101', difficulty:'Easy Demon', pos:1, aredlPos:null },
    { id:11, gd_id:'102', difficulty:'Hard Demon', pos:2, aredlPos:null },
    { id:12, gd_id:'103', difficulty:'Insane Demon', pos:3, aredlPos:null },
  ];
  // FIXTURES CONTROLADOS: ratings de prueba, no verificados contra GDDL
  const mk = (levelId, rating) => ({ status:'ok', tags: parseLevelTags({Count:0,value:[]}),
    json:{ levelId, rating, Meta:{ name:'F'+levelId, description:null, difficulty:'easy', showcase:null } } });
  const f = new Map([['101', mk(101, 5)], ['102', mk(102, 9)], ['103', mk(103, 7)]]);
  const p = buildSyncPlan(L, f, CAT);
  assert.deepStrictEqual(p.order_ids, [11, 12, 10]);              // 9 > 7 > 5
  const viaAuto = Object.fromEntries(autoposition(L.map(l => ({ id:l.id, pos:l.pos, difficulty:l.difficulty, aredlPos:null,
      rating: p.updates.find(u => u.id === l.id).gddl_rating, found:true }))).map(m => [m.id, m.to]));
  assert.deepStrictEqual(viaAuto, { 10: 3, 11: 1, 12: 2 });
  ok('orden por rating: 11(9) > 12(7) > 10(5)');
}

// 10. Permutación: el orden resultante coincide entre autoposition y set_level_order simulado; sin duplicados
{
  const levels = [
    { id:1, pos:1, difficulty:'Easy Demon', aredlPos:null, rating:5, found:true },
    { id:2, pos:2, difficulty:'Hard Demon', aredlPos:null, rating:9, found:true },
    { id:3, pos:3, difficulty:'Insane Demon', aredlPos:null, rating:7, found:true },
    { id:4, pos:4, difficulty:'Extreme Demon', aredlPos:250, rating:99, found:true },
    { id:5, pos:5, difficulty:'Medium Demon', aredlPos:null, rating:null, found:false },
  ];
  const pool = levels.filter(l => ['Easy Demon','Medium Demon','Hard Demon','Insane Demon'].includes(l.difficulty) && !(l.aredlPos>0) && l.found);
  const order = [...pool].sort((a,b) => (b.rating-a.rating)||(a.pos-b.pos)).map(l => l.id);
  const after = simulateSetLevelOrder(levels, order);
  const byId = Object.fromEntries(after.map(l => [l.id, l.pos]));
  const viaAuto = Object.fromEntries(autoposition(levels).map(m => [m.id, m.to]));
  assert.deepStrictEqual(byId, viaAuto);
  assert.deepStrictEqual(Object.values(byId).sort((a,b)=>a-b), [1,2,3,4,5]);
  assert.strictEqual(byId[4], 4); assert.strictEqual(byId[5], 5);
  ok('set_level_order simulado = autoposición; sin huecos ni duplicados; Extreme y sin rating intactos');
}

// 11. Plan completo: expected_pos cubre exactamente el pool; updates no contienen difficulty
{
  const L = base();
  const f = new Map([['8660411', ok_(DM_JSON, parseLevelTags({Count:0,value:[]}))], ['5155022', ok_(ACRO_JSON, ACRO_TAGS)]]);
  const p = buildSyncPlan(L, f, CAT);
  assert.deepStrictEqual(Object.keys(p.expected_pos).map(Number).sort(), [1,2]);
  assert.ok(p.updates.every(u => !('difficulty' in u)));
  assert.ok(p.pending.some(x => x.startsWith('band_mismatch')));
  ok('plan: expected_pos = pool; updates sin difficulty; band_mismatch pendiente');
}

console.log(`\nRESUMEN sync plan: ${n}/${n} OK`);
