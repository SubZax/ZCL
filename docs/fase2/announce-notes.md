# announce_move y announce_level: comportamiento actual y adaptación futura

Definiciones leídas (solo lectura) de la base de producción.

## Cómo calculan el puesto
Ambas funciones calculan el puesto así:

    n = count(*) from levels x where x.plus = l.plus and (x.pos, x.id) <= (l.pos, l.id)

Es decir, **el puesto dentro de su propia lista** (principal o Lista +). Para la Lista +, el primer nivel da `n = 1`.

`announce_move(p_id, p_from)` compara `n` con `p_from` (el puesto de origen que envía el cliente).

## Qué ve la comunidad hoy (verificado en la base de ensayo)

| Nivel | pos | n que usa Discord | Puesto que muestra la web |
|---|---|---|---|
| Sakupen Egg (Lista +) | 108 | 1 | 108 |
| Death Moon (Lista +) | 109 | 2 | 109 |
| The Lightning Road (Lista +) | 113 | 6 | 113 |
| Windy Landscape (principal) | 107 | 107 | 107 |

Los avisos de la Lista principal coinciden con la web. **Los avisos de la Lista + no coinciden desde esta PR**: la web muestra 108–113, mientras que Discord seguiría diciendo #1–#6. Antes de esta PR coincidían (ambos usaban puesto dentro de la Lista +).

## Qué envía el cliente
`PUT levels/move` envía `p_from` = puesto de origen **dentro de su lista** (`i - lo + 1`), por lo que el aviso de movimiento sigue siendo coherente consigo mismo (ambos en numeración de lista). El aviso de alta (`announce_level`) no recibe puesto: lo calcula la función.

## Adaptación (implementada en fase2-apply.sql; NO aplicada a producción)
Para que Discord use la misma numeración que la web:

1. En `announce_level` y `announce_move`, sustituir la expresión de `n` por el conteo unificado:

       n = count(*) from levels x where (x.pos, x.id) <= (l.pos, l.id)

   Comprobado en la base de ensayo: esta expresión coincide con el puesto mostrado en la web para todos los niveles (columna `puesto_mostrado_web`).

2. No hay más cambios de lógica: las comparaciones del top 150 ya usan solo la lista principal (`not x.plus`).
3. El cliente debe enviar `p_from` **unificado** (`i + 1`) en el mismo despliegue.
4. Los textos "sube/baja del #X al #Y" pasarán a mostrar puestos unificados (p. ej. "#110 → #108" en la Lista +).

Riesgo: cambiar solo una de las dos partes (cliente o función) produce avisos incoherentes. Ambos cambios deben desplegarse juntos.

## Lo que no se ha podido probar
- No se han enviado mensajes reales a Discord (no hay webhook ni bot en el entorno de prueba). La descripción se ha verificado leyendo la definición y con consultas equivalentes.
- No se ha probado la función real en producción (no se ejecutó ninguna llamada de escritura).
