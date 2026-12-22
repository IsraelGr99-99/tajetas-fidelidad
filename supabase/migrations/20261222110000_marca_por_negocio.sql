-- =====================================================================
-- ADR-036: textos públicos y datos de privacidad por negocio.
--
-- Nombre, colores y logotipo ya vivían en `businesses`. Aquí se agregan los
-- textos que antes estaban fijos en el código y los datos del responsable que
-- el aviso de privacidad debe mostrar. NULL significa «sin configurar»: la app
-- usa entonces un texto genérico o dice que el dato está pendiente.
--
-- Todo es texto plano y PÚBLICO (la tabla ya es de lectura pública): sin
-- etiquetas, sin CSS y sin caracteres de control. No cambia ninguna fila.
-- Reversión: quitar las columnas y la función nueva, y restaurar
-- `wallet_card_snapshot` de 20261027100000.
-- =====================================================================

alter table public.businesses
  add column brand_headline text check (length(brand_headline) between 1 and 80 and brand_headline !~ '[<>[:cntrl:]]'),
  add column brand_description text check (length(brand_description) between 1 and 280 and brand_description !~ '[<>[:cntrl:]]'),
  add column brand_cta text check (length(brand_cta) between 1 and 30 and brand_cta !~ '[<>[:cntrl:]]'),
  -- Las condiciones admiten saltos de línea; nada más.
  add column brand_terms text check (length(brand_terms) between 1 and 1000 and replace(brand_terms, E'\n', '') !~ '[<>[:cntrl:]]'),
  add column privacy_responsible text check (length(privacy_responsible) between 1 and 160 and privacy_responsible !~ '[<>[:cntrl:]]'),
  add column privacy_address text check (length(privacy_address) between 1 and 240 and privacy_address !~ '[<>[:cntrl:]]'),
  add column privacy_email text check (length(privacy_email) <= 254 and privacy_email ~ '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$');

comment on column public.businesses.brand_headline is 'Título de la página pública. Texto plano; NULL usa el genérico.';
comment on column public.businesses.brand_terms is 'Condiciones del programa, texto plano. Las redacta el negocio.';
comment on column public.businesses.privacy_responsible is 'Responsable de los datos (persona o razón social). Dato público.';

revoke insert, update, delete, truncate on public.businesses from public, anon, authenticated;

create or replace function public.set_business_brand(
  p_business_id uuid, p_name text, p_headline text, p_description text, p_cta text, p_terms text,
  p_privacy_responsible text, p_privacy_address text, p_privacy_email text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role public.staff_role := private.staff_role_in(p_business_id);
  v_old public.businesses;
  v_new public.businesses;
  v_changed text[];
begin
  -- `staff_role_in` devuelve NULL a owner/admin sin segundo factor (ADR-032).
  if v_role is null or v_role not in ('owner', 'admin') then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;

  select * into v_old from public.businesses where id = p_business_id for update;
  v_new := v_old;
  v_new.name := btrim(p_name);
  v_new.brand_headline := nullif(btrim(p_headline), '');
  v_new.brand_description := nullif(btrim(p_description), '');
  v_new.brand_cta := nullif(btrim(p_cta), '');
  v_new.brand_terms := nullif(btrim(replace(p_terms, E'\r\n', E'\n'), E' \n'), '');
  v_new.privacy_responsible := nullif(btrim(p_privacy_responsible), '');
  v_new.privacy_address := nullif(btrim(p_privacy_address), '');
  v_new.privacy_email := nullif(lower(btrim(p_privacy_email)), '');

  if v_new.name is null or v_new.name ~ '[<>[:cntrl:]]' then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  -- Los límites viven en las columnas; una sola definición para la RPC y la tabla.
  begin
    update public.businesses set
      name = v_new.name,
      brand_headline = v_new.brand_headline, brand_description = v_new.brand_description,
      brand_cta = v_new.brand_cta, brand_terms = v_new.brand_terms,
      privacy_responsible = v_new.privacy_responsible, privacy_address = v_new.privacy_address,
      privacy_email = v_new.privacy_email
    where id = p_business_id;
  exception when check_violation then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end;

  -- La auditoría guarda qué campos cambiaron, no su contenido.
  select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
  from jsonb_each(to_jsonb(v_new)) n
  where n.value is distinct from to_jsonb(v_old) -> n.key;
  perform private.audit(p_business_id, 'business.brand_set', 'business', p_business_id::text, 'success',
    jsonb_build_object('fields', to_jsonb(v_changed)));
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.set_business_brand(uuid, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.set_business_brand(uuid, text, text, text, text, text, text, text, text) to authenticated;

-- El pase de Wallet toma el programa, el color y el logotipo del negocio.
create or replace function public.wallet_card_snapshot(p_card_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'card_id', c.id,
    'public_serial', c.public_serial,
    'version', c.version,
    'stamps_balance', c.stamps_balance,
    'rewards_balance', c.rewards_balance,
    'display_name', cu.display_name,
    'customer_active', cu.status = 'active',
    'business_slug', b.slug,
    'business_name', b.name,
    'program_name', (private.current_campaign_version(c.business_id)).name,
    'background_color', b.card_background_color,
    'logo_path', b.card_logo_path,
    'stamps_required', (private.current_campaign_version(c.business_id)).stamps_required,
    'reward_description', (private.current_campaign_version(c.business_id)).reward_description,
    'google_object_id', (select wp.object_id from public.wallet_passes wp where wp.card_id = c.id and wp.platform = 'google'),
    'google_synced_version', (select wp.synced_version from public.wallet_passes wp where wp.card_id = c.id and wp.platform = 'google')
  )
  from public.loyalty_cards c
  join public.customers cu on cu.id = c.customer_id
  join public.businesses b on b.id = c.business_id
  where c.id = p_card_id
$$;
revoke execute on function public.wallet_card_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.wallet_card_snapshot(uuid) to service_role;
