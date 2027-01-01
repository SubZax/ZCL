// Plan de sincronización GDDL (Fase GDDL). Función pura: recibe datos ya obtenidos de GDDL y devuelve el plan.
// No hace peticiones ni escribe en la base. La Edge Function gddl-sync la usa para la vista previa.
// Reglas:
// - Solo Easy, Medium, Hard e Insane Demon. Extreme Demon queda fuera y no se toca.
// - Un nivel con incidencia (404, error de red, respuesta incompleta, tags incoherentes o tag fuera del catálogo)
//   NO se actualiza en absoluto y se marca para revisión: así no quedan datos a medias.
// - Rating ausente, -1 o inválido: se marca (unrated), se conserva la posición y no entra en el orden.
// - Showcase inválido: se guarda null y se marca; no bloquea el resto del nivel.
// - Nivel con puesto AREDL: se actualizan rating/tier/datos, pero no entra en el reordenamiento.
// - El orden usa solo el rating (autoposicion.js). Tier no interviene.
// - GDDL nunca cambia la dificultad: ninguna actualización contiene "difficulty".
// - band_mismatch: PENDIENTE. Los rangos de rating por dificultad no están verificados; no se calcula.
const { autoposition, ELIGIBLE } = require('./autoposicion');
const { representativeTags, validateShowcase } = require('./tags');
const { parseLevelV4 } = require('./parser_v4');

// levels: [{ id, gd_id, difficulty, pos, aredlPos }]  (estado actual de ZCL)
// fetched: Map gd_id => { status: 'ok'|'not_found'|'error', json?, tags?: {associations, issues}, error? }
//   json: cuerpo de GET /api/levels/{id}; tags: resultado de parseLevelTags(GET /api/levels/{id}/tags)
// catalog: Map tagId => { id, name, description, ordering }  (resultado de parseCatalog(GET /api/tags))
function buildSyncPlan(levels, fetched, catalog) {
  const flagged = [];
  const updates = [];
  const fetchedOk = new Map();   // id ZCL => { rating, level, associations }

  for (const l of levels) {
    if (!ELIGIBLE.includes(l.difficulty)) continue;            // Extreme y otros: no se tocan
    const f = fetched.get(l.gd_id);
    if (!f) { flagged.push({ id: l.id, gd_id: l.gd_id, reason: 'no_fetch' }); continue; }
    if (f.status === 'not_found') { flagged.push({ id: l.id, gd_id: l.gd_id, reason: 'not_found' }); continue; }
    if (f.status !== 'ok') { flagged.push({ id: l.id, gd_id: l.gd_id, reason: 'fetch_error', detail: f.error || null }); continue; }

    const lv = parseLevelV4(f.json, Number(l.gd_id));   // gd_id es texto en ZCL; levelId es número en GDDL
    if (!lv.found) { flagged.push({ id: l.id, gd_id: l.gd_id, reason: 'incomplete', detail: lv.reason }); continue; }
    if (f.tags.issues.length) { flagged.push({ id: l.id, gd_id: l.gd_id, reason: 'tags_incomplete', detail: f.tags.issues }); continue; }
    const unknown = f.tags.associations.filter(a => !catalog.has(a.tagId)).map(a => a.tagId);
    if (unknown.length) { flagged.push({ id: l.id, gd_id: l.gd_id, reason: 'tag_not_in_catalog', detail: unknown }); continue; }

    const show = validateShowcase(lv.showcase);
    if (!show.valid && lv.showcase !== null) flagged.push({ id: l.id, gd_id: l.gd_id, reason: 'showcase_invalid' });
    if (lv.rating === null) flagged.push({ id: l.id, gd_id: l.gd_id, reason: 'unrated' });

    const reps = representativeTags(f.tags.associations, catalog, 2);
    const repRank = new Map(reps.map((t, i) => [t.tagId, i + 1]));
    updates.push({
      id: l.id,
      gd_id: l.gd_id,
      gddl_status: lv.rating === null ? 'unrated' : 'ok',
      gddl_rating: lv.rating,
      gddl_tier: lv.tier,
      gddl_name: lv.name,
      gddl_showcase: show.valid ? lv.showcase : null,
      gddl_description: lv.description,
      tags: f.tags.associations.map(a => ({ tag_id: a.tagId, react_count: a.reactCount, rep_rank: repRank.get(a.tagId) || null }))
    });
    fetchedOk.set(l.id, { rating: lv.rating });
  }

  // Ordenamiento: solo niveles con rating válido, sin puesto AREDL (autoposicion.js ya lo aplica)
  const withData = levels.map(l => {
    const u = updates.find(x => x.id === l.id);
    return { id: l.id, pos: l.pos, difficulty: l.difficulty, aredlPos: l.aredlPos,
             rating: u && u.gddl_rating !== null ? u.gddl_rating : null,
             found: !!u && u.gddl_rating !== null };
  });
  const moves = autoposition(withData).filter(m => m.from !== m.to);
  const pool = withData.filter(l => ELIGIBLE.includes(l.difficulty) && !(l.aredlPos > 0) && l.found);
  const order_ids = [...pool].sort((a, b) => (b.rating - a.rating) || (a.pos - b.pos)).map(l => l.id);
  const expected_pos = Object.fromEntries(pool.map(l => [l.id, l.pos]));   // para detectar cambios desde la vista previa

  return {
    updates, flagged, moves, order_ids, expected_pos,
    pending: ['band_mismatch: sin rangos verificados, no se calcula']
  };
}

// Simula set_level_order(ids) de la base: los ids reciben, en el orden dado, los puestos que ya ocupaban.
function simulateSetLevelOrder(levels, ids) {
  const byId = new Map(levels.map(l => [l.id, { ...l }]));
  const slots = ids.map(id => byId.get(id).pos).sort((a, b) => a - b);
  ids.forEach((id, i) => { byId.get(id).pos = slots[i]; });
  return [...byId.values()];
}

if (typeof module !== 'undefined') module.exports = { buildSyncPlan, simulateSetLevelOrder };
