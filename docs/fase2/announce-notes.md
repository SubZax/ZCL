# Avisos de Discord: antes y después de la Fase 2

## Antes (producción hoy)
- **Numeración por lista**: `count(*) where x.plus = l.plus and (x.pos, x.id) <= (l.pos, l.id)`. La Lista + empezaba en #1, mientras la web la numera desde #108. El aviso de la Lista + no coincidía con la web.
- **Puntos**: se mostraban para cualquier nivel de la lista principal con puesto ≤ 150, calculados con la posición (`n`), no con `score_pos`. Un nivel fácil de la principal habría mostrado puntos.
- **Top 150**: el "entra/sale del top 150" usaba toda la lista principal, no solo Extreme e Insane.
- **Movimientos**: `pts_old` usaba el puesto de la lista anterior, no el de puntuación.

## Después (`announce-functions.sql`)
- **Numeración unificada**: `count(*) where (x.pos, x.id) <= (l.pos, l.id)`, igual que la web. Lista + en #108 en adelante.
- **Vecinos**: el nivel que baja o sube se busca en la numeración unificada (sin `x.plus = l.plus`).
- **Puntos solo para Extreme e Insane**:
  - Alta: `_level_points(score_pos)`.
  - Movimiento: `pts_old` = `_level_points(puesto de puntuación de antes)`, `pts_new` = `_level_points(score_pos)`.
  - Puesto de puntuación de antes: los Extreme/Insane que estaban por delante en la posición anterior. Como el orden de los demás niveles no cambia al mover uno, se obtiene con los primeros `p_from - 1` niveles de la numeración unificada, sin contar el nivel movido.
- **Top 150**: entra/sale calculado con el puesto de puntuación (Extreme/Insane), con los nombres que ocupan el puesto 150 o 151 tras el movimiento.
- **Niveles de lunas** (Easy, Medium, Hard): sin campo de puntos en el aviso de movimiento ni en el de alta. En el alta de la Lista + se mantiene el campo de lunas.
- El resto del formato (títulos, colores, miniaturas, campos "Antes/Ahora" y "Posición/ID") no cambia.

## Verificación
- `staging/tests-staging-announce.sql` (10 comprobaciones) con las funciones reales de producción, como rol `authenticated`:
  - Un fácil en la principal no muestra puntos ni altera las puntuaciones de Extreme/Insane.
  - Un Extreme en la posición unificada #2 (puesto de puntuación 1) muestra 150 pts, no el puesto #2.
  - Movimiento: "150 → 116.48" con el puesto de puntuación de antes.
  - Cruces del top 150 en ambos sentidos, con los nombres correctos.
- Control negativo: con la lógica antigua la prueba falla en la primera comprobación de puntos.
