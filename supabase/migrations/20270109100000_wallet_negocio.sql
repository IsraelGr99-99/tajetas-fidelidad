-- =====================================================================
-- Google Wallet para varios negocios (ADR-048).
-- - El identificador de la clase de cada negocio se guarda: deja de depender del enlace (slug).
-- - Un solo envío a la vez por tarjeta y por clase (apartado con caducidad), para que un estado
--   viejo no quede encima de uno nuevo.
-- - Lista de pendientes para la tarea programada, con espera creciente después de cada fallo.
-- Aditiva: las funciones que usa la app anterior siguen igual. `wallet_card_snapshot` NO se redefine aquí.
-- Todo es solo para service_role: ni clientes ni personal ven ni ejecutan nada de esto.
-- =====================================================================

create table private.wallet_classes (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  class_id text not null unique check (class_id ~ '^[A-Za-z0-9]+\.[A-Za-z0-9._-]+$' and length(class_id) <= 200),
  /** Huella de lo último que Google aceptó. */
  synced_source text,
  /** Con fecha, la clase existe en Google. */
  last_synced_at timestamptz,
  last_error text check (length(last_error) <= 300),
  attempts integer not null default 0,
  retry_at timestamptz,
  resend boolean not null default false,
  lease_token uuid,
  lease_until timestamptz,
  created_at timestamptz not null default now()
);
alter table private.wallet_classes enable row level security;
revoke all on private.wallet_classes from public, anon, authenticated;

alter table public.wallet_passes
  add column synced_required integer,
  add column attempts integer not null default 0,
  add column retry_at timestamptz,
  add column resend boolean not null default false,
  add column lease_token uuid,
  add column lease_until timestamptz;
comment on column public.wallet_passes.synced_required is
  'Sellos necesarios que muestra el pase. Si la regla cambia, el pase queda pendiente aunque la tarjeta no se mueva.';

-- Los negocios que ya tienen pases conservan la clase con la que nacieron: Google no permite borrar ni renombrar clases.
insert into private.wallet_classes (business_id, class_id, last_synced_at)
select distinct on (b.id) b.id, split_part(wp.object_id, '.', 1) || '.' || b.slug || '-fidelidad', now()
from public.wallet_passes wp join public.businesses b on b.id = wp.business_id
where wp.platform = 'google' and wp.object_id ~ '^[A-Za-z0-9]+\.' and wp.synced_version is not null
order by b.id, wp.created_at desc;

-- ---------------------------------------------------------------------------
-- Datos para construir la clase. Las columnas de diseño se leen por nombre: si no existen, quedan en null.
-- ---------------------------------------------------------------------------
create function private.wallet_business_json(p_business_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'business_slug', b.slug, 'business_name', b.name, 'background_color', b.card_background_color, 'logo_path', b.card_logo_path,
    'wide_logo_path', to_jsonb(b) ->> 'card_wide_logo_path', 'cover_path', to_jsonb(b) ->> 'card_cover_path',
    'program_name', cv.name, 'stamps_required', cv.stamps_required, 'reward_description', cv.reward_description,
    'program', private.program_state(b.id))
  from public.businesses b left join lateral private.current_campaign_version(b.id) cv on true
  where b.id = p_business_id
$$;

/** `p_render` cambia con la forma de dibujar de la app (versión y direcciones): también obliga a reenviar. */
create function private.wallet_class_source(p_business_id uuid, p_render text)
returns text language sql stable security definer set search_path = '' as $$
  select md5(p_render || private.wallet_business_json(p_business_id)::text)
$$;

