// moon_report.ts — informe de impacto en lunas. SOLO LECTURA: no modifica nada, no escribe en la base.
// Uso: node moon_report.ts levels.json completions.json [ratings.json] [--illustrative-reverse]
//   ratings.json: { "<levelId>": rating } obtenido de GDDL en staging. Sin él no hay reordenamiento real.
//   --illustrative-reverse: escenario HIPOTÉTICO (ratings invertidos respecto al puesto actual). No son datos de GDDL.
import { readFileSync } from 'node:fs';
import { buildSyncPlan, playerImpact, moonValues, simulateSetLevelOrder, orderIds, type ZclLevel, type Fetched, type CatalogTag } from '../lib.ts';

const [levelsPath, compPath, ratingsPath] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const illustrative = process.argv.includes('--illustrative-reverse');
const levels: any[] = JSON.parse(readFileSync(levelsPath!, 'utf8'));
const comps: any[] = JSON.parse(readFileSync(compPath!, 'utf8'));
let ratings: Record<string, number> = ratingsPath ? JSON.parse(readFileSync(ratingsPath, 'utf8')) : {};
if (illustrative) {
  // Escenario hipotético: dentro de cada dificultad elegible, el rating es inverso al puesto (el más bajo arriba).
  const el = levels.filter(l => ['Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon'].includes(l.difficulty) && !(l.aredl_pos > 0));
  el.forEach((l, i) => { ratings[String(l.id)] = i + 1; });   // el de más arriba recibe el rating más bajo
}
const haveRating = (l: any) => ratings[String(l.id)] !== undefined;

function scenario(name: string, include: (l: any) => boolean) {
  // Reordenamiento con buildSyncPlan: pasa por la misma lógica que la aplicación real.
  const zl: ZclLevel[] = levels.map(l => ({ id: l.id, gd_id: String(l.id), difficulty: l.difficulty, pos: l.pos, aredlPos: l.aredl_pos }));
  const fetched = new Map<string, Fetched>();
  for (const l of levels) if (include(l) && haveRating(l)) {
    fetched.set(String(l.id), { status: 'ok', json: { levelId: Number(l.id), rating: ratings[String(l.id)], Meta: { name: '', description: null, difficulty: 'easy', showcase: null } },
      tags: { associations: [], issues: [] } });
  }
  const cat = new Map<number, CatalogTag>();
  const plan = buildSyncPlan(zl.filter(l => include(levels.find(x => x.id === l.id)) || !ELIG(l.difficulty)), fetched, cat);
  const newPos = new Map(levels.map(l => [l.id, l.pos] as const));
  for (const m of plan.moves) newPos.set(m.id, m.to);
  const imp = playerImpact(comps, levels.map(l => ({ id: l.id, pos: l.pos, difficulty: l.difficulty })),
    levels.map(l => ({ id: l.id, pos: newPos.get(l.id)!, difficulty: l.difficulty })));
  const movedEMH = plan.moves.filter(m => ['Easy Demon', 'Medium Demon', 'Hard Demon'].includes(levels.find(l => l.id === m.id)!.difficulty));
  const gained = imp.players.filter(p => p.moons.diff > 0), lost = imp.players.filter(p => p.moons.diff < 0);
  const moonChangeLevels = movedEMH.map(m => ({ id: m.id, from: m.from, to: m.to, moonsBefore: moonValues(levels.map(l => ({ id: l.id, pos: l.pos, difficulty: l.difficulty }))).get(m.id), moonsAfter: moonValues(levels.map(l => ({ id: l.id, pos: newPos.get(l.id)!, difficulty: l.difficulty }))).get(m.id) }));
  return {
    escenario: name,
    niveles_reordenados: plan.moves.length,
    niveles_EMH_que_cambian_puesto: movedEMH.length,
    jugadores_con_cambio_de_lunas: imp.players.filter(p => p.moons.diff !== 0).length,
    jugadores_que_ganan_lunas: gained.length,
    jugadores_que_pierden_lunas: lost.length,
    variacion_total_lunas: imp.totals.moons_diff,
    jugadores_con_cambio_de_puntos: imp.players.filter(p => p.points.diff !== 0).length,
    variacion_total_puntos: imp.totals.points_diff,
    niveles_EMH_con_cambio: moonChangeLevels,
  };
}
const ELIG = (d: string | null) => ['Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon'].includes(d ?? '');
const result = {
  datos: { ratings_disponibles: Object.keys(ratings).length, modo: illustrative ? 'ILUSTRATIVO (no son datos GDDL)' : (Object.keys(ratings).length ? 'ratings de GDDL' : 'sin ratings: solo exposición') },
  exposicion_actual: {
    jugadores_con_algun_record_100: new Set(comps.map(c => c.player_lc)).size,
    jugadores_con_record_100_en_EMH: new Set(comps.filter(c => ['Easy Demon', 'Medium Demon', 'Hard Demon'].includes(levels.find(l => l.id === c.level_id)?.difficulty)).map(c => c.player_lc)).size,
    lunas_totales_actuales: [...moonValues(levels.map(l => ({ id: l.id, pos: l.pos, difficulty: l.difficulty }))).values()].reduce((a, b) => a + b, 0),
  },
  cuatro_dificultades: scenario('Autoposicionamiento de Easy, Medium, Hard e Insane', l => ELIG(l.difficulty) && !(l.aredl_pos > 0)),
  solo_insane: scenario('Solo Insane', l => l.difficulty === 'Insane Demon' && !(l.aredl_pos > 0)),
};
console.log(JSON.stringify(result, null, 2));
