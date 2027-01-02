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

const MOON_SQL = readFileSync(new URL('../../../docs/lunas/migration_moon_value.sql', import.meta.url), 'utf8');
const LUNAS_SRC = APP.slice(APP.indexOf('const LUNAS_EMH'), APP.indexOf('async function route()'));
test('app.js: la web calcula lunas con moon_value (valor fijo), no con la curva por posición', () => {
  const line = APP.split('\n').find(l => l.startsWith('const moonMap')) || '';
  assert.ok(/moon_value/.test(line), 'moonMap debe leer moon_value');
  assert.ok(!/curve|curva|\bpos\b|position/i.test(line), 'moonMap no debe depender de la posición');
});
test('app.js: el panel de lunas no anuncia en Discord y usa solo las RPC de corrección autorizada', () => {
  assert.ok(LUNAS_SRC.length > 500, 'bloque de lunas localizado');
  assert.ok(!/announce/i.test(LUNAS_SRC), 'sin announce_*');
  assert.ok(!/admin_set_moon_value/.test(APP), 'la corrección libre ya no existe en la web');
  for (const rpc of ['admin_request_moon_correction', 'admin_decide_moon_correction', 'admin_cancel_moon_correction'])
    assert.ok(LUNAS_SRC.includes(rpc), `usa ${rpc}`);
  assert.ok(!/AUTO_AR|aredl_pos\s*=|rest\('levels[^']*',\s*\{\s*method:\s*'PATCH'/.test(LUNAS_SRC), 'no toca AUTO_AR ni AREDL');
});
test('Migración: la corrección libre admin_set_moon_value se elimina y moon_value tiene guardia', () => {
  assert.ok(/drop function if exists public\.admin_set_moon_value/.test(MOON_SQL), 'elimina admin_set_moon_value');
  assert.ok(!/create or replace function public\.admin_set_moon_value/.test(MOON_SQL), 'no la vuelve a crear');
  assert.ok(/_moon_write_guard/.test(MOON_SQL), 'tiene guardia de escritura');
});
test('Reglamento público: incluye el texto oficial de lunas fijas', () => {
  const oficial = 'Cada nivel de las categorías Easy Demon, Medium Demon y Hard Demon tiene un valor fijo de lunas asignado al ingresar a la lista. Este valor no cambia cuando el nivel cambia de posición.';
  assert.ok(APP.includes(oficial), 'texto exacto en app.js');
});
