-- Documentos privados (resguardos, entradas): solo con la clave familiar.
create table if not exists public.documentos (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (char_length(btrim(titulo)) between 1 and 80),
  tipo text not null check (tipo in ('application/pdf','image/jpeg','image/png','image/webp','image/heic')),
  datos text not null check (char_length(datos) <= 11000000),
  tamano int not null,
  creado timestamptz not null default now()
);
alter table public.documentos enable row level security;
revoke all on public.documentos from anon, authenticated;

create or replace function public.listar_documentos(p_clave text) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  return (select coalesce(json_agg(json_build_object('id', id, 'titulo', titulo, 'tipo', tipo, 'tamano', tamano, 'creado', creado) order by creado desc), '[]'::json) from documentos);
end $$;

create or replace function public.ver_documento(p_clave text, p_id uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  return (select json_build_object('titulo', titulo, 'tipo', tipo, 'datos', datos) from documentos where id = p_id);
end $$;

create or replace function public.subir_documento(p_clave text, p_titulo text, p_tipo text, p_datos text, p_tamano int) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  perform _exigir_clave(p_clave);
  insert into documentos (titulo, tipo, datos, tamano) values (btrim(p_titulo), p_tipo, p_datos, p_tamano)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.borrar_documento(p_clave text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  delete from documentos where id = p_id;
end $$;

grant execute on function
  public.listar_documentos(text), public.ver_documento(text, uuid),
  public.subir_documento(text, text, text, text, int), public.borrar_documento(text, uuid)
to anon;
