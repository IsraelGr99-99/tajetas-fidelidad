-- ADR-045: reparaciones de las 50 pruebas de QA (QA-01, 05, 06, 09, 17 y 19).
--
-- Qué hace
--   1. El segundo paso exige que la sesión siga viva: cerrar sesiones o quitar un dispositivo surte efecto de inmediato
--      y no al vencer el token (hasta una hora).
--   2. Teléfono perdido: el administrador de plataforma autoriza quitar el segundo paso de un dueño o administrador de
--      un negocio. La base autoriza y registra; el servidor lo ejecuta con la API de Auth y anota el resultado.
--   3. Página pública: agrega la regla vigente (sellos y recompensa).
--   4. Sucursales: no puede haber dos activas con el mismo nombre. Las repetidas que ya existan se quedan como están.
--   5. Cumpleaños: aviso «cumple este mes», solo de quien aceptó el texto nuevo. El día y el mes dejan de leerse por la API.
--   6. Límite de visitas: agrega desde cuándo se puede volver a sumar.
--   7. Panel: encuentra un negocio por el correo de su dueño.
--   8. Tarjeta: cada anulación dice qué movimiento anuló y de cuándo era (QA-15).
--
-- Orden: primero esta migración y después la app (docs/despliegue.md). No borra ni cambia filas existentes.
-- Reversión: docs/despliegue.md.

set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Segundo paso: además del token, la sesión
-- ---------------------------------------------------------------------------
-- El token dura hasta una hora aunque la sesión se cierre. Sin esta comprobación, uno robado antes de recuperar una
-- cuenta volvería a servir en cuanto la persona inscribiera su teléfono nuevo.
create or replace function private.mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
     and exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
     and exists (select 1 from auth.sessions s where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
                   and s.user_id = auth.uid() and s.aal = 'aal2' and (s.not_after is null or s.not_after > now()))
$$;

-- ---------------------------------------------------------------------------
-- 2. Teléfono perdido
-- ---------------------------------------------------------------------------
create table private.mfa_resets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses (id) on delete set null,
  staff_member_id uuid not null,
  -- Sin llave foránea: la constancia se conserva aunque se borre la cuenta.
  user_id uuid not null,
  requested_by uuid not null,
  reason text not null check (length(reason) between 5 and 300),
  -- `authorized` o `running` de hace rato: el servidor no alcanzó a anotar el resultado. Se repite.
  status text not null default 'authorized' check (status in ('authorized', 'running', 'done', 'failed')),
  -- Paso que falló: close_sessions, list_devices, remove_devices, not_configured, unknown.
  failed_step text check (failed_step ~ '^[a-z_]{1,40}$'),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index mfa_resets_member_idx on private.mfa_resets (staff_member_id, created_at desc);
create index mfa_resets_business_idx on private.mfa_resets (business_id);
comment on table private.mfa_resets is
  'Recuperaciones de acceso autorizadas por la plataforma (ADR-045). Solo la escriben platform_authorize_mfa_reset, mfa_reset_begin y mfa_reset_finish.';
alter table private.mfa_resets enable row level security;
revoke all on private.mfa_resets from public, anon, authenticated, service_role;

