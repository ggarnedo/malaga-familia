-- Datos que solo se ven con la clave familiar (p. ej. la dirección de la casa).
-- El contenido se guarda a mano en la base de datos: este repositorio es público, no lo escribas aquí.
create table if not exists public.privado (id text primary key, valor jsonb not null);
alter table public.privado enable row level security;
revoke all on public.privado from anon, authenticated;

create or replace function public.info_privada(p_clave text) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  return (select coalesce(json_object_agg(id, valor), '{}'::json) from privado);
end $$;
grant execute on function public.info_privada(text) to anon;
