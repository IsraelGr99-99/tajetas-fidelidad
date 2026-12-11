-- Café Nómada / Fidelidad
-- Operaciones transaccionales del ledger. Todas las escrituras del cliente
-- autenticado deben pasar por estas funciones SECURITY DEFINER.

create schema if not exists private;
revoke all on schema private from public;

alter table public.ledger_events
  add column request_fingerprint text,
  add column reversal_of_event_id uuid references public.ledger_events(id) on delete restrict;

-- La reversión es otro evento append-only que compensa al evento original.
-- No se cambia el evento original y no se permite revertir una reversión.
alter table public.ledger_events
  add constraint ledger_events_event_shape_check check (
    (event_type = 'earn' and stamps_delta > 0 and reversal_of_event_id is null)
    or (event_type = 'redeem' and stamps_delta < 0 and reversal_of_event_id is null)
    or (event_type = 'reverse' and stamps_delta <> 0 and reversal_of_event_id is not null)
    or (event_type = 'manual_adjustment' and stamps_delta <> 0 and reversal_of_event_id is null)
  );

alter table public.ledger_events
  add constraint ledger_events_idempotency_key_length_check
  check (char_length(btrim(idempotency_key)) between 1 and 128);

create index ledger_events_customer_id_idx
  on public.ledger_events(customer_id);

create unique index ledger_events_one_reversal_per_event_idx
  on public.ledger_events(reversal_of_event_id)
  where event_type = 'reverse';

create or replace function private.ledger_request_fingerprint(payload jsonb)
returns text
language sql
immutable
strict
set search_path = pg_catalog
as $$
  select md5(payload::text);
$$;

create or replace function private.ledger_event_fingerprint(event_row public.ledger_events)
returns text
language sql
immutable
strict
set search_path = public, pg_catalog
as $$
  select private.ledger_request_fingerprint(
    jsonb_build_object(
      'event_type', event_row.event_type::text,
      'business_id', event_row.business_id,
      'branch_id', event_row.branch_id,
      'customer_id', event_row.customer_id,
      'campaign_version_id', event_row.campaign_version_id,
      'stamps_delta', event_row.stamps_delta,
      'purchase_reference_hash', event_row.purchase_reference_hash,
      'reversal_of_event_id', event_row.reversal_of_event_id,
      'reason', event_row.reason
    )
  );
$$;

-- Rellena la huella de filas que pudieran existir antes de esta migración,
-- para que la nueva garantía de idempotencia sea aplicable sin borrar datos.
update public.ledger_events
set request_fingerprint = private.ledger_event_fingerprint(ledger_events)
where request_fingerprint is null;

alter table public.ledger_events
  alter column request_fingerprint set not null;

