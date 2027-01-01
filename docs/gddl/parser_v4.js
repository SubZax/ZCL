// Parser de la API GDDL v4 (GET /api/levels/{gd_id}). Función pura: no hace peticiones ni toca la base de datos.
// Verificado con Geode-GDDLIntegration v1.3.7 (a96fbf4) y una respuesta real: GET /api/levels/8660411 → 200.
// Campos usados: levelId, rating, Meta.name, Meta.difficulty, Meta.showcase, Meta.description.
// NO verificados aún: /api/levels/{id}/tags (forma de respuesta), y si Meta.description es la descripción del nivel.

// Redondeo como std::round: la mitad se aleja de cero (no Math.round, que redondea -2.5 a -2).
function roundHalfAway(x) {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

// Rating válido: número finito >= 0. -1, ausente, null o NaN => sin rating. NO se usa defaultRating.
function parseRating(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

// Meta.difficulty llega en minúsculas ("easy"). Solo "easy" está verificado; el resto es inferencia.
const META_DIFF = { easy: 'Easy Demon', medium: 'Medium Demon', hard: 'Hard Demon', insane: 'Insane Demon', extreme: 'Extreme Demon' };

// Devuelve { found, reason?, gdId, rating, tier, name, metaDifficulty, difficulty, showcase, description }.
// json: cuerpo JSON de la respuesta 200. gdId: el id pedido.
function parseLevelV4(json, gdId) {
  if (!json || typeof json !== 'object' || json.levelId !== gdId) {
    return { found: false, reason: 'id_mismatch', gdId };
  }
  const meta = json.Meta || {};
  const rating = parseRating(json.rating);
  const tier = rating === null ? null : roundHalfAway(rating);
  return {
    found: true,
    gdId,
    rating,                                   // null => unrated
    tier,                                     // null si unrated
    name: typeof meta.name === 'string' ? meta.name : null,
    metaDifficulty: typeof meta.difficulty === 'string' ? meta.difficulty : null,
    difficulty: META_DIFF[String(meta.difficulty || '').toLowerCase()] || null,
    showcase: typeof meta.showcase === 'string' ? meta.showcase : null,   // id de vídeo de YouTube
    description: typeof meta.description === 'string' ? meta.description : null
  };
}

// 404 => no encontrado en GDDL (se marca para revisión admin, no se mueve).
function parseNotFound(status, gdId) {
  return status === 404 ? { found: false, reason: 'not_found', gdId } : { found: false, reason: 'http_' + status, gdId };
}

if (typeof module !== 'undefined') module.exports = { roundHalfAway, parseRating, parseLevelV4, parseNotFound, META_DIFF };
