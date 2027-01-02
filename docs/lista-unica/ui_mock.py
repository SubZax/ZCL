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
