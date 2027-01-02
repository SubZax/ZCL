# Mock de Supabase para la prueba de interfaz de la lista única. Datos: snapshot de producción con la migración aplicada (plus = false).
import json, copy, base64
from urllib.parse import urlparse, parse_qs

SNAP = json.load(open('/home/claude/backups/snapshot-2026-12-31-pre-unify.json', encoding='utf-8'))
ADMIN_ID = '11111111-2222-3333-4444-555555555555'
CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*'}

def fake_jwt():
    b = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip('=')
    return b({'alg': 'HS256'}) + '.' + b({'sub': ADMIN_ID, 'email': 'admin@test.local', 'exp': 4102444800, 'app_metadata': {'provider': 'discord'}}) + '.sig'


EMH = ('Easy Demon', 'Medium Demon', 'Hard Demon')
def _curve_map(levels):
    """Curva vigente por posición (espejo de _level_moon_curve en la BD)."""
    import math
    e = sorted([l for l in levels if l['difficulty'] in EMH], key=lambda l: (l['pos'], l['id']))
    n = len(e)
    return {l['id']: (65 if n <= 1 else math.floor(1 + 64 * ((n - k) / (n - 1)) ** 1.5 + 0.5)) for k, l in enumerate(e, start=1)}

def _assign_moon_values(levels, only_id=None):
    """Asigna moon_value a E/M/H sin valor (o solo a only_id). Nunca cambia valores ya asignados."""
    cm = _curve_map(levels)
    for l in levels:
        if l['difficulty'] in EMH and l.get('moon_value') is None and (only_id is None or l['id'] == only_id):
            l['moon_value'] = cm[l['id']]

class State:
    def __init__(self):
        self.caps = ['moon_request', 'moon_approve']   # capacidades del administrador de prueba
        self.corr = []       # moon_corrections
        self.audit = []      # moon_value_audit
        self.next_corr = 1
        self.gtags = []      # level_gddl_tags (solo lectura en la vista pública)
        self.levels = [dict(l, plus=False) for l in copy.deepcopy(SNAP['levels'])]
        _assign_moon_values(self.levels)  # como la migración: valor fijo de la curva vigente
        self.records = copy.deepcopy(SNAP['records'])
        self.log = []          # escrituras recibidas: (método, tabla/rpc, cuerpo)
        self.next_id = max(l['id'] for l in self.levels) + 1
        self.score_recalc()
    def score_recalc(self):
        ei = sorted([l for l in self.levels if l['difficulty'] in ('Extreme Demon', 'Insane Demon')], key=lambda l: (l['pos'], l['id']))
        for l in self.levels: l['score_pos'] = None
        for i, l in enumerate(ei): l['score_pos'] = i + 1
    def view(self):
        return sorted(copy.deepcopy(self.levels), key=lambda l: (l['pos'], l['id']))

STATE = State()

def _moon_rpc(name, body, ok):
    """Réplica simplificada de las RPC de lunas para la prueba de interfaz. La lógica real se prueba en SQL."""
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).isoformat()
    if name == 'admin_request_moon_correction':
        if not STATE.caps or 'moon_request' not in STATE.caps:
            return ok({'message': 'No tienes permiso para solicitar correcciones de lunas.'}, 400)
        lv = next((l for l in STATE.levels if l['id'] == body['p_level']), None)
        if lv is None or lv['difficulty'] not in EMH: return ok({'message': 'Solo los niveles Easy, Medium y Hard Demon tienen lunas.'}, 400)
        if not (1 <= body['p_value'] <= 65): return ok({'message': 'El valor de lunas debe estar entre 1 y 65.'}, 400)
        if len(body['p_reason'].strip()) < 10: return ok({'message': 'Indica un motivo de al menos 10 caracteres.'}, 400)
        if any(c['level_id'] == lv['id'] and c['status'] == 'pending' for c in STATE.corr):
            return ok({'message': 'Ya hay una corrección pendiente para este nivel.'}, 400)
        cid = STATE.next_corr; STATE.next_corr += 1
        STATE.corr.append({'id': cid, 'level_id': lv['id'], 'old_value': lv['moon_value'], 'new_value': body['p_value'], 'reason': body['p_reason'].strip(),
                           'requested_by': ADMIN_ID, 'requested_at': now, 'status': 'pending', 'decided_by': None, 'decided_at': None, 'decision_note': None})
        return ok(cid)
    if name == 'admin_decide_moon_correction':
        c = next((x for x in STATE.corr if x['id'] == body['p_id']), None)
        if c is None or c['status'] != 'pending': return ok({'message': 'La corrección ya no está pendiente.'}, 400)
        if 'moon_approve' not in STATE.caps: return ok({'message': 'No tienes permiso para aprobar correcciones de lunas.'}, 400)
        if c['requested_by'] == ADMIN_ID: return ok({'message': 'Otro administrador debe aprobar o rechazar la corrección.'}, 400)
        if body['p_approve']:
            lv = next(l for l in STATE.levels if l['id'] == c['level_id'])
            STATE.audit.append({'id': len(STATE.audit) + 1, 'level_id': c['level_id'], 'old_value': lv['moon_value'], 'new_value': c['new_value'],
                                'reason': c['reason'], 'actor': ADMIN_ID, 'requested_by': c['requested_by'], 'correction_id': c['id'], 'created_at': now})
            lv['moon_value'] = c['new_value']
            c.update(status='approved', decided_by=ADMIN_ID, decided_at=now, decision_note=body.get('p_note'))
        else:
            c.update(status='rejected', decided_by=ADMIN_ID, decided_at=now, decision_note=body.get('p_note'))
        return ok(None)
    if name == 'admin_cancel_moon_correction':
        c = next((x for x in STATE.corr if x['id'] == body['p_id']), None)
        if c is None or c['requested_by'] != ADMIN_ID or c['status'] != 'pending':
            return ok({'message': 'Solo quien la solicitó puede cancelarla.'}, 400)
        c.update(status='cancelled', decided_at=now)
        return ok(None)
    return ok(None)

