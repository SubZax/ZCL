// Autoposicionamiento por GDDL Rating (Fase GDDL). Función pura: no toca la base de datos.
// Elegibles: Easy, Medium, Hard e Insane Demon con rating válido y nivel encontrado en GDDL.
// Excepción: un nivel con puesto en la AREDL (aredlPos) no se reordena, aunque sea Insane; sí recibe su rating y tier.
// - Los elegibles con rating válido se ordenan por rating (mayor arriba); empates: conservan su orden actual.
// - Ocupan los mismos puestos que ocupaban ellos (una permutación entre sus puestos): no hay huecos ni duplicados.
// - Extreme Demon, elegibles sin rating o no encontrados, y cualquier otro nivel conservan su puesto.
// - El tier no interviene en el orden.
const ELIGIBLE = ['Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon'];

function autoposition(levels) {
  const pool = levels.filter(l => ELIGIBLE.includes(l.difficulty) && !(l.aredlPos > 0) && l.found && Number.isFinite(l.rating));
  const slots = pool.map(l => l.pos).sort((a, b) => a - b);               // puestos que ocupan hoy
  const ordered = [...pool].sort((a, b) => (b.rating - a.rating) || (a.pos - b.pos)); // estable por puesto actual
  const newPos = new Map(ordered.map((l, i) => [l.id, slots[i]]));
  return levels.map(l => ({ id: l.id, from: l.pos, to: newPos.has(l.id) ? newPos.get(l.id) : l.pos }));
}

// Solo lo que cambia, para la vista previa del panel.
function previewMoves(levels) {
  return autoposition(levels).filter(m => m.from !== m.to);
}

if (typeof module !== 'undefined') module.exports = { autoposition, previewMoves, ELIGIBLE };
