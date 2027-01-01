# Prueba de interfaz del panel GDDL (Playwright). La Edge Function gddl-sync se simula: no hay red ni despliegue.
import sys, json
sys.path.insert(0, '/home/claude/zcl/docs/lista-unica')
import ui_mock as M
from playwright.sync_api import sync_playwright

SESSION = json.dumps({'access_token': M.fake_jwt(), 'refresh_token': 'x', 'expires_at': 4102444800})
results = []
def check(name, cond, extra=''):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name + (' ' + extra if extra else ''))

CALLS = []
MODE = {'preview': 'ok'}
SUMMARY = {'checked': 2, 'updated': 1, 'moves': 1, 'points_changed': 1, 'pending': ['band_mismatch: sin rangos verificados; no se calcula'],
  'levels': [{'id': 1, 'gd_id': '8660411', 'name': 'Death Moon', 'difficulty': 'Easy Demon',
    'rating': {'old': None, 'new': 3.8175}, 'tier': {'old': None, 'new': 4}, 'gddl_name': {'old': None, 'new': 'Death Moon'},
    'showcase': {'old': None, 'new': '_i1X9uFYxVE', 'valid': True},
    'tags': [{'name': 'Timings', 'react_count': 683, 'rep_rank': 1}, {'name': 'Slow-Paced', 'react_count': 624, 'rep_rank': 2}],
    'representatives': ['Timings', 'Slow-Paced'], 'position': {'from': 10, 'to': 9}, 'score_pos': {'old': None, 'new': None},
    'points': {'old': 0, 'new': 0, 'delta': 0}}],
  'impact': {'affected_players': 1, 'points_diff_total': 12.5, 'moons_diff_total': -64, 'players': [{'name': 'Ana', 'points': {'current': 40, 'estimated': 52.5, 'diff': 12.5}, 'moons': {'current': 65, 'estimated': 1, 'diff': -64}}]},
  'decisions': ['Las lunas de Easy/Medium/Hard dependen de su posición: requiere decisión de Subzax.'],
  'other_score_effects': [], 'flagged': [{'id': 2, 'gd_id': '5155022', 'reason': 'not_found', 'name': 'Acropolis'}]}

def gddl_route(route, request):
    if '/functions/v1/gddl-sync' not in request.url:
        return route.fallback()
    body = request.post_data_json
    CALLS.append(body)
    if body.get('action') == 'preview':
        if MODE['preview'] == 'error':
            return route.fulfill(status=502, content_type='application/json', body=json.dumps({'error': 'fetch_error'}))
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'run_id': 9, 'summary': SUMMARY}))
    if body.get('action') == 'apply':
        if body.get('confirm') is not True:
            return route.fulfill(status=400, content_type='application/json', body=json.dumps({'error': 'confirmation_required'}))
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({'applied_levels': 1, 'reordered': 1}))
    return route.fulfill(status=400, content_type='application/json', body='{}')

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
    ctx.add_init_script("localStorage.setItem('sb', %s);" % json.dumps(SESSION))
    ctx.route('**/*', lambda route, req: M.handle(route, req) if 'supabase.co' in req.url else (route.continue_() if req.url.startswith('http://127.0.0.1') else route.abort()))
    ctx.route('**/*', gddl_route)
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: None if 'Access is denied for this document' in str(e) else errors.append(str(e)))

    page.goto('http://127.0.0.1:8765/index.html#/admin'); page.wait_for_timeout(1200)
    page.click('[data-at="gddl"]'); page.wait_for_timeout(300)
    check('pestaña GDDL visible y abre el panel', page.is_visible('#p-gddl') and page.locator('[data-gddl="preview"]').count() == 1)
    check('no sincroniza al abrir el panel', len(CALLS) == 0)

    page.click('[data-gddl="preview"]'); page.wait_for_selector('#gddl-apply', timeout=10000)
    check('vista previa: llamada preview', CALLS and CALLS[-1]['action'] == 'preview')
    txt = page.inner_text('#gddl-out')
    check('vista previa muestra nivel, rating, tier y posición', 'Death Moon' in txt and '3.8175' in txt and '#10 → #9' in txt and 'Timings' in txt)
    check('vista previa muestra omitidos con motivo', 'Acropolis' in txt and 'No está en GDDL' in txt)
    check('vista previa muestra pendiente band_mismatch', 'band_mismatch' in txt)
    check('impacto: jugador, puntos actuales/estimados, lunas y decisión', 'Ana' in txt and '52.5' in txt and '-64' in txt and 'Jugadores afectados: 1' in txt and 'Decisión pendiente' in txt)
    check('aplicar deshabilitado sin confirmación', page.is_disabled('#gddl-apply'))
    page.click('#gddl-apply', force=True); page.wait_for_timeout(300)
    check('sin confirmación no se llama a apply', not any(c.get('action') == 'apply' for c in CALLS))

    page.check('#gddl-ok'); page.wait_for_timeout(100)
    check('confirmar habilita aplicar', page.is_enabled('#gddl-apply'))
    page.click('#gddl-apply'); page.wait_for_timeout(800)
    apply_calls = [c for c in CALLS if c.get('action') == 'apply']
    check('apply con run_id y confirm true', apply_calls and apply_calls[-1] == {'action': 'apply', 'run_id': 9, 'confirm': True}, json.dumps(apply_calls[-1:]))

    # Error de GDDL: se muestra y no se aplica nada
    MODE['preview'] = 'error'; CALLS.clear()
    page.goto('http://127.0.0.1:8765/index.html#/admin'); page.wait_for_timeout(1000)
    page.click('[data-at="gddl"]'); page.click('[data-gddl="preview"]'); page.wait_for_timeout(800)
    err = page.inner_text('#gddl-out')
    check('error de GDDL: mensaje claro y sin aplicar', 'No se ha previsualizado nada' in err and page.locator('#gddl-apply').count() == 0 and not any(c.get('action') == 'apply' for c in CALLS))

    check('sin errores de página', not errors, str(errors[:2]))
    browser.close()

n = sum(ok for _, ok in results)
print(f'\nRESUMEN interfaz GDDL: {n}/{len(results)} OK')
sys.exit(0 if n == len(results) else 1)