create or replace function private.assert_ledger_actor(
  target_business_id uuid,
  target_branch_id uuid,
  admin_only boolean default false
)
returns public.membership_role
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  actor_role public.membership_role;
begin
  -- service_role representa procesos backend confiables y no necesariamente
  -- trae un sub/user id en el JWT. La sucursal se valida para ambos caminos.
  if auth.role() <> 'service_role' and auth.uid() is null then
    raise exception using
      errcode = 'P0001',
      message = 'authenticated actor required';
  end if;

  if not exists (
    select 1
    from public.branches b
    where b.id = target_branch_id
      and b.business_id = target_business_id
      and b.active
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'branch is not active or does not belong to business';
  end if;

  if auth.role() = 'service_role' then
    return 'owner';
  end if;

  select bm.role
  into actor_role
  from public.business_memberships bm
  where bm.user_id = auth.uid()
    and bm.business_id = target_business_id
    and bm.active;

  if actor_role is null then
    raise exception using
      errcode = 'P0001',
      message = 'actor is not an active business member';
  end if;

  if actor_role = 'staff'
     and not exists (
       select 1
       from public.branch_memberships bm
       where bm.user_id = auth.uid()
         and bm.branch_id = target_branch_id
     ) then
    raise exception using
      errcode = 'P0001',
      message = 'staff actor is not assigned to branch';
  end if;

  if admin_only and actor_role not in ('owner', 'manager') then
    raise exception using
      errcode = 'P0001',
      message = 'manager or owner role required';
  end if;

  return actor_role;
end;
$$;

create or replace function private.lock_ledger_idempotency(
  target_business_id uuid,
  target_idempotency_key text
)
returns void
language sql
volatile
set search_path = pg_catalog
as $$
  select pg_advisory_xact_lock(
    hashtextextended(target_business_id::text || ':' || target_idempotency_key, 0)
  );
$$;

create or replace function private.ledger_balance(target_customer_id uuid)
returns bigint
language sql
stable
set search_path = public, pg_catalog
as $$
  select coalesce(sum(le.stamps_delta) filter (where le.status = 'accepted'), 0)::bigint
  from public.ledger_events le
  where le.customer_id = target_customer_id;
$$;

create or replace function public.earn(
  p_business_id uuid,
  p_branch_id uuid,
  p_customer_id uuid,
  p_campaign_version_id uuid,
  p_idempotency_key text,
  p_purchase_reference_hash text default null
)
returns public.ledger_events
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  actor_role public.membership_role;
  existing_event public.ledger_events;
  created_event public.ledger_events;
  campaign public.campaign_versions;
  request_fingerprint text;
  normalized_key text := nullif(btrim(p_idempotency_key), '');
  normalized_purchase_hash text := nullif(btrim(p_purchase_reference_hash), '');
  balance_before bigint;
  actor_source text;
  operation_time timestamptz := clock_timestamp();
begin
  if normalized_key is null or char_length(normalized_key) > 128 then
    raise exception using errcode = 'P0001', message = 'idempotency key must contain 1 to 128 characters';
  end if;

  actor_role := private.assert_ledger_actor(p_business_id, p_branch_id);
  actor_source := case
    when auth.role() = 'service_role' then 'system'
    when actor_role = 'staff' then 'employee'
    else 'admin'
  end;
  perform private.lock_ledger_idempotency(p_business_id, normalized_key);

  select * into campaign
  from public.campaign_versions
  where id = p_campaign_version_id
    and business_id = p_business_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'campaign version does not belong to business';
  end if;

  request_fingerprint := private.ledger_request_fingerprint(
    jsonb_build_object(
      'event_type', 'earn',
      'business_id', p_business_id,
      'branch_id', p_branch_id,
      'customer_id', p_customer_id,
      'campaign_version_id', p_campaign_version_id,
      'stamps_delta', 1,
      'purchase_reference_hash', normalized_purchase_hash,
      'reversal_of_event_id', null,
      'reason', null
    )
  );

  select * into existing_event
  from public.ledger_events
  where business_id = p_business_id and idempotency_key = normalized_key
  for update;
  if found then
    if existing_event.request_fingerprint <> request_fingerprint then
      raise exception using
        errcode = 'P0001',
        message = 'idempotency key was already used with a different request';
    end if;
    return existing_event;
  end if;

  perform 1
  from public.customers
  where id = p_customer_id and business_id = p_business_id
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'customer does not belong to business';
  end if;

  if campaign.starts_at > operation_time
     or (campaign.ends_at is not null and campaign.ends_at <= operation_time) then
    raise exception using errcode = 'P0001', message = 'campaign version is not active';
  end if;

  balance_before := private.ledger_balance(p_customer_id);

  insert into public.ledger_events (
    business_id, branch_id, customer_id, actor_user_id, campaign_version_id,
    event_type, status, stamps_delta, purchase_reference_hash,
    idempotency_key, source, reason, validation, request_fingerprint
  )
  values (
    p_business_id, p_branch_id, p_customer_id, auth.uid(), p_campaign_version_id,
    'earn', 'accepted', 1, normalized_purchase_hash,
    normalized_key, actor_source, null,
    jsonb_build_object(
      'balance_before', balance_before,
      'balance_after', balance_before + 1,
      'campaign_stamps_required', campaign.stamps_required
    ), request_fingerprint
  )
  returning * into created_event;

  return created_event;
end;
$$;

create or replace function public.redeem(
  p_business_id uuid,
  p_branch_id uuid,
  p_customer_id uuid,
  p_campaign_version_id uuid,
  p_idempotency_key text
)
returns public.ledger_events
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  actor_role public.membership_role;
  existing_event public.ledger_events;
  created_event public.ledger_events;
  campaign public.campaign_versions;
  request_fingerprint text;
  normalized_key text := nullif(btrim(p_idempotency_key), '');
  balance_before bigint;
  actor_source text;
  redemption_delta integer;
  operation_time timestamptz := clock_timestamp();
begin
  if normalized_key is null or char_length(normalized_key) > 128 then
    raise exception using errcode = 'P0001', message = 'idempotency key must contain 1 to 128 characters';
  end if;

  actor_role := private.assert_ledger_actor(p_business_id, p_branch_id);
  actor_source := case
    when auth.role() = 'service_role' then 'system'
    when actor_role = 'staff' then 'employee'
    else 'admin'
  end;
  perform private.lock_ledger_idempotency(p_business_id, normalized_key);

  select * into campaign
  from public.campaign_versions
  where id = p_campaign_version_id
    and business_id = p_business_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'campaign version does not belong to business';
  end if;

  redemption_delta := -campaign.stamps_required;
  request_fingerprint := private.ledger_request_fingerprint(
    jsonb_build_object(
      'event_type', 'redeem',
      'business_id', p_business_id,
      'branch_id', p_branch_id,
      'customer_id', p_customer_id,
      'campaign_version_id', p_campaign_version_id,
      'stamps_delta', redemption_delta,
      'purchase_reference_hash', null,
      'reversal_of_event_id', null,
      'reason', null
    )
  );

  select * into existing_event
  from public.ledger_events
  where business_id = p_business_id and idempotency_key = normalized_key
  for update;
  if found then
    if existing_event.request_fingerprint <> request_fingerprint then
      raise exception using
        errcode = 'P0001',
        message = 'idempotency key was already used with a different request';
    end if;
    return existing_event;
  end if;

  perform 1
  from public.customers
  where id = p_customer_id and business_id = p_business_id
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'customer does not belong to business';
  end if;

  if campaign.starts_at > operation_time
     or (campaign.ends_at is not null and campaign.ends_at <= operation_time) then
    raise exception using errcode = 'P0001', message = 'campaign version is not active';
  end if;

  balance_before := private.ledger_balance(p_customer_id);
  if balance_before < campaign.stamps_required then
    raise exception using
      errcode = 'P0001',
      message = 'insufficient stamps for redemption',
      detail = format('balance=%s required=%s', balance_before, campaign.stamps_required);
  end if;

  insert into public.ledger_events (
    business_id, branch_id, customer_id, actor_user_id, campaign_version_id,
    event_type, status, stamps_delta, idempotency_key, source,
    reason, validation, request_fingerprint
  )
  values (
    p_business_id, p_branch_id, p_customer_id, auth.uid(), p_campaign_version_id,
    'redeem', 'accepted', redemption_delta, normalized_key, actor_source,
    null,
    jsonb_build_object(
      'balance_before', balance_before,
      'balance_after', balance_before + redemption_delta,
      'stamps_required', campaign.stamps_required
    ), request_fingerprint
  )
  returning * into created_event;

  return created_event;
end;
$$;

create or replace function public.reverse(
  p_business_id uuid,
  p_event_id uuid,
  p_idempotency_key text,
  p_reason text
)
returns public.ledger_events
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  actor_role public.membership_role;
  original_event public.ledger_events;
  existing_event public.ledger_events;
  prior_reversal public.ledger_events;
  created_event public.ledger_events;
  request_fingerprint text;
  normalized_key text := nullif(btrim(p_idempotency_key), '');
  normalized_reason text := nullif(btrim(p_reason), '');
  balance_before bigint;
  reversal_delta integer;
begin
  if normalized_key is null or char_length(normalized_key) > 128 then
    raise exception using errcode = 'P0001', message = 'idempotency key must contain 1 to 128 characters';
  end if;
  if normalized_reason is null then
    raise exception using errcode = 'P0001', message = 'reverse reason is required';
  end if;

  select * into original_event
  from public.ledger_events
  where id = p_event_id and business_id = p_business_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'event to reverse does not belong to business';
  end if;
  if original_event.event_type = 'reverse' then
    raise exception using errcode = 'P0001', message = 'a reversal cannot be reversed';
  end if;
  if original_event.status <> 'accepted' then
    raise exception using errcode = 'P0001', message = 'only accepted events can be reversed';
  end if;

  actor_role := private.assert_ledger_actor(p_business_id, original_event.branch_id, true);
  perform private.lock_ledger_idempotency(p_business_id, normalized_key);

  request_fingerprint := private.ledger_request_fingerprint(
    jsonb_build_object(
      'event_type', 'reverse',
      'business_id', p_business_id,
      'branch_id', original_event.branch_id,
      'customer_id', original_event.customer_id,
      'campaign_version_id', original_event.campaign_version_id,
      'stamps_delta', -original_event.stamps_delta,
      'purchase_reference_hash', null,
      'reversal_of_event_id', p_event_id,
      'reason', normalized_reason
    )
  );

  select * into existing_event
  from public.ledger_events
  where business_id = p_business_id and idempotency_key = normalized_key
  for update;
  if found then
    if existing_event.request_fingerprint <> request_fingerprint then
      raise exception using
        errcode = 'P0001',
        message = 'idempotency key was already used with a different request';
    end if;
    return existing_event;
  end if;

  perform 1
  from public.customers
  where id = original_event.customer_id and business_id = p_business_id
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'customer does not belong to business';
  end if;

  select * into prior_reversal
  from public.ledger_events
  where reversal_of_event_id = p_event_id
    and event_type = 'reverse';
  if found then
    raise exception using
      errcode = 'P0001',
      message = 'event has already been reversed';
  end if;

  reversal_delta := -original_event.stamps_delta;
  balance_before := private.ledger_balance(original_event.customer_id);
  if balance_before + reversal_delta < 0 then
    raise exception using
      errcode = 'P0001',
      message = 'reversal would make customer balance negative';
  end if;

  insert into public.ledger_events (
    business_id, branch_id, customer_id, actor_user_id, campaign_version_id,
    event_type, status, stamps_delta, idempotency_key, source, reason,
    validation, request_fingerprint, reversal_of_event_id
  )
  values (
    p_business_id, original_event.branch_id, original_event.customer_id,
    auth.uid(), original_event.campaign_version_id,
    'reverse', 'accepted', reversal_delta, normalized_key,
    case when auth.role() = 'service_role' then 'system' else 'admin' end,
    normalized_reason,
    jsonb_build_object(
      'balance_before', balance_before,
      'balance_after', balance_before + reversal_delta,
      'reversed_event_id', p_event_id
    ), request_fingerprint, p_event_id
  )
  returning * into created_event;

  return created_event;
end;
$$;

create or replace function public.manual_adjustment(
  p_business_id uuid,
  p_branch_id uuid,
  p_customer_id uuid,
  p_stamps_delta integer,
  p_idempotency_key text,
  p_reason text
)
returns public.ledger_events
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  actor_role public.membership_role;
  existing_event public.ledger_events;
  created_event public.ledger_events;
  request_fingerprint text;
  normalized_key text := nullif(btrim(p_idempotency_key), '');
  normalized_reason text := nullif(btrim(p_reason), '');
  balance_before bigint;
begin
  if normalized_key is null or char_length(normalized_key) > 128 then
    raise exception using errcode = 'P0001', message = 'idempotency key must contain 1 to 128 characters';
  end if;
  if p_stamps_delta is null
     or p_stamps_delta = 0
     or p_stamps_delta not between -100 and 100 then
    raise exception using errcode = 'P0001', message = 'manual adjustment must be between -100 and 100, excluding zero';
  end if;
  if normalized_reason is null then
    raise exception using errcode = 'P0001', message = 'manual adjustment reason is required';
  end if;

  actor_role := private.assert_ledger_actor(p_business_id, p_branch_id, true);
  perform private.lock_ledger_idempotency(p_business_id, normalized_key);

  request_fingerprint := private.ledger_request_fingerprint(
    jsonb_build_object(
      'event_type', 'manual_adjustment',
      'business_id', p_business_id,
      'branch_id', p_branch_id,
      'customer_id', p_customer_id,
      'campaign_version_id', null,
      'stamps_delta', p_stamps_delta,
      'purchase_reference_hash', null,
      'reversal_of_event_id', null,
      'reason', normalized_reason
    )
  );

  select * into existing_event
  from public.ledger_events
  where business_id = p_business_id and idempotency_key = normalized_key
  for update;
  if found then
    if existing_event.request_fingerprint <> request_fingerprint then
      raise exception using
        errcode = 'P0001',
        message = 'idempotency key was already used with a different request';
    end if;
    return existing_event;
  end if;

  perform 1
  from public.customers
  where id = p_customer_id and business_id = p_business_id
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'customer does not belong to business';
  end if;

  balance_before := private.ledger_balance(p_customer_id);
  if balance_before + p_stamps_delta < 0 then
    raise exception using
      errcode = 'P0001',
      message = 'manual adjustment would make customer balance negative';
  end if;

  insert into public.ledger_events (
    business_id, branch_id, customer_id, actor_user_id,
    event_type, status, stamps_delta, idempotency_key, source, reason,
    validation, request_fingerprint
  )
  values (
    p_business_id, p_branch_id, p_customer_id, auth.uid(),
    'manual_adjustment', 'accepted', p_stamps_delta, normalized_key,
    case when auth.role() = 'service_role' then 'system' else 'admin' end,
    normalized_reason,
    jsonb_build_object(
      'balance_before', balance_before,
      'balance_after', balance_before + p_stamps_delta
    ), request_fingerprint
  )
  returning * into created_event;

  return created_event;
end;
$$;

revoke all on function public.earn(uuid, uuid, uuid, uuid, text, text) from public;
revoke all on function public.redeem(uuid, uuid, uuid, uuid, text) from public;
revoke all on function public.reverse(uuid, uuid, text, text) from public;
revoke all on function public.manual_adjustment(uuid, uuid, uuid, integer, text, text) from public;

grant execute on function public.earn(uuid, uuid, uuid, uuid, text, text) to authenticated, service_role;
grant execute on function public.redeem(uuid, uuid, uuid, uuid, text) to authenticated, service_role;
grant execute on function public.reverse(uuid, uuid, text, text) to authenticated, service_role;
grant execute on function public.manual_adjustment(uuid, uuid, uuid, integer, text, text) to authenticated, service_role;

comment on column public.ledger_events.request_fingerprint is
  'Canonical request hash used to reject reuse of an idempotency key with a different payload.';
comment on column public.ledger_events.reversal_of_event_id is
  'Original accepted event compensated by this append-only reverse event.';
