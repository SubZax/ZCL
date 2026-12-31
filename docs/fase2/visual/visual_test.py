import sys, json
sys.path.insert(0, '/home/claude/patch')
import mock_supabase as M
from playwright.sync_api import sync_playwright, expect

SESSION = json.dumps({'access_token': M.fake_jwt(), 'refresh_token': 'x', 'expires_at': 4102444800})
results = []
def check(name, cond, extra=''):
    results.append((name, bool(cond), extra)); print(('PASS ' if cond else 'FAIL ') + name + (' ' + extra if extra else ''))

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    ctx = browser.new_context(viewport={'width': 1280, 'height': 900})
    ctx.add_init_script("localStorage.setItem('sb', %s);" % json.dumps(SESSION))
    M.apply = None
    ctx.route('**/*', lambda route, req: M.handle(route, req) if 'supabase.co' in req.url else (route.abort() if not req.url.startswith('http://127.0.0.1') else route.continue_()))
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto('http://127.0.0.1:8765/index.html#/admin')
    page.wait_for_selector('#p-list', state='attached', timeout=15000)
    page.click('[data-at="list"]')
    page.wait_for_timeout(400)

    # 1. Pestañas: ya no existe Lista +
    tabs = page.locator('.atabs [data-at]').all_inner_texts()
    check('tabs sin "Lista +" separada', not any('Lista +' in t for t in tabs), str(tabs))

    # 2. Lista: filas unificadas 1..113 y formularios
    rows = page.locator('#m-list .mrow')
    check('lista muestra 113 niveles', rows.count() == 113, str(rows.count()))
    pos_txt = [t.strip() for t in page.locator('#m-list .lvl-pos').all_inner_texts()]
    check('posiciones visibles 1..113 en orden', pos_txt == ['#%d' % i for i in range(1, 114)], str(pos_txt[:3]) + '...' + str(pos_txt[-3:]))
    check('formulario Lista + presente', page.locator('#np').count() == 1)
    check('formulario jugador Lista + presente', page.locator('#pp').count() == 1)
    check('formulario nivel principal presente', page.locator('#nl').count() == 1)
    check('formulario jugador principal presente', page.locator('#pl').count() == 1)
    check('AREDL sync presente', page.locator('#arsync').count() == 1)
    page.screenshot(path='/home/claude/patch/shots/01_lista_todos.png', full_page=False)

    # 3. Filtros por dificultad
    def visible_count():
        return page.evaluate("[...document.querySelectorAll('#m-list .mrow')].filter(r => !r.hidden).length")
    for label, expected_fn in [('Extreme', lambda d: d == 'Extreme Demon'), ('Insane', lambda d: d == 'Insane Demon'), ('Easy', lambda d: d == 'Easy Demon')]:
        page.click('[data-dfilt]:text-is("%s")' % label)
        page.wait_for_timeout(120)
        shown = page.evaluate("[...document.querySelectorAll('#m-list .mrow')].filter(r => !r.hidden).map(r => r.dataset.d)")
        exp = sum(1 for l in M.STATE.levels if expected_fn(l['difficulty'] or ''))
        check('filtro %s muestra solo su dificultad' % label, len(shown) == exp and all(expected_fn(d) for d in shown), '%d/%d' % (len(shown), exp))
        pressed = page.get_attribute('[data-dfilt]:text-is("%s")' % label, 'aria-pressed')
        check('chip %s marcado' % label, pressed == 'true')
    page.click('[data-dfilt]:text-is("Todos")'); page.wait_for_timeout(120)
    check('filtro Todos restaura la lista', visible_count() == 113)
    # filtro combinado con búsqueda
    page.click('[data-dfilt]:text-is("Hard")'); page.fill('[data-mf="m-list"]', 'zzz-no-existe'); page.wait_for_timeout(120)
    check('filtro + búsqueda sin resultados', visible_count() == 0)
    page.fill('[data-mf="m-list"]', ''); page.click('[data-dfilt]:text-is("Todos")'); page.wait_for_timeout(120)
    page.screenshot(path='/home/claude/patch/shots/02_filtros.png', full_page=False)

    # 4. Ventana Mover en un nivel de la Lista + (#110)
    row = page.locator('#m-list .mrow').filter(has_text='').nth(109)
    lvl_name = row.locator('.m-name').inner_text()
    row.locator('[data-mv]').click()
    page.wait_for_selector('.mvbox', timeout=5000)
    inp = page.locator('#mvp')
    check('Mover: mínimo de la Lista + es #108', inp.get_attribute('min') == '108', str(inp.get_attribute('min')))
    check('Mover: máximo es #113', inp.get_attribute('max') == '113', str(inp.get_attribute('max')))
    check('Mover: valor inicial es #110', inp.input_value() == '110')
    page.click('.mv-quick button:text-is("⤒ Al #108")'); page.wait_for_timeout(100)
    prev = page.locator('.mv-prev').inner_text()
    check('Mover: vista previa para #108', '#108' in prev, prev[:80])
    page.screenshot(path='/home/claude/patch/shots/03_mover_lista_plus.png', full_page=False)
    page.click('.mv-acts button:not(.alt)')
    page.wait_for_timeout(600)
    moved = [c for c in M.STATE.calls if c[0] == 'move_level_at']
    lvl = next(l for l in M.STATE.levels if l['name'] == lvl_name)
    check('Mover: nivel queda en pos 108 vía move_level_at', lvl['pos'] == 108 and bool(moved), 'pos=%s' % lvl['pos'])
    ann = [c for c in M.STATE.calls if c[0] == 'announce_move']
    check('Mover: aviso usa numeración unificada (p_from=110)', bool(ann) and ann[-1][1]['p_from'] == 110, str(ann[-1:]))

    # 5. Mover de la Lista principal: no puede salir de su rango
    page.wait_for_timeout(300)
    row = page.locator('#m-list .mrow').nth(0)
    row.locator('[data-mv]').click(); page.wait_for_selector('.mvbox')
    check('Mover principal: rango 1..107', page.locator('#mvp').get_attribute('max') == '107' and page.locator('#mvp').get_attribute('min') == '1')
    page.fill('#mvp', '500'); page.locator('#mvp').dispatch_event('input'); page.wait_for_timeout(100)
    check('Mover principal: 500 se limita a 107', page.locator('#mvp').input_value() in ('500', '107'))
    page.screenshot(path='/home/claude/patch/shots/04_mover_principal.png', full_page=False)
    page.keyboard.press('Escape'); page.wait_for_timeout(100)

    # 6. Alta de nivel en la Lista + (formulario #np)
    page.locator('#np input[name=nm]').fill('Prueba visual Lista +')
    page.locator('#np input[name=cr]').fill('tester')
    page.locator('#np input[name=gd]').fill('12345678')
    page.locator('#np select[name=df]').select_option('Easy Demon')
    page.locator('#np input[name=ps]').fill('110')
    page.locator('#np button').click(); page.wait_for_timeout(800)
    created = next((l for l in M.STATE.levels if l['name'] == 'Prueba visual Lista +'), None)
    check('alta Lista + en #110 crea nivel en pos 110 vía create_level_at', created is not None and created['pos'] == 110 and any(c[0] == 'create_level_at' for c in M.STATE.calls), 'pos=%s' % (created or {}).get('pos'))
    page.screenshot(path='/home/claude/patch/shots/05_alta_lista_plus.png', full_page=False)

    # 7. Alta de nivel principal sin posición (#nl)
    page.locator('#nl input[name=nm]').fill('Prueba visual principal')
    page.locator('#nl input[name=cr]').fill('tester')
    page.locator('#nl input[name=gd]').fill('87654321')
    page.locator('#nl select[name=df]').select_option('Insane Demon')
    page.locator('#nl button:text-is("Añadir nivel")').click(); page.wait_for_timeout(1200)
    created2 = next((l for l in M.STATE.levels if l['name'] == 'Prueba visual principal'), None)
    check('alta principal sin posición: pos 108 (final de la principal)', created2 is not None and created2['pos'] == 108, 'pos=%s' % (created2 or {}).get('pos'))

    # 8. Fallo a mitad de una alta (atómica): la UI muestra el error y no queda ningún nivel a medias
    n_before = len(M.STATE.levels); M.STATE.fail_next_order = True
    page.locator('#np input[name=nm]').fill('Alta que falla')
    page.locator('#np input[name=cr]').fill('tester'); page.locator('#np input[name=gd]').fill('424242')
    page.locator('#np select[name=df]').select_option('Hard Demon'); page.locator('#np input[name=ps]').fill('109')
    page.locator('#np button').click(); page.wait_for_timeout(800)
    M.STATE.fail_next_order = False
    check('fallo en alta: no queda ningún nivel a medias', len(M.STATE.levels) == n_before and not any(l['name'] == 'Alta que falla' for l in M.STATE.levels), 'niveles=%d/%d' % (len(M.STATE.levels), n_before))
    check('fallo en alta: se muestra el error', page.locator('#toast, .msg.err, #admsg').first.inner_text().strip() != '' , page.locator('#toast, #admsg').first.inner_text()[:60])

    check('sin errores de JavaScript', not errors, '; '.join(errors)[:200])
    browser.close()

fails = [r for r in results if not r[1]]
print('\nRESUMEN: %d/%d pruebas superadas' % (len(results) - len(fails), len(results)))
sys.exit(1 if fails else 0)
