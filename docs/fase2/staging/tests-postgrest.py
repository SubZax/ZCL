#!/usr/bin/env python3
"""Pruebas HTTP contra PostgREST 12.2.3 real, sobre el STAGING LOCAL (zcl_stg). Nunca producción.
Verifica: mapeo de parámetros p_* (las mismas claves que envía app.js), permisos por rol
(anon / authenticated no admin / authenticated admin) y que los avisos llegan a la captura.
Requiere: PostgREST escuchando en 127.0.0.1:3001 con stg.conf, y psql con PGHOST/PGPORT/PGUSER.
"""
import base64, hashlib, hmac, http.client, json, os, subprocess, sys, time

SECRET = "stg-only-jwt-secret-0123456789-abcdefghijklmnop"
ADMIN = "11111111-2222-3333-4444-555555555555"
NOADMIN = "99999999-0000-0000-0000-000000000000"
DB = "zcl_stg"
results = []


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def token(sub):
    h = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    p = b64(json.dumps({"role": "authenticated", "sub": sub, "exp": int(time.time()) + 3600}).encode())
    sig = b64(hmac.new(SECRET.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest())
    return f"{h}.{p}.{sig}"


TOK = {"anon": None, "noadmin": token(NOADMIN), "admin": token(ADMIN)}


def req(method, path, who, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", 3001, timeout=20)
    headers = {"Content-Type": "application/json"}
    if TOK[who]:
        headers["Authorization"] = "Bearer " + TOK[who]
    conn.request(method, path, body=json.dumps(body) if body is not None else None, headers=headers)
    r = conn.getresponse()
    text = r.read().decode("utf-8", "replace")
    conn.close()
    return r.status, text


def psql(sql):
    out = subprocess.run(["psql", "-d", DB, "-Atq", "-c", sql], capture_output=True, text=True, check=True)
    return out.stdout.strip()


def check(name, ok, detail):
    results.append((name, "PASS" if ok else "FAIL", detail))


def denied(status, text):
    return status in (401, 403) and ("permission denied" in text or "not allowed" in text or "42501" in text or "PGRST301" in text or "JWT" in text) or status in (401, 403)


# ---- 1. Permisos: anon no puede ejecutar ninguna de las funciones de escritura
before = psql("select count(*) from levels")
s, t = req("POST", "/rpc/create_level_at", "anon", {"p_name": "ANON", "p_creator": "", "p_gd_id": "", "p_video": "", "p_plus": False, "p_difficulty": None, "p_aredl_pos": None, "p_position": None})
check("P1 anon create_level_at denegado", s in (401, 403), f"HTTP {s} {t[:120]}")
s, t = req("POST", "/rpc/move_level_at", "anon", {"p_id": 1, "p_position": 1})
check("P2 anon move_level_at denegado", s in (401, 403), f"HTTP {s} {t[:120]}")
s, t = req("POST", "/rpc/announce_level", "anon", {"p_id": 1})
check("P3 anon announce_level denegado", s in (401, 403), f"HTTP {s} {t[:120]}")
s, t = req("POST", "/rpc/announce_move", "anon", {"p_id": 1, "p_from": 2})
check("P4 anon announce_move denegado", s in (401, 403), f"HTTP {s} {t[:120]}")
ids = psql("select json_agg(id order by pos, id) from levels")
s, t = req("POST", "/rpc/set_level_order", "anon", {"ids": json.loads(ids)})
check("P5 anon set_level_order denegado (revocado PUBLIC/anon)", s in (401, 403), f"HTTP {s} {t[:120]}")
check("P6 anon no creó niveles", psql("select count(*) from levels") == before, f"levels={psql('select count(*) from levels')}")
s, t = req("GET", "/fase2_function_backup", "anon")
check("P7 anon sin acceso a fase2_function_backup", s in (401, 403, 404) or t.strip() in ("[]", ""), f"HTTP {s} {t[:120]}")

# ---- 2. Usuario autenticado no admin: rechazado por is_admin() dentro de la función
s, t = req("POST", "/rpc/create_level_at", "noadmin", {"p_name": "NOADMIN", "p_creator": "", "p_gd_id": "", "p_video": "", "p_plus": False, "p_difficulty": None, "p_aredl_pos": None, "p_position": None})
check("P8 no admin create_level_at rechazado", s == 400 and "Solo administradores" in t, f"HTTP {s} {t[:140]}")
check("P9 no admin no creó niveles", psql("select count(*) from levels") == before, "")

# ---- 3. Admin: mapeo exacto de las claves que envía app.js (POST /levels -> rpc/create_level_at)
body_client = {"p_name": "PG-EXT-A", "p_creator": "pg", "p_gd_id": "123", "p_video": "https://youtu.be/dQw4w9WgXcQ", "p_plus": False, "p_difficulty": "Extreme Demon", "p_aredl_pos": 77, "p_position": 1}
s, t = req("POST", "/rpc/create_level_at", "admin", body_client)
check("P10 admin create_level_at con claves del cliente", s == 200, f"HTTP {s} {t[:140]}")
id_a = int(t) if s == 200 and t.strip().isdigit() else None
check("P11 alta en #1 (pos=1) y aredl_pos guardado", id_a is not None and psql(f"select pos || ',' || aredl_pos from levels where id={id_a}") == "1,77", psql(f"select pos || ',' || coalesce(aredl_pos::text,'null') from levels where id={id_a}") if id_a else "sin id")

body_null = {"p_name": "PG-FAC-B", "p_creator": "", "p_gd_id": "", "p_video": "", "p_plus": False, "p_difficulty": None, "p_aredl_pos": None, "p_position": None}
s, t = req("POST", "/rpc/create_level_at", "admin", body_null)
check("P12 admin alta sin posición ni dificultad (nulls del cliente)", s == 200, f"HTTP {s} {t[:120]}")
id_b = int(t) if s == 200 and t.strip().isdigit() else None

body_plus = {"p_name": "PG-PLUS-C", "p_creator": "", "p_gd_id": "", "p_video": "", "p_plus": True, "p_difficulty": "Hard Demon", "p_aredl_pos": None, "p_position": 2}
s, t = req("POST", "/rpc/create_level_at", "admin", body_plus)
check("P13 Lista + con posición unificada 2 (cliente manda número)", s == 200, f"HTTP {s} {t[:120]}")
id_c = int(t) if s == 200 and t.strip().isdigit() else None

s, t = req("POST", "/rpc/create_level_at", "admin", dict(body_plus, p_name="PG-PLUS-STR", p_position="3"))
check("P14 posición enviada como texto (documentado)", s == 200, f"HTTP {s} {t[:120]} (PostgREST coacciona)")

s, t = req("POST", "/rpc/create_level_at", "admin", {"name": "X", "creator": "", "gd_id": "", "video": "", "plus": False, "difficulty": None, "aredl_pos": None, "position": None})
check("P15 claves sin prefijo p_ -> rechazadas (mapeo estricto)", s == 404 and "PGRST202" in t, f"HTTP {s} {t[:140]}")

# ---- 4. Movimiento y avisos con el cliente
s, t = req("POST", "/rpc/move_level_at", "admin", {"p_id": id_c, "p_position": 1})
check("P16 admin move_level_at", s == 200 and '"changed"' in t, f"HTTP {s} {t[:160]}")
mv = json.loads(t) if s == 200 else {}
s, t = req("POST", "/rpc/move_level_at", "admin", {"p_id": id_c, "p_position": 99999})
check("P17 mover fuera de rango se limita (sin error)", s == 200, f"HTTP {s} {t[:120]}")
before_sent = int(psql("select count(*) from test_sent"))
s, t = req("POST", "/rpc/announce_level", "admin", {"p_id": id_a})
check("P18 admin announce_level llega a Discord (captura)", s in (200, 204) and int(psql("select count(*) from test_sent")) == before_sent + 1, f"HTTP {s} {t[:80]}")
s, t = req("POST", "/rpc/announce_move", "admin", {"p_id": id_c, "p_from": mv.get("from", 1)})
check("P19 admin announce_move llega a Discord (captura)", s in (200, 204), f"HTTP {s} {t[:80]}")
s, t = req("POST", "/rpc/announce_level", "noadmin", {"p_id": id_a})
check("P20 no admin announce_level rechazado", s == 400 and "Solo administradores" in t, f"HTTP {s} {t[:120]}")

# ---- 5. set_level_order sigue disponible para admin (sin cambiar el orden actual)
s, t = req("POST", "/rpc/set_level_order", "admin", {"ids": json.loads(psql("select json_agg(id order by pos, id) from levels"))})
check("P21 admin set_level_order (grant authenticated conservado)", s in (200, 204), f"HTTP {s} {t[:120]}")

# ---- 6. Regresión: lectura pública de niveles sigue funcionando
s, t = req("GET", "/levels?select=id,name&limit=1", "anon")
check("P22 anon puede leer levels (regresión lectura)", s == 200, f"HTTP {s} {t[:80]}")

# ---- 7. RLS (políticas de producción replicadas en staging, ver 12-prod-rls.sql)
pos_b = psql(f"select pos from levels where id={id_b}")
s, t = req("PATCH", f"/levels?id=eq.{id_b}", "anon", {"pos": 999})
check("P23 anon UPDATE levels sin efecto (RLS)", psql(f"select pos from levels where id={id_b}") == pos_b, f"HTTP {s} {t[:100]}")
s, t = req("POST", "/levels", "anon", {"name": "RLS-ANON", "pos": 1, "plus": False})
check("P24 anon INSERT levels denegado (privilegio de tabla o RLS)", s in (401, 403) and ("row-level security" in t or "permission denied" in t), f"HTTP {s} {t[:120]}")
s, t = req("POST", "/levels", "noadmin", {"name": "RLS-NOADMIN", "pos": 1, "plus": False})
check("P25 no admin INSERT levels denegado (RLS)", s in (401, 403) and "row-level security" in t, f"HTTP {s} {t[:120]}")
s, t = req("PATCH", f"/levels?id=eq.{id_b}", "noadmin", {"pos": 998})
check("P26 no admin UPDATE levels sin efecto (RLS)", psql(f"select pos from levels where id={id_b}") == pos_b, f"HTTP {s} {t[:100]}")
s, t = req("PATCH", f"/levels?id=eq.{id_b}&plus=eq.false", "admin", {"video": "https://youtu.be/rlsTEST00000"})
check("P27 admin PATCH levels funciona (regresión AUTO_AR / edición)", s in (200, 204) and psql(f"select video from levels where id={id_b}") == "https://youtu.be/rlsTEST00000", f"HTTP {s} {t[:100]}")
s, t = req("GET", "/app_config?select=key", "anon")
check("P28 anon no ve app_config (sin privilegio; si lo hubiera, RLS sin políticas: 0 filas)", (s in (401, 403) and "permission denied" in t) or (s == 200 and t.strip() == "[]"), f"HTTP {s} {t[:100]}")
check("P29 no quedaron filas RLS-* de pruebas", psql("select count(*) from levels where name like 'RLS-%'") == "0", "")

# ---- Resumen
w = max(len(r[0]) for r in results)
for name, st, det in results:
    print(f"{st:4}  {name.ljust(w)}  {det}")
fails = [r for r in results if r[1] != "PASS"]
print(f"\nRESUMEN: {len(results) - len(fails)}/{len(results)} comprobaciones superadas")
sys.exit(1 if fails else 0)
