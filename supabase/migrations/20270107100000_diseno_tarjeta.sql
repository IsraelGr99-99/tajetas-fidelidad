-- ADR-046: el dueño diseña su tarjeta completa.
--
-- Qué hace
--   1. Tres columnas opcionales en `businesses`: logotipo ancho, foto de portada e icono del sello.
--   2. `set_business_card_design`: guarda colores, icono e imágenes. Solo cambia las imágenes que se le nombran.
--   3. `get_public_business` y `wallet_card_snapshot` devuelven los campos nuevos.
--
-- `set_business_card_theme` no cambia: la app anterior sigue guardando y no toca estos campos.
-- El bucket `business-logos` tampoco: público, 2 MB, solo PNG, y solo escribe el servidor (ADR-037).
--
-- Orden: primero esta migración y después la app. No cambia filas existentes: quedan con el icono de siempre y sin imágenes.
-- Reversión (con una migración nueva, después de volver a la app anterior): quitar las tres líneas que se agregan abajo a
-- las dos lecturas, `drop function public.set_business_card_design(uuid,text,text,text,text,jsonb)` y las tres columnas.

set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Columnas
-- ---------------------------------------------------------------------------
create function private.is_card_image_path(p_business_id uuid, p_path text) returns boolean
language sql immutable set search_path = '' as $$
  select p_path ~ ('^' || p_business_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$')
$$;
revoke all on function private.is_card_image_path(uuid, text) from public, anon, authenticated;

alter table public.businesses
  add column card_wide_logo_path text,
  add column card_cover_path text,
  add column card_stamp_icon text not null default 'check';
alter table public.businesses
  add constraint businesses_card_wide_logo_path_check check (card_wide_logo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.png$'),
  add constraint businesses_card_cover_path_check check (card_cover_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.png$'),
  -- Misma lista que STAMP_ICONS en src/domain/loyalty/branding.ts.
  add constraint businesses_card_stamp_icon_check check (card_stamp_icon in
    ('check', 'star', 'heart', 'coffee', 'food', 'cake', 'scissors', 'paw', 'flower', 'bag'));
comment on column public.businesses.card_wide_logo_path is 'Logotipo ancho 16:5 en `business-logos`. NULL = no configurado. Lo escribe set_business_card_design.';
comment on column public.businesses.card_cover_path is 'Foto de portada 1032:812 en `business-logos`. NULL = no configurada. La escribe set_business_card_design.';
comment on column public.businesses.card_stamp_icon is 'Dibujo del sello, de una lista cerrada.';

-- ---------------------------------------------------------------------------
-- 2. Guardar el diseño
-- ---------------------------------------------------------------------------
create function private.card_contrast(p_one text, p_two text) returns numeric
language sql immutable set search_path = '' as $$
  select ((greatest(private.card_color_luminance(p_one), private.card_color_luminance(p_two)) + 0.05) /
          (least(private.card_color_luminance(p_one), private.card_color_luminance(p_two)) + 0.05))::numeric
$$;
revoke all on function private.card_contrast(text, text) from public, anon, authenticated;

-- `p_images` lleva solo lo que cambia: {"logo"|"wide_logo"|"cover": ruta nueva, o null para quitarla}. Lo que no se nombra
-- se queda como está, así que guardar desde una pantalla vieja no revive una imagen ya borrada.
-- Devuelve en `replaced` las rutas que dejaron de usarse, para borrar esos archivos.
create function public.set_business_card_design(
  p_business_id uuid, p_background text, p_secondary text, p_text text, p_stamp_icon text, p_images jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role public.staff_role := private.staff_role_in(p_business_id);
  v_old public.businesses;
  v_new public.businesses;
  v_changed text[];
  v_replaced text[];
begin
  -- `staff_role_in` devuelve NULL a owner/admin sin segundo factor (ADR-032).
  if v_role is null or v_role not in ('owner', 'admin') then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  if private.subscription_blocks(p_business_id, 'full') then
    return private.reject(p_business_id, 'business.card_design_set', 'subscription_required');
  end if;

  if p_background is null or p_secondary is null or p_text is null or p_stamp_icon is null
    or p_background !~ '^#[0-9A-Fa-f]{6}$' or p_secondary !~ '^#[0-9A-Fa-f]{6}$' or p_text !~ '^#[0-9A-Fa-f]{6}$'
    or p_images is null or jsonb_typeof(p_images) <> 'object' then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  -- Cada imagen nombrada: null, o una ruta nueva con el formato que genera el servidor, dentro de este negocio y sin repetir.
  if exists (
    select 1 from jsonb_each(p_images) i
    where i.key not in ('logo', 'wide_logo', 'cover')
      or jsonb_typeof(i.value) not in ('null', 'string')
      or (jsonb_typeof(i.value) = 'string' and not private.is_card_image_path(p_business_id, i.value #>> '{}'))
  ) or (select count(*) <> count(distinct i.value) from jsonb_each_text(p_images) i where i.value is not null) then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  if private.card_contrast(p_background, p_text) < 4.5 or private.card_contrast(p_background, p_secondary) < 3 then
    return jsonb_build_object('ok', false, 'code', 'poor_contrast');
  end if;

  select * into v_old from public.businesses where id = p_business_id for update;
  -- Una ruta en uso no sirve para otro lugar: al quitar una, la otra se quedaría sin archivo.
  if exists (select 1 from jsonb_each_text(p_images) i
    where i.value in (v_old.card_logo_path, v_old.card_wide_logo_path, v_old.card_cover_path)) then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  v_new := v_old;
  v_new.card_background_color := lower(p_background);
  v_new.card_secondary_color := lower(p_secondary);
  v_new.card_text_color := lower(p_text);
  v_new.card_stamp_icon := p_stamp_icon;
  if p_images ? 'logo' then v_new.card_logo_path := p_images ->> 'logo'; end if;
  if p_images ? 'wide_logo' then v_new.card_wide_logo_path := p_images ->> 'wide_logo'; end if;
  if p_images ? 'cover' then v_new.card_cover_path := p_images ->> 'cover'; end if;

  begin
    update public.businesses set
      card_background_color = v_new.card_background_color, card_secondary_color = v_new.card_secondary_color,
      card_text_color = v_new.card_text_color, card_stamp_icon = v_new.card_stamp_icon,
      card_logo_path = v_new.card_logo_path, card_wide_logo_path = v_new.card_wide_logo_path, card_cover_path = v_new.card_cover_path
    where id = p_business_id;
  exception when check_violation then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end;

  -- La auditoría guarda qué campos cambiaron, no su contenido.
  select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
  from jsonb_each(to_jsonb(v_new)) n where n.value is distinct from to_jsonb(v_old) -> n.key;
  perform private.audit(p_business_id, 'business.card_design_set', 'business', p_business_id::text, 'success',
    jsonb_build_object('fields', to_jsonb(v_changed)));

  select coalesce(array_agg(p.path), '{}') into v_replaced
  from (values (v_old.card_logo_path, v_new.card_logo_path), (v_old.card_wide_logo_path, v_new.card_wide_logo_path),
    (v_old.card_cover_path, v_new.card_cover_path)) as p (path, current)
  where p.path is not null and p.path is distinct from p.current;
  return jsonb_build_object('ok', true, 'replaced', to_jsonb(v_replaced));
end $$;
revoke execute on function public.set_business_card_design(uuid, text, text, text, text, jsonb) from public, anon;
grant execute on function public.set_business_card_design(uuid, text, text, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Lecturas: se agrega un renglón a la definición vigente. Conservan firma y permisos.
-- ---------------------------------------------------------------------------
do $patch$
declare
  r record;
  v_def text;
begin
  for r in
    select * from (values
    ('public.get_public_business(text)', $a$        'card_logo_path', b.card_logo_path,$a$,
     $a$@@
        'card_wide_logo_path', b.card_wide_logo_path,
        'card_cover_path', b.card_cover_path,
        'card_stamp_icon', b.card_stamp_icon,$a$),
    ('public.wallet_card_snapshot(uuid)', $a$    'logo_path', b.card_logo_path,$a$,
     $a$@@
    'wide_logo_path', b.card_wide_logo_path,
    'cover_path', b.card_cover_path,$a$)
    ) as t (fn, anchor, body)
  loop
    v_def := pg_catalog.pg_get_functiondef(r.fn::pg_catalog.regprocedure);
    if (length(v_def) - length(replace(v_def, r.anchor, ''))) / length(r.anchor) <> 1 then
      raise exception 'diseño de tarjeta: % no tiene la forma esperada; no se cambió nada', r.fn;
    end if;
    execute replace(v_def, r.anchor, replace(r.body, '@@', r.anchor));
  end loop;
end $patch$;
