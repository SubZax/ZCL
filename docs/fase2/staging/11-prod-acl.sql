-- Iguala los permisos (ACL) de las funciones con producción (leídos en solo lectura).
-- Producción: announce_* sin PUBLIC; _discord_send solo postgres/service_role; set_level_order con PUBLIC, anon, authenticated, service_role.
revoke all on function public.announce_level(bigint) from public, anon;
revoke all on function public.announce_move(bigint, integer) from public, anon;
grant execute on function public.announce_level(bigint) to authenticated, service_role;
grant execute on function public.announce_move(bigint, integer) to authenticated, service_role;
revoke all on function public._discord_send(jsonb) from public, anon, authenticated;
grant execute on function public._discord_send(jsonb) to service_role;
grant execute on function public._level_points(bigint) to public, service_role;
grant execute on function public.is_admin() to public, anon, authenticated, service_role;
grant execute on function public.set_level_order(bigint[]) to public, anon, authenticated, service_role;
