# Fase GDDL: plan (borrador)

Estado: **sin implementar contra la API.** Solo está listo el algoritmo de autoposicionamiento (`autoposicion.js`, 6/6 pruebas).

## API
- Objetivo: **API v4** de GDDL (gdladder.com). Hipótesis de rutas, sin verificar: `GET /api/levels/{id}`, `GET /api/levels?page&limit&minRating&maxRating`, `GET /tags`.
- Sin esquema oficial confirmado. No se definen campos (rating, tier, tags, vídeo, descripción) hasta tener una respuesta real de ejemplo.
- Límite publicado: 100 peticiones por minuto. La clave, si la hay, va en secretos de Edge Functions.

## Decisiones pendientes
1. **Conflicto con la puntuación:** Insane Demon está en el cálculo de puntos (`score_pos`, junto a Extreme). Si el autoposicionamiento mueve un Insane, cambian sus puntos y los de otros jugadores. La especificación pide no interferir con la puntuación. Hay que decidir si Insane entra o se excluye.
2. Esquema real de la respuesta de la v4 (campos y tipos).
3. Existencia y forma de la clave de API.

## Próximos pasos (tras resolver lo anterior)
- Migración: columnas `gddl_rating`, `gddl_tier`, `gddl_name`, `gddl_video`, `gddl_tags` (jsonb, todos), `gddl_description`, `gddl_status` (ok / no encontrado / incompleto / revisar), `gddl_synced_at`.
- Edge Function `gddl-sync` (solo admins, clave en secretos) y RPC para aplicar el autoposicionamiento con `set_level_order`.
- Panel: botón «Actualizar datos de GDDL», vista previa de cambios de puesto y de ratings, aplicar tras revisión. Sin avisos en Discord.
- Pruebas: autoposicionamiento (hecho), parser de la respuesta (pendiente de esquema), staging y regresión de puntos y lunas antes de producción.
