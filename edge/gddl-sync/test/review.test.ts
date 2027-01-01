// Revisión estática: garantías de seguridad comprobadas sobre el código fuente.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = ['../sync.ts', '../index.ts', '../lib.ts'].map(p => readFileSync(new URL(p, import.meta.url), 'utf8')).join('\n');
const MIG = readFileSync(new URL('../../../docs/gddl/migration_gddl_v4.sql', import.meta.url), 'utf8');
const APP = readFileSync(new URL('../../../app.js', import.meta.url), 'utf8');

test('Edge: ninguna escritura a niveles, récords ni anuncios; solo GET hacia GDDL', () => {
  assert.ok(!/PATCH|DELETE/.test(SRC), 'no debe haber PATCH ni DELETE');
  assert.ok(!/announce/i.test(SRC), 'no debe llamar a announce_* (Discord)');
  assert.ok(!/rest\/v1\/records[^`']*[`'].*method:\s*'(POST|PATCH)/.test(SRC), 'no escribe en records');
  assert.ok(!/aredl_pos\s*:/.test(SRC.replace(/aredlPos|aredl_pos\s*\?\?|x\.aredl_pos/g, '')), 'no escribe aredl_pos');
});
test('Migración: la RPC solo escribe columnas gddl_* y posiciones vía set_level_order', () => {
  const upd = MIG.slice(MIG.indexOf('update public.levels l set'), MIG.indexOf('where l.id = (v_u->>'));
  assert.ok(/gddl_/.test(upd));
  assert.ok(!/difficulty\s*=|aredl_pos\s*=|score_pos\s*=|plus\s*=|\bname\s*=|creator\s*=|video\s*=/.test(upd), 'solo gddl_* en el UPDATE');
  assert.ok(/perform public\.set_level_order\(v_ids\)/.test(MIG), 'reordena con la función existente');
  assert.ok(!/insert into public\.records|update public\.records|delete from public\.records/.test(MIG), 'no toca récords');
});
test('Migración: el bloqueo de tabla y la caducidad están presentes', () => {
  assert.ok(/lock table public\.levels in share row exclusive mode/.test(MIG));
  assert.ok(/interval '30 minutes'/.test(MIG));
  assert.ok(/for update/.test(MIG));
});
test('app.js: el panel GDDL no llama a announce ni a AUTO_AR/AREDL', () => {
  const gddl = APP.slice(APP.indexOf('// ===== GDDL:'), APP.indexOf('async function route()'));
  assert.ok(gddl.length > 500);
  assert.ok(!/announce/i.test(gddl), 'sin anuncios');
  assert.ok(!/aredl/i.test(gddl), 'sin AREDL');
  assert.ok(!/AUTO_AR/.test(gddl));
});
test('Extreme Demon fuera de la sincronización: el plan no lo consulta ni lo reordena', () => {
  assert.ok(/ELIGIBLE\.includes\(l\.difficulty/.test(SRC));
  assert.ok(!/ELIGIBLE = \[[^\]]*Extreme/.test(SRC));
});
