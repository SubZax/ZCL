# Decisión pendiente: lunas y autoposicionamiento de GDDL

Estado: **pendiente de Subzax**. No se ha modificado la lógica ni la base. Datos del staging local (copia de la instantánea de producción del 31-12-2026).

## 1. Exposición real (datos de staging)
- Niveles: Easy 5, Medium 1, Hard 1, Insane 27, Extreme 81. Lunas totales actuales: **194**.
- Jugadores con algún récord al 100 %: **56**.
- Jugadores con récord al 100 % en Easy, Medium o Hard: **15**. Es el máximo de jugadores que pueden perder o ganar lunas.

## 2. Qué depende de qué
- Las lunas de Easy, Medium y Hard dependen de su **puesto unificado** (curva 65 → 1 sobre esos niveles).
- Los puntos de los Insane y Extreme dependen de su **score_pos** (rango entre Extreme e Insane).
- Por tanto: reordenar Insane cambia puntos y **no** cambia lunas. Reordenar Easy, Medium o Hard cambia lunas.

## 3. Respuestas a las preguntas

**¿Cuántos jugadores cambiarían sus lunas, cuántos ganarían y cuántos perderían, y cuál sería la variación total?**
No puede responderse con datos reales todavía. Hacen falta los ratings de GDDL de los 34 niveles elegibles. Cuando estén, la vista previa de staging da estas cifras en `summary.impact`.
Ejemplo **ilustrativo** (ratings hipotéticos invertidos respecto al puesto actual; **no son datos de GDDL**): 14 jugadores cambian, 13 ganan y 1 pierde, variación total de +830 lunas.

**¿Qué niveles Easy, Medium y Hard provocarían los cambios?**
Depende de los ratings reales. En el ejemplo ilustrativo, 7 niveles cambian de puesto y de valor de luna: 133, 120, 117, 118, 94, 98 y 84.

**¿Qué ocurriría si solo se reordenaran los Insane?**
Las lunas **no cambian** para nadie. Es exacto por construcción: los puestos de Easy, Medium y Hard no se tocan. Solo cambian puntos de Insane y de los jugadores que los tengan completados. En el ejemplo ilustrativo: 26 Insane reordenados, 18 jugadores con cambio de puntos, variación total de +84,17 puntos.

**¿Es técnicamente posible mantener el autoposicionamiento de las cuatro dificultades sin modificar el cálculo actual de lunas?**
Sí, con un cambio de diseño, no con el cálculo actual. Hay que separar el **orden visible** del **rango que usa la curva de lunas**:
- Añadir una columna `moon_rank` fijada al estado actual y que `_level_moons` y `moonMap` (app.js) la usen en lugar de `pos`.
- Así el reordenamiento por GDDL cambia el orden visible, pero las lunas quedan como están.
- Costes: migración de `_level_moons`, cambio de `moonMap` y de las rutas que calculan lunas, regla para nuevos niveles Easy, Medium y Hard, y pruebas de regresión de lunas. No está implementado.

## 4. Alternativas para Subzax

| Opción | Puntos | Lunas | Orden visible | Cambio técnico | Riesgo |
|---|---|---|---|---|---|
| A. Cuatro dificultades, lunas por puesto (tal como está) | Cambian | **Cambian** (ilustrativo: 14 jugadores, +830) | Reordenado | Ninguno | Cambia lunas de jugadores sin decisión explícita |
| B. Cuatro dificultades, lunas congeladas (`moon_rank`) | Cambian | **No cambian** | Reordenado | Migración + `moonMap` + reglas de nuevos niveles | Medio: cambio de cálculo de lunas |
| C. Solo Insane | Cambian (ilustrativo: 18 jugadores) | **No cambian** | Solo Insane reordenados | Ninguno (solo filtro del pool) | Bajo |
| D. Solo Insane, Easy/Medium/Hard manuales | Cambian | No cambian | Easy/Medium/Hard sin GDDL | Ninguno | Bajo; pierde la ventaja de GDDL en esas dificultades |

La recomendación técnica es **B** si se quiere GDDL en las cuatro dificultades sin tocar lunas, o **C** si se prefiere el cambio mínimo. La **A** solo debe aprobarse si Subzax acepta expresamente el cambio de lunas.

## 5. Cómo obtener las cifras reales
1. Autorizar el despliegue de `gddl-sync` **en staging** y definir `GDDL_KEY` allí.
2. Ejecutar una vista previa en staging (botón del panel GDDL o `integration.sh`).
3. Leer `summary.impact` y `summary.decisions`. Con esos datos, el informe queda completo.

La herramienta `edge/gddl-sync/tools/moon_report.ts` reproduce el cálculo fuera de la función, en solo lectura, a partir de exportaciones de staging. Los datos de jugadores no se guardan en el repositorio.

## 6. Lo que no cambia en ninguna opción
Difficulties, AREDL, AUTO_AR, récords, moons de Extreme (0) e Insane (0), y Discord (sin anuncios automáticos).
