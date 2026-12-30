-- =====================================================================
-- Recompensas ganadas y sellos visibles (ADR-040).
-- Antes, cliente y personal veían la recompensa de la regla vigente aunque la
-- tarjeta tuviera otra ganada con una versión anterior, y la barra anunciaba
-- siempre un sello. Aquí solo se agregan datos a las respuestas:
--  - ninguna firma ni permiso cambia; los campos anteriores se conservan;
--  - no se modifica `record_earn`, `redeem_reward` ni `issue_rewards`;
--  - no se toca el ledger, los saldos ni las llaves de idempotencia.
-- =====================================================================

-- Recompensas sin canjear, en el orden en que se descuentan. Es la misma consulta que
-- tenía `next_available_reward`, sin el límite: lo que se muestra y lo que se canjea
-- salen de una sola definición.
create function private.pending_rewards(p_card_id uuid)
returns setof public.ledger_events
language sql
stable
security definer
set search_path = ''
as $$
  select r.*
  from public.ledger_events r
  where r.card_id = p_card_id
    and r.event_type = 'reward_issued'
    and not exists (select 1 from public.ledger_events x where x.related_event_id = r.id and x.event_type = 'reverse')
    and not exists (
      select 1 from public.ledger_events d
      where d.related_event_id = r.id and d.event_type = 'redeem'
        and not exists (select 1 from public.ledger_events z where z.related_event_id = d.id and z.event_type = 'reverse')
    )
  order by r.occurred_at, r.id
$$;

create or replace function private.next_available_reward(p_card_id uuid)
returns public.ledger_events
language sql
stable
security definer
set search_path = ''
as $$
  select r.* from private.pending_rewards(p_card_id) r order by r.occurred_at, r.id limit 1
$$;

-- Texto de la versión con que se ganó cada recompensa. Sin identificadores internos.
create function private.pending_rewards_json(p_card_id uuid, p_limit integer default 20)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('reward_description', cv.reward_description, 'earned_at', r.occurred_at)
    order by r.occurred_at, r.id), '[]'::jsonb)
  from (select p.* from private.pending_rewards(p_card_id) p order by p.occurred_at, p.id limit p_limit) r
  join public.campaign_versions cv on cv.id = r.campaign_version_id
$$;

-- Qué pasaría al acreditar 1, 2… productos elegibles con la regla dada. Repite la cuenta de
-- `record_earn` (el menor entre productos y sellos por compra) y de `issue_rewards` (una
-- recompensa como máximo; el sobrante se queda en la tarjeta). Es informativo: decide `record_earn`.
create function private.earn_preview(p_balance integer, p_cv public.campaign_versions)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'stamps_added', n,
    'reward_issued', p_balance + n >= p_cv.stamps_required,
    'stamps_balance', p_balance + n - case when p_balance + n >= p_cv.stamps_required then p_cv.stamps_required else 0 end
  ) order by n), '[]'::jsonb)
  from generate_series(1, p_cv.stamps_per_purchase) n
$$;

-- Límites de frecuencia, con los mismos criterios de `record_earn`. También informativo.
create function private.earn_limit(p_card public.loyalty_cards, p_cv public.campaign_versions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'max_per_day', p_cv.max_earns_per_day,
    'earned_today', t.earned_today,
    'blocked', case
      when p_card.last_earn_at + make_interval(secs => p_cv.min_seconds_between_earns) > now() then 'too_soon'
      when t.earned_today >= p_cv.max_earns_per_day then 'daily_limit' end,
    'retry_after_seconds', greatest(0, ceil(extract(epoch from
      (p_card.last_earn_at + make_interval(secs => p_cv.min_seconds_between_earns) - now()))))::integer
  )
  from (
    select count(*)::integer as earned_today
    from public.ledger_events e
    join public.businesses b on b.id = e.business_id
    where e.card_id = p_card.id and e.event_type = 'earn'
      and (e.occurred_at at time zone b.timezone)::date = (now() at time zone b.timezone)::date
  ) t
  where p_cv.id is not null
$$;

revoke execute on function
  private.pending_rewards(uuid), private.next_available_reward(uuid), private.pending_rewards_json(uuid, integer),
  private.earn_preview(integer, public.campaign_versions),
  private.earn_limit(public.loyalty_cards, public.campaign_versions)
from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Copias de la versión vigente con campos agregados. `create or replace`
-- conserva firma y permisos.
-- ---------------------------------------------------------------------

