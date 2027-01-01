// Tags de GDDL (API v4). Funciones puras: no hacen peticiones ni tocan la base de datos.
// Datos verificados por el usuario con pruebas locales (PowerShell):
//   GET /api/tags                   => { value: [{ id, name, description, ordering }], Count }
//   GET /api/levels/{id}/tags       => { value: [{ tagId, ReactCount, HasVoted }], Count }
//   GET /api/levels/{id}/tags/eligible => { eligible: boolean }
// Solo lectura. ZCL nunca vota, asigna, modifica ni elimina tags en GDDL.
// "eligible" NO filtra la importación de tags existentes.
// HasVoted no se guarda: depende de la cuenta que hace la petición, no del nivel.

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const isInt = v => Number.isInteger(v);

// Catálogo. Devuelve Map id => { id, name, description, ordering } y lista de incidencias.
function parseCatalog(json) {
  const issues = [];
  if (!json || !Array.isArray(json.value)) return { tags: new Map(), issues: ['catalog_malformed'] };
  const tags = new Map();
  for (const t of json.value) {
    if (!t || !isInt(t.id) || typeof t.name !== 'string' || t.name === '' || tags.has(t.id)) {
      issues.push('catalog_entry_invalid'); continue;
    }
    tags.set(t.id, {
      id: t.id,
      name: t.name,
      description: typeof t.description === 'string' ? t.description : null,  // null si la API no la trae
      ordering: isInt(t.ordering) ? t.ordering : null
    });
  }
  if (isInt(json.Count) && json.Count !== tags.size) issues.push('catalog_count_mismatch');
  return { tags, issues };
}

// Asociaciones de un nivel. Se conservan TODAS. Cualquier incidencia => el caller no aplica nada (sin actualizaciones parciales).
function parseLevelTags(json) {
  const issues = [];
  if (!json || !Array.isArray(json.value)) return { associations: [], issues: ['tags_malformed'] };
  const associations = [];
  const seen = new Set();
  for (const a of json.value) {
    if (!a || !isInt(a.tagId) || !isInt(a.ReactCount) || a.ReactCount < 0) { issues.push('tag_entry_invalid'); continue; }
    if (seen.has(a.tagId)) { issues.push('tag_duplicate'); continue; }
    seen.add(a.tagId);
    associations.push({ tagId: a.tagId, reactCount: a.ReactCount });
  }
  if (isInt(json.Count) && json.Count !== json.value.length) issues.push('tags_count_mismatch');
  return { associations, issues };
}

// Asociaciones cuyo tagId no existe en el catálogo: se marcan, no se descartan.
function unknownTagIds(associations, catalog) {
  return associations.filter(a => !catalog.has(a.tagId)).map(a => a.tagId);
}

// Dos tags representativos: mayor ReactCount; empate => ordering del catálogo (null al final); luego tagId.
// Un solo tag => uno. Sin tags => []. Nunca inventa tags ni usa tags desconocidos.
function representativeTags(associations, catalog, n = 2) {
  const known = associations.filter(a => catalog.has(a.tagId));
  known.sort((a, b) => {
    if (b.reactCount !== a.reactCount) return b.reactCount - a.reactCount;
    const ta = catalog.get(a.tagId), tb = catalog.get(b.tagId);
    const oa = ta.ordering === null ? Infinity : ta.ordering;
    const ob = tb.ordering === null ? Infinity : tb.ordering;
    if (oa !== ob) return oa < ob ? -1 : 1;
    return a.tagId - b.tagId;
  });
  return known.slice(0, n).map(a => ({ tagId: a.tagId, name: catalog.get(a.tagId).name, reactCount: a.reactCount }));
}

// Showcase de YouTube: id de 11 caracteres válidos. Solo con id válido se construye el enlace.
function validateShowcase(v) {
  if (typeof v === 'string' && YT_ID.test(v)) return { valid: true, url: 'https://www.youtube.com/watch?v=' + v };
  return { valid: false, url: null };
}

if (typeof module !== 'undefined') module.exports = { parseCatalog, parseLevelTags, unknownTagIds, representativeTags, validateShowcase };
