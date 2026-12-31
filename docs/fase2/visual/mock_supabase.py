# Mock de Supabase para pruebas visuales: sirve datos del snapshot post-Fase 1 y aplica
# las mismas reglas que set_level_order (slot-preserving) y los triggers de score_pos.
import json, copy, base64
from urllib.parse import urlparse, parse_qs

SNAP = json.load(open('/home/claude/zcl-backup/zcl-backup-post-fase1.json', encoding='utf-8'))
ADMIN_ID = '11111111-2222-3333-4444-555555555555'

def fake_jwt():
    b = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip('=')
    return b({'alg': 'HS256'}) + '.' + b({'sub': ADMIN_ID, 'email': 'admin@test.local', 'exp': 4102444800, 'app_metadata': {'provider': 'discord'}}) + '.sig'

class State:
    def __init__(self):
        self.levels = copy.deepcopy(SNAP['levels'])
        self.records = copy.deepcopy(SNAP['records'])
        self.calls = []
        self.next_id = max(l['id'] for l in self.levels) + 1
        self.fail_next_order = False
        self.score_recalc()
    def score_recalc(self):
        ei = sorted([l for l in self.levels if l['difficulty'] in ('Extreme Demon', 'Insane Demon')], key=lambda l: (l['pos'], l['id']))
        for l in self.levels: l['score_pos'] = None
        for i, l in enumerate(ei): l['score_pos'] = i + 1
    def set_order(self, ids):
        if self.fail_next_order: raise RuntimeError('fallo inyectado')
        byid = {l['id']: l for l in self.levels}
        assert len(set(ids)) == len(ids), 'IDs duplicados.'
        assert all(i in byid for i in ids), 'ID inexistente.'
        slots = sorted(byid[i]['pos'] for i in ids)
        for k, i in enumerate(ids): byid[i]['pos'] = slots[k]
        self.score_recalc()
    def view(self):
        return sorted(copy.deepcopy(self.levels), key=lambda l: (l['pos'], l['id']))

STATE = State()
CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*'}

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
        name = path.split('/')[-1]
        if name == 'set_level_order':
            try:
                STATE.set_order(body['ids']); STATE.calls.append(('set_level_order', list(body['ids'])))
                return ok(None)
            except AssertionError as e:
                return ok({'message': str(e), 'code': 'P0001'}, 400)
            except RuntimeError as e:
                return ok({'message': str(e), 'code': 'XX000'}, 500)
        if name.startswith('announce_'):
            STATE.calls.append((name, body)); return ok(None)
        return ok(None)
    if path.startswith('/rest/v1/'):
        table = path[len('/rest/v1/'):]
        if table.startswith('levels'):
            if method == 'GET':
                rows = STATE.view()
                if 'id' in q and q['id'][0].startswith('eq.'):
                    rows = [r for r in rows if str(r['id']) == q['id'][0][3:]]
                return ok(rows)
            if method == 'POST':
                row = dict(body); row['id'] = STATE.next_id; STATE.next_id += 1
                row.setdefault('aredl_pos', None); row.setdefault('score_pos', None); row.setdefault('created_at', None)
                STATE.levels.append(row); STATE.score_recalc(); STATE.calls.append(('insert_level', row['name'], row['pos']))
                return ok([row], 201)
            if method == 'PATCH':
                tid = int(q['id'][0][3:]) if 'id' in q else None
                for l in STATE.levels:
                    if tid is None or l['id'] == tid: l.update(body)
                STATE.score_recalc(); return ok(None, 204)
            if method == 'DELETE':
                tid = int(q['id'][0][3:]); STATE.levels = [l for l in STATE.levels if l['id'] != tid]; STATE.score_recalc(); return ok(None, 204)
        if table.startswith('records_pub'):
            return ok(STATE.records)
        if table.startswith('admins'):
            return ok([{'user_id': ADMIN_ID, 'is_owner': True}])
        if table.startswith('profiles'):
            return ok([{'id': ADMIN_ID, 'username': 'admin_test', 'avatar_url': None, 'needs_setup': False}])
        return ok([])
    return route.abort()