-- Agrega: pending_rewards, earn_preview, earn_limit. En canjes, reward_description es la que se descuenta.
create or replace function public.staff_claim_card(p_branch_id uuid, p_token_hash text, p_hold_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch public.branches;
  v_staff public.staff_members;
  v_token public.scan_tokens;
  v_card public.loyalty_cards;
  v_customer public.customers;
  v_cv public.campaign_versions;
  v_expires timestamptz := now() + interval '5 minutes';
  v_pending jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  select * into v_branch from public.branches where id = p_branch_id;
  if not found or not private.can_operate_branch(p_branch_id, array['owner', 'admin', 'manager', 'barista']::public.staff_role[]) then
    return private.reject(v_branch.business_id, 'card.claim', 'forbidden', 'branch', p_branch_id::text);
  end if;
  select * into v_staff from public.staff_members where business_id = v_branch.business_id and user_id = auth.uid();
  if not private.rate_limit_allow('lookup:' || auth.uid(), 120, 600) then
    return private.reject(v_branch.business_id, 'card.claim', 'rate_limited');
  end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' or p_hold_hash is null or p_hold_hash !~ '^[a-f0-9]{64}$'
     or p_token_hash = p_hold_hash then
    return private.reject(v_branch.business_id, 'card.claim', 'invalid_request');
  end if;

  -- Consumir el código mostrado por el cliente (un solo uso).
  update public.scan_tokens
    set consumed_at = now(), consumed_by_staff_id = v_staff.id
    where token_hash = p_token_hash and business_id = v_branch.business_id and origin = 'customer'
      and consumed_at is null and expires_at > now()
    returning * into v_token;
  if v_token.id is null then
    return private.reject(v_branch.business_id, 'card.claim', 'token_invalid');
  end if;

  select * into v_card from public.loyalty_cards where id = v_token.card_id;
  select * into v_customer from public.customers where id = v_card.customer_id;
  if v_customer.status <> 'active' then
    return private.reject(v_branch.business_id, 'card.claim', 'card_inactive', 'card', v_card.id::text);
  end if;
  if v_customer.auth_user_id = auth.uid() then
    return private.reject(v_branch.business_id, 'card.claim', 'self_service_forbidden', 'card', v_card.id::text);
  end if;
  if v_token.purpose = 'redeem' and v_card.rewards_balance < 1 then
    return private.reject(v_branch.business_id, 'card.claim', 'no_reward_available', 'card', v_card.id::text);
  end if;

  insert into public.scan_tokens (business_id, card_id, purpose, token_hash, expires_at, bound_staff_id, bound_branch_id, origin)
  values (v_branch.business_id, v_card.id, v_token.purpose, p_hold_hash, v_expires, v_staff.id, v_branch.id, 'hold');

  v_cv := private.current_campaign_version(v_branch.business_id);
  v_pending := private.pending_rewards_json(v_card.id);
  perform private.audit(v_branch.business_id, 'card.claim', 'card', v_card.id::text, 'success',
    jsonb_build_object('branch_id', v_branch.id, 'purpose', v_token.purpose));

  return jsonb_build_object(
    'ok', true,
    'purpose', v_token.purpose,
    'expires_at', v_expires,
    'card_id', v_card.id,
    'display_name', v_customer.display_name,
    'contact_masked', private.mask_contact(v_customer),
    'stamps_balance', v_card.stamps_balance,
    'rewards_balance', v_card.rewards_balance,
    'stamps_required', v_cv.stamps_required,
    -- En un canje, el texto es el de la recompensa que se va a descontar; en una visita, el de la regla vigente.
    'reward_description', case when v_token.purpose = 'redeem'
      then coalesce(v_pending -> 0 ->> 'reward_description', v_cv.reward_description)
      else v_cv.reward_description end,
    'pending_rewards', v_pending,
    'earn_preview', private.earn_preview(v_card.stamps_balance, v_cv),
    'earn_limit', private.earn_limit(v_card, v_cv)
  );
end;
$$;

-- Agrega: card.version, campaign.stamps_per_purchase, campaign.max_earns_per_day y pending_rewards.
create or replace function public.get_my_card(p_business_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_card public.loyalty_cards;
  v_customer public.customers;
  v_cv public.campaign_versions;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;

  select cu.* into v_customer
  from public.customers cu join public.businesses b on b.id = cu.business_id
  where b.slug = p_business_slug and cu.auth_user_id = v_uid and cu.status = 'active';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_enrolled');
  end if;

  select * into v_card from public.loyalty_cards where customer_id = v_customer.id;
  v_cv := private.current_campaign_version(v_card.business_id);

  return jsonb_build_object(
    'ok', true,
    'card', jsonb_build_object(
      'id', v_card.id,
      'public_serial', v_card.public_serial,
      'stamps_balance', v_card.stamps_balance,
      'rewards_balance', v_card.rewards_balance,
      'version', v_card.version
    ),
    'customer', jsonb_build_object(
      'display_name', v_customer.display_name,
      'contact_channel', v_customer.contact_channel,
      'contact_masked', private.mask_contact(v_customer)
    ),
    'campaign', case when v_cv.id is null then null else jsonb_build_object(
      'name', v_cv.name,
      'version', v_cv.version,
      'stamps_required', v_cv.stamps_required,
      'reward_description', v_cv.reward_description,
      'reward_cap_kind', v_cv.reward_cap_kind,
      'reward_cap_max_cents', v_cv.reward_cap_max_cents,
      'stamps_per_purchase', v_cv.stamps_per_purchase,
      'max_earns_per_day', v_cv.max_earns_per_day
    ) end,
    'pending_rewards', private.pending_rewards_json(v_card.id),
    'history', coalesce((
      select jsonb_agg(h order by h.occurred_at desc)
      from (
        select e.id, e.event_type, e.stamps_delta, e.rewards_delta, e.occurred_at, br.name as branch_name,
               e.reward_value_cap_cents
        from public.ledger_events e
        left join public.branches br on br.id = e.branch_id
        where e.card_id = v_card.id
        order by e.occurred_at desc
        limit 50
      ) h
    ), '[]'::jsonb)
  );
end;
$$;

-- Agrega: stamps_required, next_reward_description y last_change.
create or replace function public.my_card_status(p_card_id uuid, p_token_hash text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_card public.loyalty_cards;
  v_token public.scan_tokens;
  v_last public.ledger_events;
  v_cause public.ledger_events;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if not private.owns_card(p_card_id) then
    return jsonb_build_object('ok', false, 'code', 'card_not_found');
  end if;
  select * into v_card from public.loyalty_cards where id = p_card_id;
  -- El sello y la recompensa que emite comparten fecha: gana la recompensa, para que el resultado no dependa del azar.
  select * into v_last from public.ledger_events
  where card_id = p_card_id
  order by occurred_at desc, (event_type = 'reward_issued') desc, id desc limit 1;
  if v_last.event_type = 'reward_issued' then
    select * into v_cause from public.ledger_events where id = v_last.related_event_id;
  else
    v_cause := v_last;
  end if;
  if p_token_hash is not null and p_token_hash ~ '^[a-f0-9]{64}$' then
    select * into v_token from public.scan_tokens where token_hash = p_token_hash and card_id = p_card_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'version', v_card.version,
    'stamps_balance', v_card.stamps_balance,
    'rewards_balance', v_card.rewards_balance,
    'token_state', case
      when v_token.id is null then 'unknown'
      when v_token.consumed_at is not null then 'scanned'
      when v_token.expires_at <= now() then 'expired'
      else 'active' end,
    'last_event', case when v_last.id is null then null else jsonb_build_object(
      'event_type', v_last.event_type, 'stamps_delta', v_last.stamps_delta, 'rewards_delta', v_last.rewards_delta,
      'occurred_at', v_last.occurred_at) end,
    'stamps_required', (private.current_campaign_version(v_card.business_id)).stamps_required,
    'next_reward_description', case when v_card.rewards_balance > 0
      then private.pending_rewards_json(v_card.id, 1) -> 0 ->> 'reward_description' end,
    -- Qué pasó en el último movimiento completo (sello y, si la hubo, su recompensa).
    'last_change', case when v_last.id is null then null else jsonb_build_object(
      'kind', v_cause.event_type,
      'stamps_added', case when v_cause.event_type = 'earn' then v_cause.stamps_delta else 0 end,
      'reward_issued', v_last.event_type = 'reward_issued',
      'reward_description', case when v_last.event_type in ('reward_issued', 'redeem') then
        (select cv.reward_description from public.campaign_versions cv where cv.id = v_last.campaign_version_id) end
    ) end
  );
end;
$$;

-- Agrega: pending_rewards. Sigue siendo solo para service_role.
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
    'pending_rewards', private.pending_rewards_json(c.id),
    'google_object_id', (select wp.object_id from public.wallet_passes wp where wp.card_id = c.id and wp.platform = 'google'),
    'google_synced_version', (select wp.synced_version from public.wallet_passes wp where wp.card_id = c.id and wp.platform = 'google')
  )
  from public.loyalty_cards c
  join public.customers cu on cu.id = c.customer_id
  join public.businesses b on b.id = c.business_id
  where c.id = p_card_id
$$;
