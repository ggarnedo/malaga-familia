-- Fotos: cada uno solo puede borrar las suyas; el organizador (con su clave de organizador) puede borrar todas.
-- Pega este archivo entero en SQL Editor y pulsa Run. Antes, cambia la clave de organizador en la ÚLTIMA línea.

alter table public.ajustes add column if not exists admin_hash text;

-- Comprueba la clave de organizador (para activar el modo organizador en la app).
create or replace function public.comprobar_admin(p_clave text, p_admin text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  perform pg_sleep(0.3);
  return coalesce(p_admin, '') <> 'CAMBIA-ESTA-CLAVE'
    and exists (select 1 from ajustes where admin_hash is not null and admin_hash = extensions.crypt(coalesce(p_admin, ''), admin_hash));
end $$;

-- La versión antigua dejaba borrar cualquier foto a cualquiera con la clave familiar: se elimina.
drop function if exists public.borrar_foto(text, uuid);

create or replace function public.borrar_foto(p_clave text, p_id uuid, p_persona uuid, p_admin text default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v_dueno uuid; v_existe boolean;
begin
  perform _exigir_clave(p_clave);
  select true, persona into v_existe, v_dueno from fotos where id = p_id;
  if not coalesce(v_existe, false) then return; end if;
  if coalesce(p_admin, '') <> 'CAMBIA-ESTA-CLAVE' and exists (select 1 from ajustes where admin_hash is not null and admin_hash = extensions.crypt(coalesce(p_admin, ''), admin_hash)) then
    delete from fotos where id = p_id; return;
  end if;
  if p_persona is null or v_dueno is null or v_dueno <> p_persona then
    raise exception 'no_autorizado' using errcode = '42501';
  end if;
  delete from fotos where id = p_id;
end $$;

grant execute on function public.comprobar_admin(text, text), public.borrar_foto(text, uuid, uuid, text) to anon;

-- ══════════════════════════════════════════════════════════════════════════
-- CLAVE DE ORGANIZADOR: cambia  CAMBIA-ESTA-CLAVE  por una tuya, distinta de la familiar (deja las comillas)
-- ══════════════════════════════════════════════════════════════════════════
update public.ajustes set admin_hash = extensions.crypt('CAMBIA-ESTA-CLAVE', extensions.gen_salt('bf')) where id = 1;
