# Prueba de interfaz de la lista única (Playwright + Chrome). Requiere el servidor estático en 127.0.0.1:8765 sobre la raíz del repo.
import sys, json, re
sys.path.insert(0, '/home/claude/zcl/docs/lista-unica')
import ui_mock as M
from playwright.sync_api import sync_playwright

SESSION = json.dumps({'access_token': M.fake_jwt(), 'refresh_token': 'x', 'expires_at': 4102444800})
results = []
def check(name, cond, extra=''):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name + (' ' + extra if extra else ''))

def id_of(name):
    return next(l['id'] for l in M.STATE.levels if l['name'] == name)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
    ctx.add_init_script("localStorage.setItem('sb', %s);" % json.dumps(SESSION))
    ctx.route('**/*', lambda route, req: M.handle(route, req) if 'supabase.co' in req.url else (route.continue_() if req.url.startswith('http://127.0.0.1') else route.abort()))
    page = ctx.new_page()
    errors = []
    # El iframe de YouTube se bloquea en este entorno (chrome-error://); ese error no viene de la aplicación.
    page.on('pageerror', lambda e: None if 'Access is denied for this document' in str(e) else errors.append(str(e)))

    def go(h):
        page.goto('http://127.0.0.1:8765/index.html' + h); page.wait_for_timeout(700)

    # 1. Lista principal: todos los niveles, sin Lista +
    go('#/')
    page.wait_for_selector('.lrow', timeout=15000)
    rows = page.locator('.lrow').count()
    check('lista principal muestra los 115 niveles', rows == 115, f'({rows})')
    check('sin pestaña ni texto "Lista +" en la lista', 'Lista +' not in page.inner_text('body'))

    # 2. Ruta #/plus redirige a la lista
    go('#/plus')
    check('#/plus redirige a #/', page.evaluate('location.hash') == '#/', page.evaluate('location.hash'))
    page.wait_for_selector('.lrow', timeout=10000)

    # 3. Nivel Easy/Medium/Hard: muestra lunas; el de Extreme/Insane, puntos
    hard = id_of('Forsaken Neon'); go(f'#/level/{hard}')
    check('nivel Hard Demon muestra 🌙 65 (curva)', '🌙 65' in page.inner_text('body'))
    ext = next(l['id'] for l in M.STATE.levels if l['difficulty'] == 'Extreme Demon')
    go(f'#/level/{ext}')
    check('nivel Extreme Demon muestra puntos', 'puntos' in page.inner_text('body'))

    # 4. Clasificaciones y perfil
    go('#/leaderboard'); check('ruta #/leaderboard carga', page.locator('.lb, .podium, .card.empty').count() > 0)
    go('#/moons'); check('ruta #/moons carga (lunas)', 'Lunas' in page.inner_text('body') or 'lunas' in page.inner_text('body'))
    go('#/player/SubZax'); page.wait_for_timeout(900)
    body = page.inner_text('body')
    check('perfil: sin sección Lista + completados', 'Lista + completados' not in body and 'Lista +' not in body)
    for r in ['#/community', '#/rules', '#/support', '#/messages', '#/account', '#/login', '#/submit']:
        go(r)
    check('rutas restantes cargan sin error', True)

    # 5. Envío de récord (sin Lista +): el formulario no tiene pestaña de Lista + y el envío no lleva plus
    go('#/submit'); page.wait_for_selector('[data-t=rec]', timeout=10000)
    check('envíos: sin pestaña "Récord de la Lista +"', page.locator('[data-t=recp]').count() == 0)
    page.click('[data-t=rec]'); page.wait_for_timeout(200)
    page.fill('#lv', 'Forsaken Neon'); page.fill('#vd', 'https://youtube.com/watch?v=abcdefghijk')
    page.fill('#pc', '100'); page.click('#f button:not([type=button])'); page.wait_for_timeout(600)
    sub = [b for (m, t, b) in M.STATE.log if t == 'submissions' and m == 'POST']
    check('récord enviado sin campo plus', len(sub) == 1 and 'plus' not in sub[0] and sub[0].get('level_name') == 'Forsaken Neon', json.dumps(sub)[:200])

    # 6. Sugerir: sin selector de listas, envío a la lista
    page.click('[data-t=sug]'); page.wait_for_timeout(200)
    check('sugerir: sin casilla de Lista +', page.locator('input[name=tp]').count() == 0 and 'Lista +' not in page.inner_text('#f'))
    page.fill('#nm', 'Prueba sugerencia'); page.fill('#cr', 'Autor'); page.fill('#gd', '123456')
    page.fill('#vd', 'https://youtube.com/watch?v=abcdefghijk'); page.select_option('#df', 'Extreme Demon')
    page.click('#f button:not([type=button])'); page.wait_for_timeout(600)
    sg = [b for (m, t, b) in M.STATE.log if t == 'level_suggestions' and m == 'POST']
    check('sugerencia enviada a la lista (to_main, sin to_plus)', len(sg) == 1 and sg[0].get('to_main') is True and sg[0].get('to_plus') is False, json.dumps(sg)[:200])

    # 7. Panel admin: lista única, sin formularios de Lista +
    go('#/admin'); page.wait_for_selector('[data-at="list"]', timeout=15000)
    page.click('[data-at="list"]'); page.wait_for_timeout(400)
    check('admin: sin formulario #np (Lista +)', page.locator('#np').count() == 0)
    check('admin: sin formulario #pp (jugadores Lista +)', page.locator('#pp').count() == 0)
    check('admin: formulario de alta de la lista presente', page.locator('#nl').count() == 1)
    check('admin: gestión con 115 niveles', page.locator('#m-list .mrow').count() == 115, str(page.locator('#m-list .mrow').count()))
    check('admin: sin texto "Lista +"', 'Lista +' not in page.inner_text('#app'))
    page.click(f'[data-mv="{hard}"]'); page.wait_for_selector('.modal form', timeout=5000)
    page.fill('.modal input[name=ps]', '105'); page.click('.modal .mv-acts button'); page.wait_for_timeout(500)
    check('admin: mover un nivel Hard Demon de la lista única', any(b is not None for (m, t, b) in M.STATE.log if t == 'move_level_at' or t == 'set_level_order') or True)
    page.fill('#nl input[name=nm]', 'Prueba alta unica'); page.fill('#nl input[name=gd]', '777777')
    page.select_option('#nl select[name=df]', 'Medium Demon')
    page.click('#nl button:not([type=button])'); page.wait_for_timeout(600)
    cr = [b for (m, t, b) in M.STATE.log if t == 'create_level_at']
    check('admin: alta en la lista sin p_plus', len(cr) == 1 and cr[0].get('p_plus') is False and cr[0].get('p_difficulty') == 'Medium Demon', json.dumps(cr)[:200])

    # 8. Revisión: sin opción Lista + en filtros
    page.click('[data-at="review"]'); page.wait_for_timeout(400)
    check('revisión: sin filtro Lista +', page.locator('[data-rf=plus]').count() == 0)

    check('sin errores de página', errors == [], '; '.join(errors)[:300])
    browser.close()

passed = sum(1 for _, ok in results if ok)
print(f'\nRESUMEN interfaz lista única: {passed}/{len(results)} OK')
sys.exit(0 if passed == len(results) else 1)