/** Dueños y administradores activos de un negocio, para comprobar con quién se habla. Nadie más del personal. */
create function public.platform_list_business_access(p_business_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.access_view', 300, 600);
begin
  if v_guard is not null then return v_guard; end if;
  if not exists (select 1 from public.businesses where id = p_business_id) then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  perform private.audit(null, 'platform.access_view', 'business', p_business_id::text, 'success');
  return jsonb_build_object('ok', true, 'people', coalesce((
    select jsonb_agg(jsonb_build_object(
      'staff_member_id', sm.id, 'display_name', sm.display_name, 'role', sm.role, 'email', u.email,
      'devices', (select count(*) from auth.mfa_factors f where f.user_id = sm.user_id and f.status = 'verified'),
      'blocked', case when sm.user_id = auth.uid() then 'self'
        when exists (select 1 from private.platform_admins a where a.user_id = sm.user_id and a.active) then 'platform_admin' end,
      'other_businesses', coalesce((select jsonb_agg(b.name order by b.name) from public.staff_members o join public.businesses b on b.id = o.business_id
        where o.user_id = sm.user_id and o.active and o.business_id <> p_business_id), '[]'::jsonb),
      'last_reset', (select jsonb_build_object('status', r.status, 'failed_step', r.failed_step, 'at', coalesce(r.finished_at, r.created_at))
        from private.mfa_resets r where r.staff_member_id = sm.id order by r.created_at desc limit 1)
    ) order by sm.role, sm.display_name, sm.id)
    from public.staff_members sm join auth.users u on u.id = sm.user_id
    where sm.business_id = p_business_id and sm.active and sm.role in ('owner', 'admin')), '[]'::jsonb));
end $$;

/** Quién puede recibirlo: dueño o administrador activo de ESE negocio que no administra la plataforma. */
create function private.mfa_reset_target(p_business_id uuid, p_staff_member_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select sm.user_id from public.staff_members sm
  where sm.id = p_staff_member_id and sm.business_id = p_business_id and sm.active and sm.role in ('owner', 'admin')
    and not exists (select 1 from private.platform_admins a where a.user_id = sm.user_id and a.active)
$$;

/**
 * Paso 1: autoriza y deja constancia. No quita nada. Repetirlo después de un fallo es válido, aunque la persona ya no
 * tenga dispositivos: pudo faltar cerrar sus sesiones.
 */
create function public.platform_authorize_mfa_reset(p_business_id uuid, p_staff_member_id uuid, p_reason text, p_identity_checked boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.mfa_reset', 10, 3600);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_user uuid;
  v_error text;
  v_id uuid;
begin
  if v_guard is not null then return v_guard; end if;
  select user_id into v_user from public.staff_members
    where id = p_staff_member_id and business_id = p_business_id and active and role in ('owner', 'admin');
  if v_user is null then v_error := 'not_found';
  elsif v_user = auth.uid() then v_error := 'cannot_reset_self';
  elsif private.mfa_reset_target(p_business_id, p_staff_member_id) is null then v_error := 'target_is_platform_admin';
  elsif not private.is_plain_text(v_reason, 5, 300) then v_error := 'invalid_request';
  elsif p_identity_checked is not true then v_error := 'identity_not_confirmed';
  elsif not private.rate_limit_allow('mfa_reset_target:' || v_user, 5, 86400) then v_error := 'rate_limited';
  end if;
  if v_error is not null then
    return private.reject(null, 'platform.mfa_reset', v_error, 'staff_member', p_staff_member_id::text, jsonb_build_object('business_id', p_business_id)) - 'business_id';
  end if;
  insert into private.mfa_resets (business_id, staff_member_id, user_id, requested_by, reason)
  values (p_business_id, p_staff_member_id, v_user, auth.uid(), v_reason) returning id into v_id;
  -- Sin negocio, como el resto de la bitácora de la plataforma: el motivo no lo lee su personal.
  perform private.audit(null, 'platform.mfa_reset', 'staff_member', p_staff_member_id::text, 'success',
    jsonb_build_object('step', 'authorized', 'reset_id', v_id, 'business_id', p_business_id, 'reason', v_reason, 'identity_checked', true));
  return jsonb_build_object('ok', true, 'reset_id', v_id);
end $$;

/** Paso 2 (solo el servidor): canjea la autorización, una vez y en 10 minutos, por la persona afectada. */
create function public.mfa_reset_begin(p_reset_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reset private.mfa_resets;
begin
  update private.mfa_resets r set status = 'running'
    where r.id = p_reset_id and r.status = 'authorized' and r.created_at > now() - interval '10 minutes'
      and private.mfa_reset_target(r.business_id, r.staff_member_id) = r.user_id
    returning * into v_reset;
  if not found then return jsonb_build_object('ok', false, 'code', 'invalid_state'); end if;
  return jsonb_build_object('ok', true, 'user_id', v_reset.user_id);
end $$;

/** Paso 3 (solo el servidor): resultado. El negocio ve en su bitácora que se hizo, sin el motivo. */
create function public.mfa_reset_finish(p_reset_id uuid, p_failed_step text, p_devices integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reset private.mfa_resets;
  v_step text := case when p_failed_step is null or p_failed_step ~ '^[a-z_]{1,40}$' then p_failed_step else 'unknown' end;
begin
  update private.mfa_resets set status = case when v_step is null then 'done' else 'failed' end, failed_step = v_step, finished_at = now()
    where id = p_reset_id and status in ('authorized', 'running') returning * into v_reset;
  if not found then return jsonb_build_object('ok', false, 'code', 'invalid_state'); end if;
  perform private.audit(null, 'platform.mfa_reset', 'staff_member', v_reset.staff_member_id::text, case when v_step is null then 'success' else 'error' end,
    jsonb_strip_nulls(jsonb_build_object('step', 'finished', 'reset_id', v_reset.id, 'business_id', v_reset.business_id,
      'requested_by', v_reset.requested_by, 'failed_step', v_step, 'devices_removed', p_devices)));
  if v_step is null and v_reset.business_id is not null then
    perform private.audit(v_reset.business_id, 'platform.mfa_reset', 'staff_member', v_reset.staff_member_id::text, 'success');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Regla vigente en la página pública
-- ---------------------------------------------------------------------------
/** Lo mismo que promete la tarjeta: sellos y recompensa. Nulo si no hay programa activo o está en pausa. */
create function private.public_rule(p_business_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('stamps_required', cv.stamps_required, 'reward_description', cv.reward_description)
  from private.current_campaign_version(p_business_id) cv
  where cv.id is not null and private.program_state(p_business_id) = 'open'
$$;

-- ---------------------------------------------------------------------------
-- 4. Sucursales
-- ---------------------------------------------------------------------------
/** Sin mayúsculas, acentos ni espacios de más. */
create function private.branch_name_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(regexp_replace(normalize(replace(coalesce(p_name, ''), chr(160), ' '), nfd), '[\u0300-\u036f]', '', 'g')), '\s+', ' ', 'g'))
$$;

/**
 * ¿Guardar esto dejaría dos sucursales activas con el mismo nombre? El candado por negocio hace que dos personas a la vez
 * pasen de una en una. Una sucursal que ya estaba repetida se puede seguir editando mientras no cambie de nombre.
 */
create function private.branch_name_taken(p_business_id uuid, p_branch_id uuid, p_name text, p_active boolean) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_key text := private.branch_name_key(p_name);
begin
  if not coalesce(p_active, true) then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('branch:' || p_business_id, 0));
  if exists (select 1 from public.branches where id = p_branch_id and business_id = p_business_id and active and private.branch_name_key(name) = v_key) then
    return false;
  end if;
  return exists (select 1 from public.branches where business_id = p_business_id and active and id is distinct from p_branch_id
    and private.branch_name_key(name) = v_key);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Cumpleaños
-- ---------------------------------------------------------------------------
-- El texto de 2026-10-26 no decía que el personal lo vería. Se sigue aceptando para la app anterior, pero no se muestra.
create function private.birthday_version_ok(p_version text) returns boolean
language sql immutable set search_path = '' as $$ select coalesce(p_version in ('2026-10-26', '2026-12-31'), false) $$;

/** Lo único que ve el personal. Falso también para quien no autorizó: no se distingue de quien cumple otro mes. */
create function private.birthday_this_month(p_customer public.customers) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_customer.status = 'active' and p_customer.birthday_offer_consented_at is not null
    and p_customer.birthday_offer_consent_version = '2026-12-31'
    and p_customer.birth_month = extract(month from now() at time zone 'America/Mexico_City'), false)
$$;

create function public.list_birthday_customers(p_business_id uuid, p_limit integer default 20, p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  if not private.is_admin(p_business_id) then return private.reject(p_business_id, 'customer.birthday_list', 'forbidden'); end if;
  if not private.rate_limit_allow('customer_birthdays:' || auth.uid(), 120, 600) then
    return private.reject(p_business_id, 'customer.birthday_list', 'rate_limited');
  end if;
  perform private.audit(p_business_id, 'customer.birthday_list', null, null, 'success', jsonb_build_object('offset', v_offset));
  -- Sin fecha ni orden por fecha: el orden también la revelaría.
  return (with quienes as materialized (
    select c.id, c.public_serial, c.created_at, c.last_earn_at, c.stamps_balance, c.rewards_balance, cu.display_name
    from public.customers cu join public.loyalty_cards c on c.customer_id = cu.id
    where cu.business_id = p_business_id and private.birthday_this_month(cu)
  ) select jsonb_build_object('ok', true, 'total', (select count(*) from quienes), 'customers', coalesce((
    select jsonb_agg(to_jsonb(p) order by p.created_at desc, p.id)
    from (select * from quienes order by created_at desc, id limit v_limit offset v_offset) p), '[]'::jsonb)));
end $$;

-- Con su sesión, dueños y administradores leían cualquier columna de sus clientes por la API, también el día y el mes.
-- El cliente lee su propia fecha con `get_my_birthday_offer`.
do $columnas$
begin
  execute 'revoke select on public.customers from authenticated';
  execute (select 'grant select (' || string_agg(quote_ident(column_name), ', ' order by ordinal_position) || ') on public.customers to authenticated'
    from information_schema.columns where table_schema = 'public' and table_name = 'customers'
      and column_name not in ('birth_month', 'birth_day', 'birthday_offer_consented_at', 'birthday_offer_consent_version'));
end $columnas$;

-- ---------------------------------------------------------------------------
-- 6. Desde cuándo se puede volver a sumar
-- ---------------------------------------------------------------------------
/** Agrega `available_at` y `available_in_seconds` cuando está bloqueada. Informa a la barra; decide `add_stamp`. */
create or replace function private.earn_limit(p_card public.loyalty_cards, p_cv public.campaign_versions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'max_per_day', p_cv.max_earns_per_day,
    'earned_today', t.earned_today,
    'blocked', l.blocked,
    'retry_after_seconds', greatest(0, ceil(extract(epoch from (l.wait_until - now()))))::integer
  ) || case when l.blocked is null then '{}'::jsonb else jsonb_build_object(
    'available_at', a.available_at, 'available_in_seconds', greatest(0, ceil(extract(epoch from (a.available_at - now()))))::integer) end
  from (
    select b.timezone, p_card.last_earn_at + make_interval(secs => p_cv.min_seconds_between_earns) as wait_until,
      (select count(*)::integer from public.ledger_events e where e.card_id = p_card.id and e.event_type = 'earn'
        and (e.occurred_at at time zone b.timezone)::date = (now() at time zone b.timezone)::date) as earned_today
    from public.businesses b where b.id = p_card.business_id
  ) t
  cross join lateral (select t.wait_until, case
    when t.wait_until > now() then 'too_soon'
    when t.earned_today >= p_cv.max_earns_per_day then 'daily_limit' end as blocked) l
  -- Con el máximo del día cumplido, esperar unos minutos no basta: es hasta el día siguiente.
  cross join lateral (select case when t.earned_today >= p_cv.max_earns_per_day
    then greatest(l.wait_until, ((now() at time zone t.timezone)::date + 1)::timestamp at time zone t.timezone)
    else l.wait_until end as available_at) a
  where p_cv.id is not null
$$;

-- ---------------------------------------------------------------------------
-- 7. Buscar por correo del dueño
-- ---------------------------------------------------------------------------
/** Correo completo o su principio, siempre con arroba y al menos 3 caracteres antes. */
create function private.businesses_by_owner_email(p_search text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select x.business_id from (select lower(btrim(left(p_search, 120))) as q) s
  cross join lateral (
    select sm.business_id, lower(u.email) as email from public.staff_members sm join auth.users u on u.id = sm.user_id where sm.role = 'owner' and sm.active
    union all
    select i.business_id, i.email from public.staff_invitations i where i.role = 'owner' and i.accepted_at is null and i.revoked_at is null
  ) x
  where position('@' in s.q) > 3 and left(x.email, length(s.q)) = s.q
$$;

-- ---------------------------------------------------------------------------
-- 8. Cambios en funciones vigentes
-- ---------------------------------------------------------------------------
-- Mismo método que 20270104100000: cada ancla debe aparecer exactamente una vez; si no, no se cambia nada.
-- Los permisos de cada función se conservan.
do $patch$
declare
  r record;
  v_def text;
begin
  for r in
    select * from (values
    ('public.get_public_business(text)',
     $a$        'program', private.program_state(b.id),$a$,
     $a$@@
        'rule', private.public_rule(b.id),$a$),
    ('public.upsert_branch(uuid,uuid,text,text,text,boolean)',
     '    if p_branch_id is null then',
     $a$    if private.branch_name_taken(p_business_id, p_branch_id, p_name, p_active) then
      return private.reject(p_business_id, 'branch.upsert', 'duplicate_name');
    end if;
@@$a$),
    ('public.set_my_birthday_offer(text,integer,integer,boolean,text)',
     $a$p_consent_version <> '2026-10-26'$a$, 'not private.birthday_version_ok(p_consent_version)'),
    ('public.enroll_customer_with_birthday(text,text,text,integer,integer,boolean,text)',
     $a$p_birthday_consent_version <> '2026-10-26'$a$, 'not private.birthday_version_ok(p_birthday_consent_version)'),
    ('public.get_my_birthday_offer(text)',
     $a$    'month', v_customer.birth_month,$a$,
     $a$    'needs_renewal', v_customer.birthday_offer_consented_at is not null and v_customer.birthday_offer_consent_version <> '2026-12-31',
@@$a$),
    -- El original se busca en la misma tarjeta. Sin motivo ni personal: eso es interno del negocio.
    ('public.get_my_card(text)',
     $a$               e.reward_value_cap_cents
        from public.ledger_events e$a$,
     $a$               e.reward_value_cap_cents, o.event_type as reversed_type, o.occurred_at as reversed_at
        from public.ledger_events e
        left join public.ledger_events o on e.event_type = 'reverse' and o.id = e.related_event_id and o.card_id = e.card_id$a$),
    ('public.staff_claim_card(uuid,text,text)',
     $a$    'earn_limit', private.earn_limit(v_card, v_cv)$a$,
     $a$@@,
    'birthday_this_month', private.birthday_this_month(v_customer)$a$),
    ('public.platform_list_businesses(text,integer,integer,text)',
     '    where (coalesce(v_q, '''') = '''' or position(v_q in private.search_key(b.name)) > 0 or position(v_q in b.slug) > 0)',
     '    where (coalesce(v_q, '''') = '''' or position(v_q in private.search_key(b.name)) > 0 or position(v_q in b.slug) > 0
        or b.id in (select private.businesses_by_owner_email(p_search)))')
    ) as t (fn, anchor, body)
  loop
    v_def := pg_catalog.pg_get_functiondef(r.fn::pg_catalog.regprocedure);
    if (length(v_def) - length(replace(v_def, r.anchor, ''))) / length(r.anchor) <> 1 then
      raise exception 'reparaciones_qa: % no tiene la forma esperada; no se cambió nada', r.fn;
    end if;
    execute replace(v_def, r.anchor, replace(r.body, '@@', r.anchor));
  end loop;
end $patch$;

-- ---------------------------------------------------------------------------
-- 9. Permisos
-- ---------------------------------------------------------------------------
revoke all on function
  private.mfa_reset_target(uuid, uuid), private.public_rule(uuid), private.branch_name_key(text), private.branch_name_taken(uuid, uuid, text, boolean),
  private.birthday_version_ok(text), private.birthday_this_month(public.customers), private.businesses_by_owner_email(text),
  public.platform_list_business_access(uuid), public.platform_authorize_mfa_reset(uuid, uuid, text, boolean),
  public.mfa_reset_begin(uuid), public.mfa_reset_finish(uuid, text, integer), public.list_birthday_customers(uuid, integer, integer)
from public, anon, authenticated, service_role;
grant execute on function
  public.platform_list_business_access(uuid), public.platform_authorize_mfa_reset(uuid, uuid, text, boolean),
  public.list_birthday_customers(uuid, integer, integer)
to authenticated;
grant execute on function public.mfa_reset_begin(uuid), public.mfa_reset_finish(uuid, text, integer) to service_role;

reset lock_timeout;
notify pgrst, 'reload schema';
