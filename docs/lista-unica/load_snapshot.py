# Genera el SQL que carga una copia de producción (JSON local, fuera del repositorio) en una base de staging.
# Uso: python3 load_snapshot.py <snapshot.json> > carga.sql
import json, sys
snap = json.load(open(sys.argv[1], encoding='utf-8'))
def dollar(s):  # cita sin colisión con el contenido
    tag = 'J'
    while f'${tag}$' in s: tag += 'X'
    return f'${tag}${s}${tag}$'
out = ['begin;',
       'alter table public.levels disable trigger user;',
       'alter table public.records disable trigger user;',
       'alter table public.submissions disable trigger user;',
       'alter table public.level_suggestions disable trigger user;',
       'truncate public.records, public.submissions, public.level_suggestions, public.levels restart identity;']
for table in ['levels', 'records', 'submissions', 'level_suggestions']:
    rows = snap[table] or []
    out.append(f"insert into public.{table} select * from jsonb_populate_recordset(null::public.{table}, {dollar(json.dumps(rows, ensure_ascii=False))}::jsonb);")
if 'admins' in snap:  # requiere staging_align_admins.sql (columna is_owner, igual que producción)
    rows = snap['admins'] or []
    out.append('delete from public.admins;')
    out.append(f"insert into public.admins (user_id, is_owner) select user_id, is_owner from jsonb_populate_recordset(null::public.admins, {dollar(json.dumps(rows, ensure_ascii=False))}::jsonb);")
out += ['select setval(pg_get_serial_sequence(\'public.levels\', \'id\'), (select max(id) from public.levels));',
        'select setval(pg_get_serial_sequence(\'public.records\', \'id\'), coalesce((select max(id) from public.records), 1));',
        'select setval(pg_get_serial_sequence(\'public.submissions\', \'id\'), coalesce((select max(id) from public.submissions), 1));',
        'select setval(pg_get_serial_sequence(\'public.level_suggestions\', \'id\'), coalesce((select max(id) from public.level_suggestions), 1));',
        'alter table public.levels enable trigger user;',
        'alter table public.records enable trigger user;',
        'alter table public.submissions enable trigger user;',
        'alter table public.level_suggestions enable trigger user;',
        'commit;']
print('\n'.join(out))
