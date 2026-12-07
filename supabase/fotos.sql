-- Fotos del viaje: cada uno sube las suyas y todos las ven y descargan con la clave familiar.
-- Se guardan reducidas (lado mayor 1600 px) para que quepan muchas en el plan gratuito de Supabase.
-- Pega este archivo entero en SQL Editor y pulsa Run. Se puede ejecutar varias veces sin problema.

create table if not exists public.fotos (
  id uuid primary key default gen_random_uuid(),
  persona uuid references public.personas(id) on delete set null,
  dia text not null default '' check (char_length(dia) <= 20),
  pie text not null default '' check (char_length(pie) <= 140),
  miniatura text not null check (char_length(miniatura) <= 200000),
  datos text not null check (char_length(datos) <= 3500000),
  ancho int not null,
  alto int not null,
  tamano int not null,
  tomada timestamptz,
  creado timestamptz not null default now()
);
create index if not exists fotos_creado_idx on public.fotos (creado desc);
alter table public.fotos enable row level security;
revoke all on public.fotos from anon, authenticated;

-- Lista de fotos con su miniatura, de 60 en 60 (las más recientes primero).
create or replace function public.listar_fotos(p_clave text, p_antes timestamptz default null, p_limite int default 60) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  return (select coalesce(json_agg(f order by f.creado desc), '[]'::json) from (
    select id, persona, dia, pie, miniatura, ancho, alto, tamano, tomada, creado
    from fotos
    where p_antes is null or creado < p_antes
    order by creado desc
    limit least(greatest(coalesce(p_limite, 60), 1), 200)
  ) f);
end $$;

-- Cuántas fotos hay y cuánto ocupan, para el contador de la app.
create or replace function public.resumen_fotos(p_clave text) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  return (select json_build_object('total', count(*), 'bytes', coalesce(sum(tamano), 0)) from fotos);
end $$;

-- La foto en grande, para verla o descargarla.
create or replace function public.ver_foto(p_clave text, p_id uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  return (select json_build_object('id', id, 'datos', datos, 'creado', creado) from fotos where id = p_id);
end $$;

-- Todas las fotos de un día (o de todo el viaje si p_dia es null), para descargarlas juntas.
create or replace function public.ids_fotos(p_clave text, p_dia text default null) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  return (select coalesce(json_agg(json_build_object('id', id, 'dia', dia) order by coalesce(tomada, creado)), '[]'::json)
    from fotos where p_dia is null or dia = p_dia);
end $$;

create or replace function public.subir_foto(p_clave text, p_persona uuid, p_dia text, p_pie text,
  p_miniatura text, p_datos text, p_ancho int, p_alto int, p_tamano int, p_tomada timestamptz) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  perform _exigir_clave(p_clave);
  insert into fotos (persona, dia, pie, miniatura, datos, ancho, alto, tamano, tomada)
  values (p_persona, coalesce(p_dia, ''), btrim(coalesce(p_pie, '')), p_miniatura, p_datos, p_ancho, p_alto, p_tamano, p_tomada)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.borrar_foto(p_clave text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform _exigir_clave(p_clave);
  delete from fotos where id = p_id;
end $$;

grant execute on function
  public.listar_fotos(text, timestamptz, int), public.resumen_fotos(text), public.ver_foto(text, uuid), public.ids_fotos(text, text),
  public.subir_foto(text, uuid, text, text, text, text, int, int, int, timestamptz), public.borrar_foto(text, uuid)
to anon;
