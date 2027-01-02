// moon_report.ts — informe de lunas con valores fijos (levels.moon_value). SOLO LECTURA: no escribe en ninguna base.
//
// Uso:
//   node moon_report.ts levels.json completions.json [ratings.json] [--illustrative-reverse] [--check-curve]
//
//   levels.json       filas de levels con id, name, difficulty, pos, aredl_pos, moon_value (exportadas de staging/producción).
//   completions.json  récords al 100 %: { player_lc, name, level_id }.
//   ratings.json      opcional: { "<levelId>": rating } de GDDL. Sin él solo se informa de la exposición actual.
//   --illustrative-reverse  escenario HIPOTÉTICO (ratings invertidos). NO son datos de GDDL.
//   --check-curve     compara moon_value con la curva por posición actual, solo a título informativo
//                     (las diferencias son esperadas: los valores son definitivos y no dependen de la posición).
//
// Invariantes (si fallan, el proceso termina con código 1):
//   I1. Ningún nivel Easy/Medium/Hard tiene moon_value nulo.
//   I2. Reordenar con la lógica de GDDL no cambia las lunas de ningún jugador.
//   I3. Extreme e Insane no tienen lunas (moon_value nulo o ignorado).
import { readFileSync } from 'node:fs';
import { buildSyncPlan, playerImpact, moonValues, moonCurveByPosition, type ZclLevel, type Fetched, type CatalogTag } from '../lib.ts';

const EMH = ['Easy Demon', 'Medium Demon', 'Hard Demon'];
const ELIG = ['Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon'];
const flags = new Set(process.argv.filter(a => a.startsWith('--')));
const [levelsPath, compPath, ratingsPath] = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!levelsPath || !compPath) { console.error('Uso: node moon_report.ts levels.json completions.json [ratings.json] [--illustrative-reverse] [--check-curve]'); process.exit(2); }

const levels: any[] = JSON.parse(readFileSync(levelsPath, 'utf8'));
const comps: any[] = JSON.parse(readFileSync(compPath, 'utf8'));
const ratings: Record<string, number> = ratingsPath ? JSON.parse(readFileSync(ratingsPath, 'utf8')) : {};
if (flags.has('--illustrative-reverse')) {
  // Escenario hipotético: dentro de las dificultades elegibles, el de más arriba recibe el rating más bajo.
  levels.filter(l => ELIG.includes(l.difficulty) && !(l.aredl_pos > 0)).forEach((l, i) => { ratings[String(l.id)] = i + 1; });
}

const snapshot = (pos: (id: number) => number) =>
  levels.map(l => ({ id: l.id, pos: pos(l.id), difficulty: l.difficulty, moon_value: l.moon_value ?? null }));
const basePos = (id: number) => levels.find(l => l.id === id).pos;
const before = snapshot(basePos);
const mBefore = moonValues(before);
const totalMoons = (m: Map<number, number>) => [...m.values()].reduce((a, b) => a + b, 0);

// I1 e I3
const sinValor = levels.filter(l => EMH.includes(l.difficulty) && (l.moon_value === null || l.moon_value === undefined)).map(l => l.id);
const extremeConLunas = levels.filter(l => !EMH.includes(l.difficulty) && (l.moon_value ?? null) !== null).map(l => l.id);

// Exposición actual
const exposicion = {
  jugadores_con_record_100: new Set(comps.map(c => c.player_lc)).size,
  jugadores_con_record_100_en_EMH: new Set(comps.filter(c => mBefore.has(c.level_id)).map(c => c.player_lc)).size,
  suma_valores_por_nivel: totalMoons(mBefore),
  lunas_por_jugador_total: comps.filter(c => mBefore.has(c.level_id)).reduce((a, c) => a + (mBefore.get(c.level_id) ?? 0), 0),
};

// Escenario de reordenamiento con la lógica real de GDDL (buildSyncPlan)
function scenario(name: string, include: (l: any) => boolean) {
  const zl: ZclLevel[] = levels.map(l => ({ id: l.id, gd_id: String(l.id), difficulty: l.difficulty, pos: l.pos, aredlPos: l.aredl_pos ?? null }));
  const fetched = new Map<string, Fetched>();
  for (const l of levels) if (include(l) && ratings[String(l.id)] !== undefined) {
    fetched.set(String(l.id), { status: 'ok', json: { levelId: Number(l.id), rating: ratings[String(l.id)], Meta: { name: '', description: null, difficulty: 'easy', showcase: null } },
      tags: { associations: [], issues: [] } });
  }
  const plan = buildSyncPlan(zl, fetched, new Map<number, CatalogTag>());
  const newPos = new Map<number, number>(levels.map(l => [l.id, l.pos]));
  for (const m of plan.moves) newPos.set(m.id, m.to);
  const after = snapshot(id => newPos.get(id)!);
  const imp = playerImpact(comps, before, after);
  const movedEMH = plan.moves.filter(m => EMH.includes(levels.find(l => l.id === m.id)!.difficulty));
  return {
    escenario: name,
    niveles_reordenados: plan.moves.length,
    niveles_EMH_que_cambian_de_puesto: movedEMH.length,
    jugadores_con_cambio_de_puntos: imp.players.filter(p => p.points.diff !== 0).length,
    variacion_total_puntos: imp.totals.points_diff,
    jugadores_con_cambio_de_lunas: imp.players.filter(p => p.moons.diff !== 0).length,
    variacion_total_lunas: imp.totals.moons_diff,
    pendientes_revision: plan.flagged.map(f => ({ id: f.id, gd_id: f.gd_id, reason: f.reason })),
  };
}

const escenarios = [
  scenario('Autoposicionamiento Easy, Medium, Hard e Insane', l => ELIG.includes(l.difficulty) && !(l.aredl_pos > 0)),
  scenario('Solo Insane', l => l.difficulty === 'Insane Demon' && !(l.aredl_pos > 0)),
];
const invariantes = {
  I1_emh_sin_valor: sinValor,
  I2_reordenar_no_cambia_lunas: escenarios.every(e => e.jugadores_con_cambio_de_lunas === 0 && e.variacion_total_lunas === 0),
  I3_extreme_sin_lunas: extremeConLunas,
};

const result: any = {
  datos: {
    modo: flags.has('--illustrative-reverse') ? 'ILUSTRATIVO (no son datos GDDL)' : (ratingsPath ? 'ratings de GDDL' : 'sin ratings: solo exposición e invariantes'),
    ratings_disponibles: Object.keys(ratings).length,
    niveles: levels.length,
  },
  exposicion_actual: exposicion,
  escenarios: ratingsPath || flags.has('--illustrative-reverse') ? escenarios : 'no calculado (falta ratings.json)',
  invariantes,
};
if (flags.has('--check-curve')) {
  const curva = moonCurveByPosition(before);
  result.informativo_curva_por_posicion = {
    nota: 'Diferencias esperadas: los valores son definitivos. Solo informativo.',
    niveles_distintos_de_la_curva_actual: levels.filter(l => curva.has(l.id) && l.moon_value !== null && curva.get(l.id) !== l.moon_value).map(l => ({ id: l.id, name: l.name, moon_value: l.moon_value, curva_actual: curva.get(l.id) })),
  };
}
console.log(JSON.stringify(result, null, 2));

const fallo = sinValor.length > 0 || extremeConLunas.length > 0 || !invariantes.I2_reordenar_no_cambia_lunas;
if (fallo) { console.error('INVARIANTE NO CUMPLIDA'); process.exit(1); }
