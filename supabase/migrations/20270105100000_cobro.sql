-- ADR-044: cobro con Stripe.
--
-- Qué hace
--   1. Tablas privadas de cobro: cuenta por negocio, avisos recibidos, pendientes para la plataforma, estado de la
--      conciliación y constancia de aceptación de los textos legales. Ninguna guarda datos de tarjeta, correos ni el
--      contenido de los avisos de Stripe.
--   2. RPC del servidor (`service_role`) para contratar y sincronizar. El estado solo cambia por
--      `billing_sync_subscription`; aquí se le agrega el orden: cada consulta a Stripe toma un número ANTES de
--      preguntar, y una respuesta con número menor al último aplicado se descarta.
--   3. RPC del dueño: aceptar textos, ver su cobro, pedir permiso para contratar y corregir sus datos de privacidad.
--   4. RPC del panel: pendientes, resumen y permiso para volver a consultar.
--   5. Un negocio con una suscripción viva en Stripe no se puede borrar.
--
-- Orden: primero esta migración y después la app (docs/despliegue.md). No cambia el estado de ningún negocio.

set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Datos
-- ---------------------------------------------------------------------------
create table private.billing_accounts (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  livemode boolean not null,
  customer_id text unique check (length(customer_id) between 1 and 255),
  -- Último estado que dio Stripe, con su nombre original. Null: nunca ha tenido suscripción.
  remote_status text check (remote_status in ('trialing', 'active', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused')),
  first_charge_at timestamptz,
  -- Un solo intento de contratación a la vez: su número forma la llave de idempotencia.
  checkout_attempt integer not null default 0,
  checkout_open boolean not null default false,
  checkout_session_id text check (length(checkout_session_id) between 1 and 255),
  checkout_price_id text,
  checkout_trial_end timestamptz,
  checkout_expires_at timestamptz,
  -- Orden de las consultas a Stripe.
  sync_ticket bigint not null default 0,
  ticket_at timestamptz,
  applied_ticket bigint not null default 0,
  synced_at timestamptz,
  sync_error text,
  sync_error_at timestamptz,
  reconcile_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table private.billing_accounts is 'Relación de cada negocio con Stripe y orden de las consultas (ADR-044). Sin datos de tarjeta.';

create table private.billing_events (
  event_id text primary key check (length(event_id) between 1 and 255),
  type text not null check (length(type) between 1 and 100),
  livemode boolean not null,
  business_id uuid references public.businesses (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'done', 'ignored', 'failed')),
  code text,
  attempts integer not null default 1,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index billing_events_business_idx on private.billing_events (business_id, received_at desc);
create index billing_events_received_idx on private.billing_events (received_at);
comment on table private.billing_events is 'Avisos de Stripe ya verificados, una fila por identificador. Nunca se guarda su contenido.';

create table private.billing_notices (
  id bigint generated always as identity primary key,
  business_id uuid references public.businesses (id) on delete set null,
  kind text not null check (kind in ('refund', 'dispute', 'duplicate_subscription', 'orphan_subscription', 'wrong_price', 'wrong_business', 'collection_paused')),
  external_id text not null check (length(external_id) between 1 and 300),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  unique (kind, external_id)
);
create index billing_notices_open_idx on private.billing_notices (business_id) where resolved_at is null;

create table private.billing_reconciliation (
  id boolean primary key default true check (id),
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_error text,
  sweep_cursor text,
  swept_at timestamptz
);
insert into private.billing_reconciliation default values;

create table private.legal_acceptances (
  id bigint generated always as identity primary key,
  -- Sin llave foránea al usuario: la constancia sobrevive a la cuenta.
  user_id uuid not null,
  business_id uuid references public.businesses (id) on delete set null,
  terms_version text not null,
  privacy_version text not null,
  accepted_at timestamptz not null default now(),
  unique (user_id, business_id, terms_version, privacy_version)
);
create index legal_acceptances_business_idx on private.legal_acceptances (business_id);
comment on table private.legal_acceptances is 'Constancia de los textos que aceptó cada persona dueña después de su alta (ADR-044). La del registro está en business_signups.';

alter table private.billing_accounts enable row level security;
alter table private.billing_events enable row level security;
alter table private.billing_notices enable row level security;
alter table private.billing_reconciliation enable row level security;
alter table private.legal_acceptances enable row level security;
revoke all on private.billing_accounts, private.billing_events, private.billing_notices, private.billing_reconciliation, private.legal_acceptances
  from public, anon, authenticated, service_role;

create trigger billing_accounts_touch before update on private.billing_accounts
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Reglas comunes
-- ---------------------------------------------------------------------------
/** ¿Existe en Stripe una suscripción sin terminar? Con cualquiera de estos estados no se contrata otra. */
create function private.billing_is_live(p_status text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_status in ('trialing', 'active', 'past_due', 'unpaid', 'incomplete', 'paused'), false)
$$;

/**
 * Cuándo sería el primer cobro si contratara ahora. Con prueba vigente conserva sus días. Stripe exige que la prueba
 * termine al menos 48 horas después de crear la página de pago: si falta menos, el cobro se recorre a 50 horas (a favor
 * del negocio), nunca se adelanta.
 */
create function private.checkout_trial_end(p_sub private.subscriptions) returns timestamptz
language sql stable set search_path = '' as $$
  select case when p_sub.status = 'trial' and p_sub.trial_ends_at > now() 
    -- Stripe trabaja en segundos: se redondea hacia arriba.
    then date_trunc('second', greatest(p_sub.trial_ends_at, now() + interval '50 hours') + interval '999 milliseconds') end
$$;

/** Motivo por el que un negocio no puede contratar, o null. */
create function private.checkout_block(p_sub private.subscriptions, p_remote_status text) returns text
language sql stable set search_path = '' as $$
  select case
    when p_sub.business_id is null then 'not_found'
    when private.billing_is_live(p_remote_status) or p_sub.status in ('active', 'past_due') then 'already_subscribed'
    when p_sub.suspended_at is not null then 'suspended'
    when p_sub.status = 'courtesy' then 'courtesy' end
$$;

create function private.legal_version_ok(p_version text) returns boolean
language sql immutable set search_path = '' as $$ select coalesce(p_version, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(-borrador)?$' $$;

/** Fecha en que esta persona aceptó estas versiones para este negocio, en el registro o después. */
create function private.legal_accepted_at(p_user_id uuid, p_business_id uuid, p_terms text, p_privacy text) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select min(x.accepted_at) from (
    select accepted_at from private.legal_acceptances
     where user_id = p_user_id and business_id = p_business_id and terms_version = p_terms and privacy_version = p_privacy
    union all
    select accepted_at from private.business_signups
     where user_id = p_user_id and business_id = p_business_id and terms_version = p_terms and privacy_version = p_privacy) x
$$;

/** Mientras Stripe pueda cobrar, el negocio no se borra: quedaría un cobro sin servicio y sin rastro aquí. */
create function private.protect_billed_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.billing_accounts a where a.business_id = old.id
             and (private.billing_is_live(a.remote_status) or (a.checkout_open and a.checkout_expires_at > now())))
     or exists (select 1 from private.subscriptions s where s.business_id = old.id
             and s.external_subscription_id is not null and s.status in ('active', 'past_due')) then
    raise exception using errcode = 'PL001', message = 'billing_active',
      hint = 'Cancela primero la suscripción en Stripe y vuelve a consultarla desde el panel.';
  end if;
  return old;
end $$;
create trigger businesses_protect_billed before delete on public.businesses
  for each row execute function private.protect_billed_business();

-- ---------------------------------------------------------------------------
-- 3. Dueño
-- ---------------------------------------------------------------------------
/**
 * Los datos del responsable son una obligación legal: el dueño los corrige en cualquier estado de la suscripción.
 * No toca ningún otro campo. Con el registro de clientes abierto no se pueden vaciar.
 */
create function public.set_business_privacy(p_business_id uuid, p_responsible text, p_address text, p_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old public.businesses;
  v_responsible text := nullif(btrim(p_responsible), '');
  v_address text := nullif(btrim(p_address), '');
  v_email text := nullif(lower(btrim(p_email)), '');
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  if private.staff_role_in(p_business_id) is distinct from 'owner'::public.staff_role then
    return private.reject(p_business_id, 'business.privacy_set', 'forbidden');
  end if;
  if not private.rate_limit_allow('privacy_set:' || auth.uid(), 30, 3600) then
    return private.reject(p_business_id, 'business.privacy_set', 'rate_limited');
  end if;
  select * into v_old from public.businesses where id = p_business_id for no key update;
  if v_old.customer_enrollment_open and (
       (v_old.privacy_responsible is not null and v_responsible is null)
       or (v_old.privacy_address is not null and v_address is null)
       or (v_old.privacy_email is not null and v_email is null)) then
    return jsonb_build_object('ok', false, 'code', 'privacy_incomplete');
  end if;
  begin
    update public.businesses set privacy_responsible = v_responsible, privacy_address = v_address, privacy_email = v_email where id = p_business_id;
  exception when check_violation then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end;
  perform private.audit(p_business_id, 'business.privacy_set', 'business', p_business_id::text, 'success', jsonb_build_object('fields', to_jsonb(array_remove(array[
    case when v_old.privacy_responsible is distinct from v_responsible then 'privacy_responsible' end,
    case when v_old.privacy_address is distinct from v_address then 'privacy_address' end,
    case when v_old.privacy_email is distinct from v_email then 'privacy_email' end], null))));
  return jsonb_build_object('ok', true);
end $$;

/** Antes de llenar el registro: ¿esta cuenta ya usó su prueba? Solo habla de quien pregunta, sin decir con qué negocio. */
create function public.get_my_signup_eligibility() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  select u.email into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if coalesce(v_email, '') = '' then return jsonb_build_object('ok', false, 'code', 'email_unverified'); end if;
  return jsonb_build_object('ok', true, 'trial_used',
    exists (select 1 from private.business_signups b where b.user_id = v_uid or b.email_hash = private.signup_email_hash(v_email))
    or exists (select 1 from public.staff_members sm join private.subscriptions s on s.business_id = sm.business_id
               where sm.user_id = v_uid and sm.role = 'owner' and sm.active and s.trial_ends_at is not null));
end $$;

create function public.accept_platform_terms(p_business_id uuid, p_terms_version text, p_privacy_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  if private.staff_role_in(p_business_id) is distinct from 'owner'::public.staff_role then
    return private.reject(p_business_id, 'legal.accept', 'forbidden');
  end if;
  if not private.legal_version_ok(p_terms_version) or not private.legal_version_ok(p_privacy_version) then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  if not private.rate_limit_allow('legal_accept:' || auth.uid(), 20, 3600) then
    return private.reject(p_business_id, 'legal.accept', 'rate_limited');
  end if;
  if private.legal_accepted_at(auth.uid(), p_business_id, p_terms_version, p_privacy_version) is null then
    insert into private.legal_acceptances (user_id, business_id, terms_version, privacy_version)
    values (auth.uid(), p_business_id, p_terms_version, p_privacy_version) on conflict do nothing;
    if found then
      perform private.audit(p_business_id, 'legal.accept', 'business', p_business_id::text, 'success',
        jsonb_build_object('terms_version', p_terms_version, 'privacy_version', p_privacy_version));
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

/** Lo que el dueño necesita para decidir. Sin identificadores de Stripe. */
create function public.get_billing_status(p_business_id uuid, p_terms_version text, p_privacy_version text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_sub private.subscriptions;
  v_acc private.billing_accounts;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  if private.staff_role_in(p_business_id) is distinct from 'owner'::public.staff_role then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  select * into v_sub from private.subscriptions where business_id = p_business_id;
  select * into v_acc from private.billing_accounts where business_id = p_business_id;
  return jsonb_build_object('ok', true,
    'terms_accepted_at', private.legal_accepted_at(auth.uid(), p_business_id, p_terms_version, p_privacy_version),
    'remote_status', v_acc.remote_status,
    'first_charge_at', case when v_acc.remote_status = 'trialing' then v_acc.first_charge_at end,
    'block', private.checkout_block(v_sub, v_acc.remote_status),
    'checkout_trial_end', private.checkout_trial_end(v_sub),
    'has_customer', v_acc.customer_id is not null,
    'synced_at', v_acc.synced_at,
    'sync_failed', v_acc.sync_error is not null);
end $$;

/** Permiso del dueño, con su sesión y segundo paso, antes de que el servidor hable con Stripe. */
create function public.authorize_billing(p_business_id uuid, p_action text, p_terms_version text, p_privacy_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_action text := 'billing.' || coalesce(p_action, '');
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  if coalesce(p_action, '') not in ('checkout', 'portal', 'refresh') then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  if private.staff_role_in(p_business_id) is distinct from 'owner'::public.staff_role then
    return private.reject(p_business_id, v_action, 'forbidden');
  end if;
  if not private.rate_limit_allow(v_action || ':' || p_business_id, case p_action when 'refresh' then 60 else 20 end, case p_action when 'refresh' then 600 else 3600 end) then
    return jsonb_build_object('ok', false, 'code', 'rate_limited');
  end if;
  if p_action = 'checkout' then
    if private.legal_accepted_at(auth.uid(), p_business_id, p_terms_version, p_privacy_version) is null then
      return private.reject(p_business_id, v_action, 'terms_required');
    end if;
    -- Queda quién pidió pagar, sin importes ni datos de pago. La bitácora de plataforma va sin negocio.
    perform private.audit(null, v_action, 'business', p_business_id::text, 'success', '{}'::jsonb);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Contratación (solo el servidor)
-- ---------------------------------------------------------------------------
/**
 * Abre o reutiliza el único intento de contratación del negocio. Doble clic, dos pestañas o dos dueños obtienen el
 * mismo número y, con él, la misma llave de idempotencia: Stripe devuelve la misma página.
 */
create function public.billing_begin_checkout(p_business_id uuid, p_livemode boolean, p_price_id text, p_expect_charge_now boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_acc private.billing_accounts;
  v_sub private.subscriptions;
  v_block text;
  v_trial_end timestamptz;
begin
  if p_livemode is null or coalesce(p_price_id, '') = '' or p_expect_charge_now is null then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  if not exists (select 1 from public.businesses where id = p_business_id) then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  insert into private.billing_accounts (business_id, livemode) values (p_business_id, p_livemode) on conflict do nothing;
  -- Orden de candados: cuenta de cobro y después suscripción.
  select * into v_acc from private.billing_accounts where business_id = p_business_id for update;
  if v_acc.livemode <> p_livemode then
    if v_acc.customer_id is not null then return jsonb_build_object('ok', false, 'code', 'mode_mismatch'); end if;
    update private.billing_accounts set livemode = p_livemode where business_id = p_business_id;
  end if;
  select * into v_sub from private.subscriptions where business_id = p_business_id for share;
  v_block := private.checkout_block(v_sub, v_acc.remote_status);
  if v_block is not null then return jsonb_build_object('ok', false, 'code', v_block); end if;
  v_trial_end := private.checkout_trial_end(v_sub);
  -- La pantalla decía otra cosa sobre cuándo se cobra: que la vuelva a leer.
  if (v_trial_end is null) <> p_expect_charge_now then return jsonb_build_object('ok', false, 'code', 'charge_changed'); end if;

  if not (v_acc.checkout_open and v_acc.checkout_price_id = p_price_id and v_acc.checkout_expires_at > now() + interval '35 minutes'
          and (v_acc.checkout_trial_end is null) = (v_trial_end is null)
          -- Misma fecha, o prueba por vencer (la fecha se mueve con el reloj) que todavía cumple las 48 horas.
          and (v_trial_end is null or v_acc.checkout_trial_end = v_trial_end
               or (v_sub.trial_ends_at < now() + interval '50 hours' and v_acc.checkout_trial_end between greatest(v_sub.trial_ends_at, now() + interval '49 hours') and v_trial_end))) then
    update private.billing_accounts set checkout_attempt = checkout_attempt + 1, checkout_open = true, checkout_session_id = null,
      checkout_price_id = p_price_id, checkout_trial_end = v_trial_end, checkout_expires_at = date_trunc('second', now() + interval '2 hours')
    where business_id = p_business_id;
  end if;
  select * into v_acc from private.billing_accounts where business_id = p_business_id;
  return jsonb_build_object('ok', true, 'customer_id', v_acc.customer_id, 'attempt', v_acc.checkout_attempt,
    'trial_end', extract(epoch from v_acc.checkout_trial_end)::bigint, 'expires_at', extract(epoch from v_acc.checkout_expires_at)::bigint,
    'business_name', (select name from public.businesses where id = p_business_id));
end $$;

/** El primero gana: si dos peticiones crearon cliente, ambas usan el que quedó guardado. */
create function public.billing_set_customer(p_business_id uuid, p_customer_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_customer text;
begin
  update private.billing_accounts set customer_id = p_customer_id where business_id = p_business_id and customer_id is null;
  select customer_id into v_customer from private.billing_accounts where business_id = p_business_id;
  if v_customer is null then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'customer_id', v_customer);
exception when unique_violation then return jsonb_build_object('ok', false, 'code', 'external_id_conflict');
end $$;

/** Guarda la página de pago del intento vigente. Si ya hay otro intento, quien la creó debe cerrarla. */
create function public.billing_record_checkout(p_business_id uuid, p_attempt integer, p_session_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update private.billing_accounts set checkout_session_id = p_session_id
   where business_id = p_business_id and checkout_attempt = p_attempt and checkout_open;
  if not found then return jsonb_build_object('ok', false, 'code', 'stale_attempt'); end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.billing_close_checkout(p_business_id uuid, p_attempt integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update private.billing_accounts set checkout_open = false where business_id = p_business_id and checkout_attempt = p_attempt;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Sincronización (solo el servidor)
-- ---------------------------------------------------------------------------
/** Toma el número ANTES de preguntar a Stripe. */
create function public.billing_begin_sync(p_business_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_acc private.billing_accounts;
begin
  update private.billing_accounts set sync_ticket = sync_ticket + 1, ticket_at = clock_timestamp() where business_id = p_business_id returning * into v_acc;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'ticket', v_acc.sync_ticket, 'customer_id', v_acc.customer_id, 'livemode', v_acc.livemode)
    || (select jsonb_build_object('subscription_id', s.external_subscription_id, 'suspended', s.suspended_at is not null)
        from private.subscriptions s where s.business_id = p_business_id);
end $$;

/**
 * Aplica lo que Stripe respondió a la consulta `p_ticket`. Todo ocurre en una transacción: estado, resultado y aviso.
 * Si ya se aplicó una consulta posterior, no toca nada (`stale`). `p_status` null = no hay nada que aplicar al acceso.
 */
create function public.billing_apply_sync(
  p_business_id uuid, p_ticket bigint, p_source text, p_event_id text, p_remote_status text, p_subscription_id text, p_status text,
  p_current_period_end timestamptz, p_cancel_at_period_end boolean, p_past_due_since timestamptz, p_ended_at timestamptz, p_first_charge_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_acc private.billing_accounts;
  v_before text;
  v_current text;
  v_replaced boolean;
  v_result jsonb := jsonb_build_object('ok', true, 'changed', false);
  v_error text;
begin
  if coalesce(p_source, '') not in ('webhook', 'owner', 'platform', 'reconcile', 'checkout') or p_ticket is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  select * into v_acc from private.billing_accounts where business_id = p_business_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if p_ticket < v_acc.applied_ticket or p_ticket > v_acc.sync_ticket then
    if p_ticket < v_acc.applied_ticket then
      -- Lo más nuevo ya está aplicado: el aviso queda atendido.
      update private.billing_events set status = 'done', code = 'stale', processed_at = now() where event_id = p_event_id and status <> 'done';
      return jsonb_build_object('ok', true, 'changed', false, 'stale', true);
    end if;
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  select status, external_subscription_id into v_before, v_current from private.subscriptions where business_id = p_business_id for update;
  -- Otra consulta simultánea ya cerró esta y aplicó la que la reemplaza: no queda nada que cerrar.
  v_replaced := coalesce(p_status = 'canceled' and v_current <> p_subscription_id, false);
  -- Una suscripción ya terminada no le quita la cortesía ni la prueba que la plataforma haya dado después.
  if p_status is not null and not v_replaced and not (p_status = 'canceled' and v_before in ('courtesy', 'trial')) then
    v_result := public.billing_sync_subscription(p_business_id, v_acc.customer_id, p_subscription_id, p_status, p_current_period_end,
      p_cancel_at_period_end, p_past_due_since, p_ended_at);
    if not (v_result ->> 'ok')::boolean then v_error := v_result ->> 'code'; end if;
  end if;

  update private.billing_accounts set applied_ticket = p_ticket, synced_at = now(),
    remote_status = case when v_replaced then remote_status else p_remote_status end,
    first_charge_at = case when v_replaced then first_charge_at else p_first_charge_at end, sync_error = v_error, sync_error_at = case when v_error is not null then now() end,
    checkout_open = checkout_open and not private.billing_is_live(p_remote_status)
  where business_id = p_business_id;
  -- Los avisos de estado recibidos antes de tomar el último número quedan atendidos: esta consulta ya los incluye.
  -- Los de cargos llevan su propio paso.
  update private.billing_events set status = 'done', code = v_error, processed_at = now()
   where event_id = p_event_id or (p_ticket = v_acc.sync_ticket and business_id = p_business_id
    and status in ('pending', 'failed') and type not like 'charge.%' and received_at < v_acc.ticket_at);
  if p_source = 'reconcile' and (v_result ->> 'changed')::boolean then
    perform private.audit(null, 'billing.reconcile_fixed', 'business', p_business_id::text, 'success',
      jsonb_build_object('before', v_before, 'after', p_status, 'remote_status', p_remote_status));
  end if;
  return jsonb_strip_nulls(jsonb_build_object('ok', v_error is null, 'code', v_error, 'changed', coalesce((v_result ->> 'changed')::boolean, false)));
end $$;

/** La consulta falló: se anota para el panel y el aviso queda pendiente de reintento. No cambia el acceso. */
create function public.billing_fail_sync(p_business_id uuid, p_ticket bigint, p_event_id text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := case when p_code ~ '^[a-z_]{1,60}$' then p_code else 'unknown' end;
begin
  update private.billing_accounts set sync_error = v_code, sync_error_at = now(),
    -- La conciliación lo vuelve a intentar en una hora, no mañana.
    reconcile_at = least(reconcile_at, now() - interval '19 hours')
   where business_id = p_business_id and p_ticket > applied_ticket;
  update private.billing_events set status = 'failed', code = v_code where event_id = p_event_id and status <> 'done';
  return jsonb_build_object('ok', true);
end $$;

/** Registra el aviso una sola vez. `process` falso: ya se atendió, no hay nada que hacer. */
create function public.billing_receive_event(p_event_id text, p_type text, p_livemode boolean, p_customer_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_business_id uuid;
  v_event private.billing_events;
begin
  select business_id into v_business_id from private.billing_accounts where customer_id = p_customer_id and livemode = p_livemode;
  insert into private.billing_events as e (event_id, type, livemode, business_id) values (p_event_id, p_type, p_livemode, v_business_id)
  on conflict (event_id) do update set attempts = e.attempts + 1, business_id = coalesce(e.business_id, excluded.business_id)
  returning * into v_event;
  return jsonb_build_object('ok', true, 'process', v_event.status not in ('done', 'ignored'), 'business_id', v_event.business_id);
end $$;

create function public.billing_finish_event(p_event_id text, p_status text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_status, '') not in ('done', 'ignored', 'failed') then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  update private.billing_events set status = p_status, code = p_code, processed_at = case when p_status <> 'failed' then now() end
   where event_id = p_event_id and status <> 'done';
  return jsonb_build_object('ok', true);
end $$;

/** Pendiente para la plataforma. Repetirlo no lo duplica ni reabre uno ya revisado. */
create function public.billing_add_notice(p_business_id uuid, p_kind text, p_external_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.billing_notices (business_id, kind, external_id) values (p_business_id, p_kind, p_external_id) on conflict (kind, external_id) do nothing;
  if found then
    perform private.audit(null, 'billing.notice', 'business', p_business_id::text, 'success', jsonb_build_object('kind', p_kind));
  end if;
  return jsonb_build_object('ok', true, 'created', found);
end $$;

-- ---------------------------------------------------------------------------
-- 6. Conciliación (solo el servidor)
-- ---------------------------------------------------------------------------
/** Aparta el siguiente lote: negocios sin conciliar en las últimas 20 horas. Dos corridas a la vez no repiten negocio. */
create function public.billing_reconcile_batch(p_livemode boolean, p_limit integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_rec private.billing_reconciliation;
begin
  with next as (
    select business_id from private.billing_accounts
     where customer_id is not null and livemode = p_livemode and (reconcile_at is null or reconcile_at < now() - interval '20 hours')
     order by reconcile_at nulls first, business_id limit least(greatest(coalesce(p_limit, 20), 1), 100) for update skip locked
  ), marked as (
    update private.billing_accounts a set reconcile_at = now() from next where a.business_id = next.business_id returning a.business_id
  ) select coalesce(array_agg(business_id), '{}') into v_ids from marked;
  -- El `where` no sobra: la API de Supabase rechaza un UPDATE sin él (safeupdate).
  update private.billing_reconciliation set last_started_at = now() where id returning * into v_rec;
  delete from private.billing_events where received_at < now() - interval '120 days';
  return jsonb_build_object('ok', true, 'business_ids', to_jsonb(v_ids), 'sweep_due', v_rec.swept_at is null or v_rec.swept_at < now() - interval '20 hours',
    'sweep_cursor', v_rec.sweep_cursor,
    'remaining', (select count(*) from private.billing_accounts where customer_id is not null and livemode = p_livemode and (reconcile_at is null or reconcile_at < now() - interval '20 hours')));
end $$;

/** De una página de suscripciones vivas en Stripe, cuáles no corresponden a la guardada en su negocio. */
create function public.billing_check_remote(p_livemode boolean, p_items jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'unknown', coalesce(jsonb_agg(i ->> 'id') filter (where a.business_id is null), '[]'::jsonb),
    'resync', coalesce(jsonb_agg(distinct a.business_id) filter (where a.business_id is not null and s.external_subscription_id is distinct from i ->> 'id'), '[]'::jsonb))
  from jsonb_array_elements(p_items) i
  left join private.billing_accounts a on a.customer_id = i ->> 'customer' and a.livemode = p_livemode
  left join private.subscriptions s on s.business_id = a.business_id
$$;

create function public.billing_finish_reconcile(p_error text, p_sweep_cursor text, p_sweep_done boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update private.billing_reconciliation set last_error = left(p_error, 60),
    last_finished_at = case when p_error is null then now() else last_finished_at end,
    sweep_cursor = p_sweep_cursor, swept_at = case when p_sweep_done then now() else swept_at end
    where id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Panel de plataforma
-- ---------------------------------------------------------------------------
create function private.platform_billing_json(p_business_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('livemode', a.livemode, 'remote_status', a.remote_status, 'subscription_id', s.external_subscription_id,
    'first_charge_at', case when a.remote_status = 'trialing' then a.first_charge_at end,
    'synced_at', a.synced_at, 'sync_error', a.sync_error, 'sync_error_at', a.sync_error_at,
    'checkout_open', a.checkout_open and a.checkout_expires_at > now(),
    'last_event', (select jsonb_build_object('type', e.type, 'status', e.status, 'code', e.code, 'at', e.received_at)
      from private.billing_events e where e.business_id = a.business_id order by e.received_at desc, e.event_id limit 1),
    'notices', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'at', n.created_at) order by n.id desc)
      from private.billing_notices n where n.business_id = a.business_id and n.resolved_at is null), '[]'::jsonb))
  from private.billing_accounts a left join private.subscriptions s on s.business_id = a.business_id where a.business_id = p_business_id
$$;

do $patch$
declare
  v_fn constant regprocedure := 'public.platform_get_business(uuid)';
  v_anchor constant text := $a$    'subscription', private.platform_subscription_json(v_b.id),$a$;
  v_def text := pg_catalog.pg_get_functiondef(v_fn);
begin
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise exception 'cobro: % no tiene la forma esperada; no se cambió nada', v_fn;
  end if;
  execute replace(v_def, v_anchor, v_anchor || E'\n    ''billing'', private.platform_billing_json(v_b.id),');
end $patch$;

/** Resumen para la portada del panel: qué necesita atención y cuándo corrió la conciliación. */
create function public.platform_billing_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.billing_overview', 300, 600);
  v_rec private.billing_reconciliation;
begin
  if v_guard is not null then return v_guard; end if;
  select * into v_rec from private.billing_reconciliation;
  return jsonb_build_object('ok', true, 'last_finished_at', v_rec.last_finished_at, 'last_error', v_rec.last_error,
    'accounts', (select count(*) from private.billing_accounts where private.billing_is_live(remote_status)),
    'attention', coalesce((select jsonb_agg(to_jsonb(t)) from (
      select b.id, b.name, a.sync_error, (select count(*) from private.billing_notices n where n.business_id = b.id and n.resolved_at is null) as notices
      from private.billing_accounts a join public.businesses b on b.id = a.business_id
      where a.sync_error is not null or exists (select 1 from private.billing_notices n where n.business_id = b.id and n.resolved_at is null)
      order by b.name, b.id limit 50) t), '[]'::jsonb),
    'orphans', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'external_id', o.external_id, 'at', o.created_at)) from (
      select * from private.billing_notices where business_id is null and resolved_at is null order by id desc limit 50) o), '[]'::jsonb));
end $$;

create function public.platform_authorize_billing_sync(p_business_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.billing_sync', 60, 3600);
begin
  if v_guard is not null then return v_guard; end if;
  if not exists (select 1 from private.billing_accounts where business_id = p_business_id and customer_id is not null) then
    return jsonb_build_object('ok', false, 'code', 'billing_none');
  end if;
  perform private.audit(null, 'platform.billing_sync', 'business', p_business_id::text, 'success');
  return jsonb_build_object('ok', true);
end $$;

create function public.platform_resolve_billing_notice(p_notice_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.billing_notice', 120, 3600);
  v_notice private.billing_notices;
begin
  if v_guard is not null then return v_guard; end if;
  update private.billing_notices set resolved_at = now(), resolved_by = auth.uid() where id = p_notice_id and resolved_at is null returning * into v_notice;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  perform private.audit(null, 'platform.billing_notice', 'business', v_notice.business_id::text, 'success', jsonb_build_object('kind', v_notice.kind));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 8. Permisos
-- ---------------------------------------------------------------------------
revoke all on function
  private.billing_is_live(text), private.checkout_trial_end(private.subscriptions), private.checkout_block(private.subscriptions, text),
  private.legal_version_ok(text), private.legal_accepted_at(uuid, uuid, text, text), private.protect_billed_business(), private.platform_billing_json(uuid),
  public.set_business_privacy(uuid, text, text, text), public.get_my_signup_eligibility(), public.accept_platform_terms(uuid, text, text),
  public.get_billing_status(uuid, text, text), public.authorize_billing(uuid, text, text, text),
  public.billing_begin_checkout(uuid, boolean, text, boolean), public.billing_set_customer(uuid, text),
  public.billing_record_checkout(uuid, integer, text), public.billing_close_checkout(uuid, integer), public.billing_begin_sync(uuid),
  public.billing_apply_sync(uuid, bigint, text, text, text, text, text, timestamptz, boolean, timestamptz, timestamptz, timestamptz),
  public.billing_fail_sync(uuid, bigint, text, text), public.billing_receive_event(text, text, boolean, text),
  public.billing_finish_event(text, text, text), public.billing_add_notice(uuid, text, text), public.billing_reconcile_batch(boolean, integer),
  public.billing_check_remote(boolean, jsonb), public.billing_finish_reconcile(text, text, boolean),
  public.platform_billing_overview(), public.platform_authorize_billing_sync(uuid), public.platform_resolve_billing_notice(bigint)
from public, anon, authenticated, service_role;

grant execute on function
  public.set_business_privacy(uuid, text, text, text), public.get_my_signup_eligibility(), public.accept_platform_terms(uuid, text, text),
  public.get_billing_status(uuid, text, text), public.authorize_billing(uuid, text, text, text),
  public.platform_billing_overview(), public.platform_authorize_billing_sync(uuid), public.platform_resolve_billing_notice(bigint)
to authenticated;

grant execute on function
  public.billing_begin_checkout(uuid, boolean, text, boolean), public.billing_set_customer(uuid, text),
  public.billing_record_checkout(uuid, integer, text), public.billing_close_checkout(uuid, integer), public.billing_begin_sync(uuid),
  public.billing_apply_sync(uuid, bigint, text, text, text, text, text, timestamptz, boolean, timestamptz, timestamptz, timestamptz),
  public.billing_fail_sync(uuid, bigint, text, text), public.billing_receive_event(text, text, boolean, text),
  public.billing_finish_event(text, text, text), public.billing_add_notice(uuid, text, text), public.billing_reconcile_batch(boolean, integer),
  public.billing_check_remote(boolean, jsonb), public.billing_finish_reconcile(text, text, boolean)
to service_role;

reset lock_timeout;
notify pgrst, 'reload schema';
