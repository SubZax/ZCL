# Genera el SQL que reproduce en staging los triggers y funciones de producción sobre las tablas de niveles,
# sugerencias, envíos y récords. Excluye los triggers que publican en Discord (announce_*), para no enviar nada.
# Uso: python3 gen_staging_triggers.py <prod-triggers-defs.json>   (el JSON vive fuera del repositorio)
import json, sys
d = json.load(open(sys.argv[1], encoding='utf-8'))
SKIP_FN = {'announce_completion', 'announce_community', 'announce_level', 'announce_move'}
out = ['begin;',
       # stub de staging: auth.role() lee el claim role del JWT, como en Supabase
       "create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::json->>'role', 'anon') $$;"]
for name, body in sorted(d['trigger_fn_defs'].items()):
    if name in SKIP_FN: continue
    out.append(body.rstrip().rstrip(';') + ';')
for t in d['triggers']:
    if t['fn'] in SKIP_FN or t['table'] == 'level_submissions': continue  # esa tabla no existe en la réplica
    out.append(f"drop trigger if exists {t['name']} on public.{t['table']};")
    out.append(t['def'].rstrip(';') + ';')
    if t['enabled'] == 'D': out.append(f"alter table public.{t['table']} disable trigger {t['name']};")
out.append('commit;')
print('\n'.join(out))
