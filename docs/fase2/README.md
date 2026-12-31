# Fase 2 — Verificación previa a la fusión

Nada de esto se ha aplicado a producción. Las pruebas de base de datos se han ejecutado en una base de ensayo local (copia del snapshot posterior a la Fase 1) y todo se revierte al final.

## Archivos
- `visual/visual_test.py` y `visual/mock_supabase.py`: pruebas visuales con Chrome real y un mock de Supabase (reglas de `set_level_order` y de `score_pos`). Rutas al snapshot en `/home/claude/zcl-backup/`.
- `visual/test_fase2.js`: pruebas de lógica del cliente (`board()` antes/después, altas, movimientos, invariantes).
- `tests-local.sql`: invariantes, huecos en `pos` y atomicidad, con fallos inyectados.
- `atomic-level-ops.sql`: **propuesta** de `create_level_at` y `move_level_at` (una transacción por operación). No aplicada.
- `announce-notes.md`: comportamiento de `announce_move` / `announce_level` y adaptación propuesta.
- `shots/`: capturas de la pestaña Lista, los filtros y la ventana Mover.

## Resultados

### 1. Pruebas visuales (Chrome real): 26/26 superadas
- Pestañas: ya no existe "Lista +" separada.
- Lista: 113 niveles con posiciones visibles #1…#113 en orden.
- Formularios presentes: alta de Lista, alta de Lista +, jugador de cada lista, sincronización con AREDL.
- Filtros: Extreme 81/81, Insane 26/26, Easy 5/5. Los chips cambian `aria-pressed`. Filtro + búsqueda sin resultados correcto.
- Ventana Mover (Lista +): mínimo #108, máximo #113, valor inicial #110, vista previa correcta, "Al #108" y envío a `set_level_order` (pos 108).
- Ventana Mover (principal): rango 1…107; un valor de 500 se limita a 107.
- Alta de Lista + en #110 → pos 110. Alta principal sin posición → pos 108 (final de la principal).
- Sin errores de JavaScript en la consola.

### 2. Atomicidad
- **Flujo actual (no atómico), demostrado:** alta (transacción 1) y reordenado (transacción 2). Si el reordenado falla, el nivel queda creado al final (#114) con el resto de la lista sin reordenar.
- **Propuesta `create_level_at` / `move_level_at`:** una sola función por operación. Bloquea la tabla, inserta, reordena y devuelve error si algo falla.
- **Pruebas de atomicidad (local):** fallo tras el insert → no queda nivel ni reordenado parcial; fallo a mitad del reordenado de un movimiento → todo revertido (checksum de `id/pos/plus` idéntico).
- **Pendiente:** la PR todavía usa el flujo de dos llamadas. Adoptar la propuesta requiere crear las funciones en Supabase y cambiar el cliente en el mismo despliegue. Ambas cosas requieren tu aprobación.

### 3. Huecos en `pos`
- `DELETE levels` no compacta `pos`: tras borrar el nivel #50 quedan huecos. Verificado.
- Altas con huecos: #10 queda en el puesto 10; Lista + sin posición al final; Lista + en 1 va al inicio de la Lista + (no dentro de la principal); posición fuera de rango se limita.
- Alta tras borrar: no duplica `pos` (se usa `max(pos)+1`).
- Movimientos con huecos: correctos, y no se puede subir un nivel de la Lista + a la principal.
- La web muestra posiciones compactas (rango), así que el usuario no ve los huecos. Compactar `pos` en la base requiere un cambio de estructura en Supabase: **pendiente de tu decisión**.

### 4. Coherencia de `pos`, puesto mostrado y `score_pos`
Tras cada alta, movimiento y borrado (con huecos incluidos) se comprueba:
- `pos` sin duplicados;
- principales siempre antes que la Lista +;
- `score_pos` = rango de Extreme/Insane por `(pos, id)`, y `NULL` en el resto;
- puesto mostrado (rango) = puesto que usan los avisos, para la principal.

Todas las comprobaciones se superan. Los puntos de la principal se calculan desde `score_pos`, y en producción la principal solo contiene Extreme e Insane, así que los puntos no cambian.

### 5. announce_move / announce_level
- **Problema confirmado:** los avisos de la Lista + usan el puesto dentro de su lista (#1…#6), mientras que la web muestra #108…#113.
- **Propuesta:** usar el conteo unificado en ambas funciones y enviar `p_from` unificado desde el cliente, en el mismo despliegue. Detalle en `announce-notes.md`.
- **No aplicada:** cambia funciones de producción.

## Lo que no se ha podido probar
- Mensajes reales a Discord (no hay webhook ni bot en el entorno).
- Las funciones reales de producción (no se ejecutó ninguna escritura).
- Inicio de sesión real con Discord y permisos de RLS reales (se usa un mock).
- Concurrencia real (dos administradores a la vez) y la propuesta atómica en producción.
- Compatibilidad con móviles y navegadores distintos de Chrome.
- Despliegue en GitHub Pages (la PR no se ha fusionado).