create function private.wallet_required(p_business_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((private.current_campaign_version(p_business_id)).stamps_required, 0)
$$;

create function private.wallet_retry_at(p_attempts integer)
returns timestamptz language sql volatile set search_path = '' as $$
  select clock_timestamp() + least(interval '1 minute' * power(2, least(p_attempts, 11)), interval '1 day')
$$;

/** Clase del negocio. La de un negocio nuevo sale de su id, que nunca cambia. */
create function private.wallet_assign_class(p_business_id uuid, p_issuer text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_class text;
begin
  if exists (select 1 from private.wallet_classes where business_id = p_business_id and starts_with(class_id, p_issuer || '.')) then return; end if;
  -- Pases creados por la versión anterior de la app después de esta migración: su clase salió del enlace.
  select p_issuer || '.' || case when exists (
      select 1 from public.wallet_passes wp where wp.business_id = b.id and wp.platform = 'google'
        and wp.last_synced_at is not null and starts_with(wp.object_id, p_issuer || '.'))
    then b.slug || '-fidelidad' else 'negocio-' || b.id end
  into v_class from public.businesses b where b.id = p_business_id;
  insert into private.wallet_classes (business_id, class_id) values (p_business_id, v_class)
  -- Otro emisor: empieza de cero. Los pases del emisor anterior ya no se pueden modificar.
  on conflict (business_id) do update set class_id = excluded.class_id, synced_source = null, last_synced_at = null,
    last_error = null, attempts = 0, retry_at = null, lease_token = null, lease_until = null
    where not starts_with(private.wallet_classes.class_id, p_issuer || '.');
end $$;

-- ---------------------------------------------------------------------------
-- Clase: apartar, enviar (fuera de la base) y terminar
-- ---------------------------------------------------------------------------
create function public.wallet_class_begin(p_business_id uuid, p_issuer text, p_render text, p_force boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_row private.wallet_classes;
  v_source text;
begin
  select * into v_row from private.wallet_classes where business_id = p_business_id for update;
  if not found or not starts_with(v_row.class_id, p_issuer || '.') then return jsonb_build_object('ok', false, 'code', 'no_class'); end if;
  v_source := private.wallet_class_source(p_business_id, p_render);
  if v_row.lease_until > clock_timestamp() then return jsonb_build_object('ok', false, 'code', 'busy'); end if;
  if not p_force and not v_row.resend and v_row.synced_source = v_source then return jsonb_build_object('ok', false, 'code', 'current'); end if;
  update private.wallet_classes set lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '60 seconds', resend = false
    where business_id = p_business_id returning * into v_row;
  return jsonb_build_object('ok', true, 'token', v_row.lease_token, 'class_id', v_row.class_id, 'exists', v_row.last_synced_at is not null,
    'source', v_source, 'business', private.wallet_business_json(p_business_id));
end $$;

create function public.wallet_class_finish(p_business_id uuid, p_token uuid, p_render text, p_source text, p_error text, p_continue boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_row private.wallet_classes;
  v_source text;
  v_more boolean;
begin
  select * into v_row from private.wallet_classes where business_id = p_business_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'no_class'); end if;
  if v_row.lease_token is distinct from p_token then
    -- Tardó más que su apartado: su envío pudo caer encima de uno más nuevo.
    update private.wallet_classes set resend = true where business_id = p_business_id;
    return jsonb_build_object('ok', false, 'code', 'lease_lost');
  end if;
  if p_error is not null then
    update private.wallet_classes set last_error = left(p_error, 300), attempts = attempts + 1, retry_at = private.wallet_retry_at(attempts),
      lease_token = null, lease_until = null where business_id = p_business_id;
    return jsonb_build_object('ok', true, 'more', false);
  end if;
  v_source := private.wallet_class_source(p_business_id, p_render);
  v_more := v_row.resend or v_source <> p_source;
  update private.wallet_classes set synced_source = p_source, last_synced_at = clock_timestamp(), last_error = null, attempts = 0, retry_at = null,
    resend = v_more and not p_continue and v_row.resend,
    lease_token = case when v_more and p_continue then lease_token end,
    lease_until = case when v_more and p_continue then clock_timestamp() + interval '60 seconds' end
    where business_id = p_business_id;
  return jsonb_build_object('ok', true, 'more', v_more, 'source', v_source, 'business', private.wallet_business_json(p_business_id));
end $$;

-- ---------------------------------------------------------------------------
-- Pase: igual, por tarjeta
-- ---------------------------------------------------------------------------
create function public.wallet_pass_begin(p_card_id uuid, p_issuer text, p_create boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_card public.loyalty_cards;
  v_active boolean;
  v_pass public.wallet_passes;
begin
  if p_issuer is null or p_issuer !~ '^[A-Za-z0-9]+$' then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  select * into v_card from public.loyalty_cards where id = p_card_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'card_not_found'); end if;
  select status = 'active' into v_active from public.customers where id = v_card.customer_id;
  if p_create then
    if not v_active then return jsonb_build_object('ok', false, 'code', 'card_not_found'); end if;
    if private.program_state(v_card.business_id) <> 'open' then return jsonb_build_object('ok', false, 'code', 'program_closed'); end if;
    insert into public.wallet_passes as wp (card_id, platform, business_id, object_id)
    values (v_card.id, 'google', v_card.business_id, p_issuer || '.tarjeta-' || v_card.public_serial)
    on conflict (card_id, platform) do update set object_id = excluded.object_id, synced_version = null, synced_required = null, last_synced_at = null,
      last_error = null, attempts = 0, retry_at = null, lease_token = null, lease_until = null
      where not starts_with(wp.object_id, p_issuer || '.');
  end if;
  select * into v_pass from public.wallet_passes where card_id = p_card_id and platform = 'google' for update;
  if not found or not starts_with(v_pass.object_id, p_issuer || '.') then return jsonb_build_object('ok', false, 'code', 'no_pass'); end if;
  if v_pass.lease_until > clock_timestamp() then return jsonb_build_object('ok', false, 'code', 'busy'); end if;
  -- Un intento que nunca llegó a Google no se crea solo: lo vuelve a pedir el cliente. Una baja sí se envía siempre.
  if not p_create and v_active and v_pass.last_synced_at is null then return jsonb_build_object('ok', false, 'code', 'no_pass'); end if;
  perform private.wallet_assign_class(v_card.business_id, p_issuer);
  update public.wallet_passes set lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '60 seconds', resend = false
    where card_id = p_card_id and platform = 'google' returning * into v_pass;
  return jsonb_build_object('ok', true, 'token', v_pass.lease_token, 'object_id', v_pass.object_id, 'exists', v_pass.last_synced_at is not null,
    'business_id', v_card.business_id)
    || (select jsonb_build_object('class_id', k.class_id, 'class_exists', k.last_synced_at is not null) from private.wallet_classes k where k.business_id = v_card.business_id)
    -- Se leen después de apartar: cualquier sello posterior encuentra el apartado y lo atiende quien lo tiene.
    || jsonb_build_object('card', public.wallet_card_snapshot(p_card_id));
end $$;

create function public.wallet_pass_finish(p_card_id uuid, p_token uuid, p_version bigint, p_required integer, p_error text, p_continue boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_pass public.wallet_passes;
  v_more boolean;
begin
  select * into v_pass from public.wallet_passes where card_id = p_card_id and platform = 'google' for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'no_pass'); end if;
  if v_pass.lease_token is distinct from p_token then
    update public.wallet_passes set resend = true where card_id = p_card_id and platform = 'google';
    return jsonb_build_object('ok', false, 'code', 'lease_lost');
  end if;
  if p_error is not null then
    update public.wallet_passes set last_error = left(p_error, 300), attempts = attempts + 1, retry_at = private.wallet_retry_at(attempts),
      lease_token = null, lease_until = null where card_id = p_card_id and platform = 'google';
    return jsonb_build_object('ok', true, 'more', false);
  end if;
  -- Consulta nueva, ya con el candado: ve los sellos cuyo aviso encontró el apartado ocupado.
  select v_pass.resend or c.version <> p_version or private.wallet_required(c.business_id) <> p_required
    into v_more from public.loyalty_cards c where c.id = p_card_id;
  update public.wallet_passes set synced_version = p_version, synced_required = p_required, last_synced_at = clock_timestamp(),
    last_error = null, attempts = 0, retry_at = null, resend = v_more and not p_continue and v_pass.resend,
    lease_token = case when v_more and p_continue then lease_token end,
    lease_until = case when v_more and p_continue then clock_timestamp() + interval '60 seconds' end
    where card_id = p_card_id and platform = 'google';
  return jsonb_build_object('ok', true, 'more', v_more, 'card', public.wallet_card_snapshot(p_card_id));
end $$;

-- ---------------------------------------------------------------------------
-- Pendientes y estado
-- ---------------------------------------------------------------------------
create function private.wallet_pass_is_due(p_pass public.wallet_passes, p_version bigint, p_required integer)
returns boolean language sql immutable set search_path = '' as $$
  select p_pass.resend or p_pass.synced_version is distinct from p_version or p_pass.synced_required is distinct from p_required
$$;

create function public.wallet_due(p_issuer text, p_render text, p_limit integer default 50, p_business_id uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with classes as (
    select k.business_id, k.last_synced_at from private.wallet_classes k
    where starts_with(k.class_id, p_issuer || '.') and (p_business_id is null or k.business_id = p_business_id)
      and (k.retry_at is null or k.retry_at <= now()) and (k.lease_until is null or k.lease_until <= now())
      and (k.resend or k.synced_source is distinct from private.wallet_class_source(k.business_id, p_render))
  ), rules as materialized (
    select b.id, private.wallet_required(b.id) as required from public.businesses b
    where (p_business_id is null or b.id = p_business_id) and exists (select 1 from public.wallet_passes wp where wp.business_id = b.id)
  ), passes as (
    select wp.card_id, wp.last_synced_at, cu.status <> 'active' as gone
    from public.wallet_passes wp join rules r on r.id = wp.business_id
      join public.loyalty_cards c on c.id = wp.card_id join public.customers cu on cu.id = c.customer_id
    where wp.platform = 'google' and starts_with(wp.object_id, p_issuer || '.')
      and (wp.retry_at is null or wp.retry_at <= now()) and (wp.lease_until is null or wp.lease_until <= now())
      and (wp.last_synced_at is not null or cu.status <> 'active')
      and private.wallet_pass_is_due(wp, c.version, r.required)
  ), n as (select least(greatest(coalesce(p_limit, 50), 1), 200) as max)
  select jsonb_build_object('ok', true,
    'classes', (select coalesce(jsonb_agg(x.business_id), '[]') from (select business_id from classes order by last_synced_at nulls first limit (select max from n)) x),
    -- Primero las bajas: quitar un nombre no debe esperar a que se actualicen los saldos.
    'passes', (select coalesce(jsonb_agg(x.card_id), '[]') from (select card_id from passes order by gone desc, last_synced_at nulls first limit (select max from n)) x),
    'total', (select count(*) from classes) + (select count(*) from passes))
$$;

/** Para la pantalla del cliente: si ya hay pase, si está atrasado y si se puede ofrecer. */
create function public.wallet_pass_status(p_card_id uuid, p_issuer text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'saved', coalesce(wp.last_synced_at is not null, false),
    'due', coalesce(wp.last_synced_at is not null and (wp.retry_at is null or wp.retry_at <= now())
      and private.wallet_pass_is_due(wp, c.version, private.wallet_required(c.business_id)), false),
    'open', private.program_state(c.business_id) = 'open', 'has_logo', b.card_logo_path is not null)
  from public.loyalty_cards c join public.businesses b on b.id = c.business_id
    left join public.wallet_passes wp on wp.card_id = c.id and wp.platform = 'google' and starts_with(wp.object_id, p_issuer || '.')
  where c.id = p_card_id
$$;

revoke execute on function
  private.wallet_business_json(uuid), private.wallet_class_source(uuid, text), private.wallet_required(uuid), private.wallet_retry_at(integer),
  private.wallet_assign_class(uuid, text), private.wallet_pass_is_due(public.wallet_passes, bigint, integer),
  public.wallet_class_begin(uuid, text, text, boolean), public.wallet_class_finish(uuid, uuid, text, text, text, boolean),
  public.wallet_pass_begin(uuid, text, boolean), public.wallet_pass_finish(uuid, uuid, bigint, integer, text, boolean),
  public.wallet_due(text, text, integer, uuid), public.wallet_pass_status(uuid, text)
from public, anon, authenticated;
grant execute on function
  public.wallet_class_begin(uuid, text, text, boolean), public.wallet_class_finish(uuid, uuid, text, text, text, boolean),
  public.wallet_pass_begin(uuid, text, boolean), public.wallet_pass_finish(uuid, uuid, bigint, integer, text, boolean),
  public.wallet_due(text, text, integer, uuid), public.wallet_pass_status(uuid, text)
to service_role;