def handle(route, request):
    url = urlparse(request.url)
    if 'supabase.co' not in url.netloc:
        return route.abort()
    path = url.path; q = parse_qs(url.query, keep_blank_values=True)
    body = request.post_data_json if request.post_data else None
    method = request.method
    def ok(data, status=200):
        return route.fulfill(status=status, content_type='application/json', body=json.dumps(data) if data is not None else '', headers=CORS)
    if method == 'OPTIONS':
        return route.fulfill(status=204, headers=CORS)
    if path.startswith('/auth/v1/'):
        return ok({})
    if path.startswith('/rest/v1/rpc/'):
        name = path.split('/')[-1]; STATE.log.append((method, name, body))
        if name == 'create_level_at':
            if body.get('p_plus'): return ok({'message': 'La Lista + ya no existe: añade el nivel a la lista única.', 'code': 'P0001'}, 400)
            nid = STATE.next_id; STATE.next_id += 1
            STATE.levels.append({'id': nid, 'name': body['p_name'], 'creator': body.get('p_creator', ''), 'gd_id': body.get('p_gd_id', ''), 'video': body.get('p_video', ''), 'plus': False,
                                 'difficulty': body.get('p_difficulty'), 'aredl_pos': None, 'pos': max(l['pos'] for l in STATE.levels) + 1, 'score_pos': None, 'created_at': None, 'moon_value': None})
            _assign_moon_values(STATE.levels, only_id=nid)
            STATE.score_recalc(); return ok(nid)
        if name in ('admin_request_moon_correction', 'admin_decide_moon_correction', 'admin_cancel_moon_correction'):
            return _moon_rpc(name, body, ok)
        if name == 'move_level_at':
            return ok({'from': 1, 'to': 2, 'changed': True})
        return ok(None)
    if path.startswith('/rest/v1/'):
        table = path[len('/rest/v1/'):].split('?')[0]
        if table == 'levels':
            if method == 'GET':
                rows = STATE.view()
                return ok(rows)
            STATE.log.append((method, table, body))
            if method == 'POST':
                return ok([body], 201)
            if method == 'PATCH':
                return ok(None, 204)
        if table == 'level_gddl_tags':
            return ok([dict(t) for t in STATE.gtags])
        if table == 'admin_capabilities':
            return ok([{'capability': c} for c in STATE.caps])
        if table == 'moon_corrections':
            rows = [dict(c) for c in STATE.corr]
            if 'status=eq.pending' in path + '?' + url.query: rows = [r for r in rows if r['status'] == 'pending']
            return ok(rows)
        if table == 'moon_value_audit':
            return ok([dict(a) for a in STATE.audit])
        if table == 'records_pub':
            return ok(STATE.records)
        if table == 'admins':
            return ok([{'user_id': ADMIN_ID, 'is_owner': True}])
        if table == 'profiles':
            return ok([{'id': ADMIN_ID, 'username': 'admin_test', 'avatar_url': None, 'needs_setup': False}])
        if method in ('POST', 'PATCH', 'DELETE', 'PUT'):
            STATE.log.append((method, table, body))
            return ok([{'id': 9001, 'status': 'pending'}], 201 if method == 'POST' else 200)
        return ok([])
    return route.abort()
