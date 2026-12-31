-- =====================================================================
-- Sello simple (ADR-041): escanear, confirmar cuántos sellos y listo.
--
--  1. Textos de la regla: qué compras suman sello y condiciones de la recompensa.
--  2. El historial admite sellos sin compra y recompensas sin tope en dinero.
--  3. `add_stamp`: suma sellos con el apartado del escaneo, sin producto, precio ni folio.
--  4. Funciones existentes que muestran o congelan los textos nuevos.
--
-- No retira nada: `record_earn`, el catálogo y las compras siguen funcionando, así que la
-- versión anterior de la app opera igual con esta migración aplicada. No modifica ninguna
-- fila existente. Orden: primero esta migración y después la app.
--
-- Reversión: basta con volver a la app anterior; la migración puede quedarse. No se pueden
-- restaurar las restricciones viejas una vez que haya sellos sin compra: el historial es inmutable.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Textos versionados con la regla. Texto plano; admiten saltos de línea.
-- ---------------------------------------------------------------------
alter table public.campaign_versions
  add column stamp_conditions text
    check (length(stamp_conditions) between 3 and 280 and replace(stamp_conditions, E'\n', '') !~ '[<>[:cntrl:]]'),
  add column reward_conditions text
    check (length(reward_conditions) between 3 and 280 and replace(reward_conditions, E'\n', '') !~ '[<>[:cntrl:]]'),
  -- NULL = regla sin tope en dinero. Las versiones anteriores conservan el suyo.
  alter column reward_cap_kind drop not null;

comment on column public.campaign_versions.stamp_conditions is 'Qué compras suman sello, en palabras del negocio. NULL = sin escribir.';
comment on column public.campaign_versions.reward_conditions is 'Condiciones de la recompensa ganada con esta versión. NULL = sin condiciones escritas.';

-- ---------------------------------------------------------------------
-- 2. Restricción del historial. Solo se relajan dos exigencias, y cada una se
-- sustituye por otra: sin compra, el sello debe decir quién lo dio y con qué regla;
-- sin tope, la recompensa debe apuntar a la versión que tiene sus condiciones.
-- Toda fila que cumplía la anterior cumple esta.
-- ---------------------------------------------------------------------
alter table public.ledger_events
  drop constraint ledger_events_check,
  add constraint ledger_events_check check (
    case event_type
      when 'earn' then stamps_delta > 0 and rewards_delta = 0 and branch_id is not null
        and (purchase_id is not null or (campaign_version_id is not null and actor_staff_id is not null))
      when 'reward_issued' then stamps_delta < 0 and rewards_delta = 1 and related_event_id is not null
        and (reward_value_cap_cents is not null or campaign_version_id is not null)
      when 'redeem' then stamps_delta = 0 and rewards_delta = -1 and related_event_id is not null and branch_id is not null
      when 'reverse' then related_event_id is not null and reason is not null
      when 'manual_adjustment' then stamps_delta <> 0 and rewards_delta = 0 and reason is not null
    end
  );

-- ---------------------------------------------------------------------
-- 3. Emisión de recompensas y `add_stamp`
-- ---------------------------------------------------------------------

-- Copia de la versión vigente: admite reglas sin tope y fecha la recompensa como su movimiento.
create or replace function private.issue_rewards(
  p_card_id uuid,
  p_cv public.campaign_versions,
  p_trigger_event_id uuid,
  p_min_eligible_price_cents integer,
  p_idempotency_base text,
  p_branch_id uuid,
  p_actor_staff_id uuid,
  p_source public.ledger_source
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_card public.loyalty_cards;
  v_issued integer := 0;
  v_cap integer;
  v_base_price integer;
  v_at timestamptz;
begin
  select * into v_card from public.loyalty_cards where id = p_card_id for update;
  -- La recompensa lleva la fecha del movimiento que la emitió.
  select e.occurred_at into v_at from public.ledger_events e where e.id = p_trigger_event_id;

  -- B4: como máximo una recompensa por evento; el excedente se emite en el siguiente.
  while v_card.stamps_balance >= p_cv.stamps_required and v_issued < 1 loop
    if p_cv.reward_cap_kind is null then
      v_cap := null; -- Regla sin tope en dinero: valen las condiciones de su versión.
    elsif p_cv.reward_cap_kind = 'fixed' then
      v_cap := p_cv.reward_cap_max_cents;
    else
      -- Regla anterior: el ticket que completó el ciclo o, sin ticket, el producto elegible activo más económico.
      v_base_price := coalesce(
        p_min_eligible_price_cents,
        (select min(p.price_cents) from public.products p
          where p.business_id = v_card.business_id and p.active and p.eligible_for_stamp and p.price_cents > 0)
      );
      v_cap := case
        when v_base_price is null then p_cv.reward_cap_max_cents
        when p_cv.reward_cap_max_cents is null then v_base_price
        else least(v_base_price, p_cv.reward_cap_max_cents)
      end;
      -- Sin ningún precio de referencia queda NULL: antes se guardaba 0, es decir, «vale hasta $0».
    end if;

    insert into public.ledger_events (
      business_id, branch_id, card_id, customer_id, campaign_version_id, event_type,
      stamps_delta, rewards_delta, related_event_id, reward_value_cap_cents,
      idempotency_key, source, actor_user_id, actor_staff_id, validation, occurred_at
    ) values (
      v_card.business_id, p_branch_id, v_card.id, v_card.customer_id, p_cv.id, 'reward_issued',
      -p_cv.stamps_required, 1, p_trigger_event_id, v_cap,
      left(p_idempotency_base, 110) || ':rw' || v_issued, p_source, auth.uid(), p_actor_staff_id,
      jsonb_build_object('cap_kind', p_cv.reward_cap_kind, 'cap_base_price_cents', v_base_price),
      coalesce(v_at, now())
    );

    update public.loyalty_cards
      set stamps_balance = stamps_balance - p_cv.stamps_required,
          rewards_balance = rewards_balance + 1,
          version = version + 1
      where id = v_card.id
      returning * into v_card;
    v_issued := v_issued + 1;
  end loop;

  return v_issued;
end;
$$;

-- Suma de 1 a N sellos a la tarjeta apartada al escanear.
--
-- Igual que `record_earn`: rol, sucursal y segundo paso (`can_operate_branch`), nadie se sella a
-- sí mismo, cliente activo, espera mínima, máximo diario, tarjeta bloqueada, una recompensa como
-- máximo por visita, auditoría y límite de uso (el mismo contador que `record_earn`).
-- Distinto, además de no pedir producto, precio ni folio:
--  - solo acepta un apartado (`staff_claim_card`) de esta persona y sucursal, nunca el QR directo ni una búsqueda;
--  - el apartado se gasta al sumar, no al rechazar: tras `invalid_quantity` o `too_soon` se puede
--    corregir o reintentar con el mismo, mientras no venza;
--  - la cantidad la valida la base contra la regla vigente;
--  - el reintento devuelve el resultado original, no el saldo del momento.
-- Orden de bloqueos: tarjeta y después apartado, como la baja de una cuenta.
create function public.add_stamp(p_branch_id uuid, p_hold_hash text, p_quantity integer, p_idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch public.branches;
  v_timezone text;
  v_staff public.staff_members;
  v_request text;
  v_prev public.ledger_events;
  v_hold public.scan_tokens;
  v_card public.loyalty_cards;
  v_customer public.customers;
  v_cv public.campaign_versions;
  v_now timestamptz;
  v_next timestamptz;
  v_earns_today integer;
  v_completes integer;
  v_issued integer;
  v_result jsonb;
  v_event_id uuid;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  select * into v_branch from public.branches where id = p_branch_id;
  if not found or not private.can_operate_branch(p_branch_id, array['owner', 'admin', 'manager', 'barista']::public.staff_role[]) then
    return private.reject(v_branch.business_id, 'ledger.earn', 'forbidden', 'branch', p_branch_id::text);
  end if;
  select timezone into v_timezone from public.businesses where id = v_branch.business_id;
  select * into v_staff from public.staff_members where business_id = v_branch.business_id and user_id = auth.uid();

  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,100}$'
     or p_hold_hash is null or p_hold_hash !~ '^[a-f0-9]{64}$' then
    return private.reject(v_branch.business_id, 'ledger.earn', 'invalid_request');
  end if;
  if p_quantity is null or p_quantity < 1 then
    return private.reject(v_branch.business_id, 'ledger.earn', 'invalid_quantity');
  end if;

  -- Huella de la solicitud: una llave repetida solo vale para la misma persona, sucursal, apartado y cantidad.
  v_request := encode(sha256(convert_to(concat_ws('|', v_staff.id, v_branch.id, p_hold_hash, p_quantity), 'UTF8')), 'hex');
  select * into v_prev from public.ledger_events where business_id = v_branch.business_id and idempotency_key = p_idempotency_key;
  if found then
    return private.replay_stamp(v_prev, v_request);
  end if;

  if not private.rate_limit_allow('earn:' || v_staff.id, 60, 600) then
    return private.reject(v_branch.business_id, 'ledger.earn', 'rate_limited');
  end if;

  select * into v_hold from public.scan_tokens
  where token_hash = p_hold_hash and business_id = v_branch.business_id and origin = 'hold' and purpose = 'identify'
    and bound_staff_id = v_staff.id and bound_branch_id = v_branch.id;
  if not found then
    return private.reject(v_branch.business_id, 'ledger.earn', 'token_invalid');
  end if;

  -- Mismo orden que la baja de la cuenta (cliente, tarjeta, código): sin esto se interbloquean, porque
  -- el historial también toma este candado sobre el cliente al insertarse.
  perform 1 from public.customers
    where id = (select customer_id from public.loyalty_cards where id = v_hold.card_id) for key share;
  -- Desde aquí todo lo que toca esta tarjeta espera su turno.
  select * into v_card from public.loyalty_cards where id = v_hold.card_id for update;
  -- Hora posterior al bloqueo: el orden del historial es el orden real en que se sumó.
  v_now := greatest(clock_timestamp(), v_card.last_earn_at);

  -- Otra petición con la misma llave pudo terminar mientras se esperaba.
  select * into v_prev from public.ledger_events where business_id = v_branch.business_id and idempotency_key = p_idempotency_key;
  if found then
    return private.replay_stamp(v_prev, v_request);
  end if;
  perform 1 from public.scan_tokens where id = v_hold.id and consumed_at is null and expires_at > clock_timestamp() for update;
  if not found then
    return private.reject(v_branch.business_id, 'ledger.earn', 'token_invalid');
  end if;

  select * into v_customer from public.customers where id = v_card.customer_id;
  if v_customer.status <> 'active' then
    return private.reject(v_branch.business_id, 'ledger.earn', 'card_inactive', 'card', v_card.id::text);
  end if;
  if v_customer.auth_user_id = auth.uid() then
    return private.reject(v_branch.business_id, 'ledger.earn', 'self_service_forbidden', 'card', v_card.id::text);
  end if;

  -- La regla se lee una sola vez: cantidad, límites, recompensa y respuesta salen de la misma versión.
  v_cv := private.current_campaign_version(v_branch.business_id);
  if v_cv.id is null then
    return private.reject(v_branch.business_id, 'ledger.earn', 'no_active_campaign');
  end if;
  if p_quantity > v_cv.stamps_per_purchase then
    return private.reject(v_branch.business_id, 'ledger.earn', 'invalid_quantity', 'card', v_card.id::text,
      jsonb_build_object('max_per_visit', v_cv.stamps_per_purchase));
  end if;

  -- Frecuencia: espera mínima y máximo de visitas por día calendario del negocio.
  v_next := v_card.last_earn_at + make_interval(secs => v_cv.min_seconds_between_earns);
  if v_now < v_next then
    return private.reject(v_branch.business_id, 'ledger.earn', 'too_soon', 'card', v_card.id::text,
      jsonb_build_object('retry_after_seconds', ceil(extract(epoch from (v_next - v_now)))::integer));
  end if;
  select count(*) into v_earns_today
  from public.ledger_events e
  where e.card_id = v_card.id and e.event_type = 'earn'
    and (e.occurred_at at time zone v_timezone)::date = (v_now at time zone v_timezone)::date;
  if v_earns_today >= v_cv.max_earns_per_day then
    return private.reject(v_branch.business_id, 'ledger.earn', 'daily_limit', 'card', v_card.id::text);
  end if;

  v_completes := case when v_card.stamps_balance + p_quantity >= v_cv.stamps_required then 1 else 0 end;
  v_result := jsonb_build_object(
    'stamps_added', p_quantity,
    'rewards_issued', v_completes,
    'stamps_balance', v_card.stamps_balance + p_quantity - v_completes * v_cv.stamps_required,
    'rewards_balance', v_card.rewards_balance + v_completes,
    'stamps_required', v_cv.stamps_required
  );

  begin
    insert into public.ledger_events (
      business_id, branch_id, card_id, customer_id, campaign_version_id, event_type, stamps_delta,
      idempotency_key, source, actor_user_id, actor_staff_id, occurred_at, validation
    ) values (
      v_branch.business_id, v_branch.id, v_card.id, v_card.customer_id, v_cv.id, 'earn', p_quantity,
      p_idempotency_key, 'staff_qr', auth.uid(), v_staff.id, v_now,
      -- El resultado se guarda para repetirlo igual en un reintento.
      jsonb_build_object('result', 'accepted', 'identification', 'hold', 'campaign_version', v_cv.version,
        'request', v_request, 'response', v_result)
    ) returning id into v_event_id;
  exception when unique_violation then
    -- Misma llave usada a la vez en otra tarjeta: no puede ser la misma solicitud.
    return private.reject(v_branch.business_id, 'ledger.earn', 'idempotency_conflict');
  end;

  update public.scan_tokens set consumed_at = v_now, consumed_by_staff_id = v_staff.id where id = v_hold.id;
  update public.loyalty_cards
    set stamps_balance = stamps_balance + p_quantity, last_earn_at = v_now, version = version + 1
    where id = v_card.id;
  v_issued := private.issue_rewards(v_card.id, v_cv, v_event_id, null, p_idempotency_key, v_branch.id, v_staff.id, 'system');

  -- Lo que se responde y se guarda debe ser lo que quedó. Si no, no se registra nada.
  select * into v_card from public.loyalty_cards where id = v_card.id;
  if v_issued <> v_completes or v_card.stamps_balance <> (v_result ->> 'stamps_balance')::integer
     or v_card.rewards_balance <> (v_result ->> 'rewards_balance')::integer then
    raise exception 'add_stamp: el resultado no coincide con la tarjeta';
  end if;

  perform private.audit(v_branch.business_id, 'ledger.earn', 'ledger_event', v_event_id::text, 'success',
    jsonb_build_object('card_id', v_card.id, 'branch_id', v_branch.id, 'stamps', p_quantity, 'rewards_issued', v_issued, 'source', 'staff_qr'));
  return jsonb_build_object('ok', true, 'replayed', false, 'event_id', v_event_id, 'card_id', v_card.id) || v_result;
end;
$$;

-- Respuesta a una llave ya usada: la original si la solicitud es idéntica; si no, conflicto.
create function private.replay_stamp(p_event public.ledger_events, p_request text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_event.event_type <> 'earn' or p_event.validation ->> 'request' is distinct from p_request then
    return private.reject(p_event.business_id, 'ledger.earn', 'idempotency_conflict');
  end if;
  return jsonb_build_object('ok', true, 'replayed', true, 'event_id', p_event.id, 'card_id', p_event.card_id)
    || (p_event.validation -> 'response');
end;
$$;

-- Qué se entrega en un canje, según la versión con que se ganó.
create function private.reward_texts(p_campaign_version_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('reward_description', cv.reward_description, 'reward_conditions', cv.reward_conditions)
  from public.campaign_versions cv where cv.id = p_campaign_version_id
$$;

revoke execute on function
  public.add_stamp(uuid, text, integer, text),
  private.replay_stamp(public.ledger_events, text),
  private.reward_texts(uuid)
from public, anon, authenticated;
grant execute on function public.add_stamp(uuid, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Copias de la versión vigente con cambios. `create or replace` conserva firma
-- y permisos. Las respuestas solo agregan campos.
-- ---------------------------------------------------------------------

-- Agrega: reward_conditions y reward_value_cap_cents (el tope de las recompensas anteriores).
create or replace function private.pending_rewards_json(p_card_id uuid, p_limit integer default 20)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('reward_description', cv.reward_description, 'earned_at', r.occurred_at,
    'reward_conditions', cv.reward_conditions, 'reward_value_cap_cents', r.reward_value_cap_cents)
    order by r.occurred_at, r.id), '[]'::jsonb)
  from (select p.* from private.pending_rewards(p_card_id) p order by p.occurred_at, p.id limit p_limit) r
  join public.campaign_versions cv on cv.id = r.campaign_version_id
$$;

-- Agrega: reward_conditions; el reintento también dice qué se entregó. El canje se fecha después de
-- esperar la tarjeta, como `add_stamp`, para que el historial conserve el orden real.
create or replace function public.redeem_reward(p_branch_id uuid, p_idempotency_key text, p_scan_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch public.branches;
  v_staff public.staff_members;
  v_prev public.ledger_events;
  v_card_id uuid;
  v_card public.loyalty_cards;
  v_customer public.customers;
  v_reward public.ledger_events;
  v_event_id uuid;
  v_description text;
  v_conditions text;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  select * into v_branch from public.branches where id = p_branch_id;
  if not found or not private.can_operate_branch(p_branch_id, array['owner', 'admin', 'manager', 'barista']::public.staff_role[]) then
    return private.reject(v_branch.business_id, 'ledger.redeem', 'forbidden', 'branch', p_branch_id::text);
  end if;
  select * into v_staff from public.staff_members where business_id = v_branch.business_id and user_id = auth.uid();

  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9:_-]{8,100}$'
     or p_scan_token_hash is null or p_scan_token_hash !~ '^[a-f0-9]{64}$' then
    return private.reject(v_branch.business_id, 'ledger.redeem', 'invalid_request');
  end if;

  select * into v_prev from public.ledger_events where business_id = v_branch.business_id and idempotency_key = p_idempotency_key;
  if found then
    if v_prev.event_type <> 'redeem' then
      return private.reject(v_branch.business_id, 'ledger.redeem', 'idempotency_conflict');
    end if;
    return jsonb_build_object('ok', true, 'replayed', true, 'event_id', v_prev.id,
      'reward_value_cap_cents', v_prev.reward_value_cap_cents)
      || private.reward_texts(v_prev.campaign_version_id) || private.card_result(v_prev.card_id);
  end if;

  if not private.rate_limit_allow('redeem:' || v_staff.id, 30, 600) then
    return private.reject(v_branch.business_id, 'ledger.redeem', 'rate_limited');
  end if;

  -- Primero el cliente, como en `add_stamp`, para no interbloquearse con la baja de la cuenta.
  perform 1 from public.customers where id = (
    select c.customer_id from public.scan_tokens t join public.loyalty_cards c on c.id = t.card_id
    where t.token_hash = p_scan_token_hash and t.business_id = v_branch.business_id) for key share;
  update public.scan_tokens
    set consumed_at = now(), consumed_by_staff_id = v_staff.id
    where token_hash = p_scan_token_hash and business_id = v_branch.business_id and purpose = 'redeem'
      and consumed_at is null and expires_at > now()
      and (bound_staff_id is null or bound_staff_id = v_staff.id)
      and (bound_branch_id is null or bound_branch_id = v_branch.id)
    returning card_id into v_card_id;
  if v_card_id is null then
    select * into v_prev from public.ledger_events where business_id = v_branch.business_id and idempotency_key = p_idempotency_key;
    if found and v_prev.event_type = 'redeem' then
      return jsonb_build_object('ok', true, 'replayed', true, 'event_id', v_prev.id,
        'reward_value_cap_cents', v_prev.reward_value_cap_cents)
      || private.reward_texts(v_prev.campaign_version_id) || private.card_result(v_prev.card_id);
    end if;
    return private.reject(v_branch.business_id, 'ledger.redeem', 'token_invalid');
  end if;

  select * into v_card from public.loyalty_cards where id = v_card_id for update;
  select * into v_customer from public.customers where id = v_card.customer_id;
  if v_customer.status <> 'active' then
    return private.reject(v_branch.business_id, 'ledger.redeem', 'card_inactive', 'card', v_card.id::text);
  end if;
  if v_customer.auth_user_id = auth.uid() then
    return private.reject(v_branch.business_id, 'ledger.redeem', 'self_service_forbidden', 'card', v_card.id::text);
  end if;
  if v_card.rewards_balance < 1 then
    return private.reject(v_branch.business_id, 'ledger.redeem', 'no_reward_available', 'card', v_card.id::text);
  end if;

  v_reward := private.next_available_reward(v_card.id);
  if v_reward.id is null then
    perform private.audit(v_branch.business_id, 'ledger.redeem', 'card', v_card.id::text, 'error',
      jsonb_build_object('code', 'projection_mismatch'));
    return jsonb_build_object('ok', false, 'code', 'no_reward_available');
  end if;

  insert into public.ledger_events (
    business_id, branch_id, card_id, customer_id, campaign_version_id, event_type, rewards_delta,
    related_event_id, reward_value_cap_cents, idempotency_key, source, actor_user_id, actor_staff_id, validation, occurred_at
  ) values (
    v_card.business_id, v_branch.id, v_card.id, v_card.customer_id, v_reward.campaign_version_id, 'redeem', -1,
    v_reward.id, v_reward.reward_value_cap_cents, p_idempotency_key, 'staff_qr', auth.uid(), v_staff.id,
    jsonb_build_object('result', 'accepted', 'customer_confirmation', 'redeem_token'), clock_timestamp()
  ) returning id into v_event_id;

  update public.loyalty_cards set rewards_balance = rewards_balance - 1, version = version + 1 where id = v_card.id;

  select cv.reward_description, cv.reward_conditions into v_description, v_conditions from public.campaign_versions cv where cv.id = v_reward.campaign_version_id;

  perform private.audit(v_branch.business_id, 'ledger.redeem', 'ledger_event', v_event_id::text, 'success',
    jsonb_build_object('card_id', v_card.id, 'branch_id', v_branch.id, 'reward_event_id', v_reward.id));

  return jsonb_build_object('ok', true, 'replayed', false, 'event_id', v_event_id,
    'reward_value_cap_cents', v_reward.reward_value_cap_cents, 'reward_description', v_description, 'reward_conditions', v_conditions)
    || private.card_result(v_card.id);
end;
$$;

-- Agrega: stamp_conditions y reward_conditions (en un canje, las de la recompensa que se descuenta).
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
    'reward_conditions', case when v_token.purpose = 'redeem' and jsonb_array_length(v_pending) > 0
      then v_pending -> 0 ->> 'reward_conditions'
      else v_cv.reward_conditions end,
    'stamp_conditions', v_cv.stamp_conditions,
    'pending_rewards', v_pending,
    'earn_preview', private.earn_preview(v_card.stamps_balance, v_cv),
    'earn_limit', private.earn_limit(v_card, v_cv)
  );
end;
$$;

-- Agrega: campaign.stamp_conditions y campaign.reward_conditions.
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
      'stamp_conditions', v_cv.stamp_conditions,
      'reward_conditions', v_cv.reward_conditions,
      -- La versión anterior de la app no admite NULL aquí; la nueva no lee este campo.
      'reward_cap_kind', coalesce(v_cv.reward_cap_kind, 'min_eligible_item_in_completing_ticket'),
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

-- Agrega las claves opcionales stampConditions y rewardConditions; rewardCap pasa a ser opcional.
create or replace function public.publish_campaign_version(p_campaign_id uuid, p_rules jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.campaigns;
  v_next integer;
  v_last public.campaign_versions;
  v_version public.campaign_versions;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  select * into v_campaign from public.campaigns where id = p_campaign_id;
  if not found or private.staff_role_in(v_campaign.business_id) is null then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if not private.has_role(v_campaign.business_id, array['owner', 'admin']::public.staff_role[]) then
    return private.reject(v_campaign.business_id, 'campaign.publish', 'forbidden', 'campaign', p_campaign_id::text);
  end if;
  if length(v_reason) not between 5 and 300 or p_rules is null or jsonb_typeof(p_rules) <> 'object' then
    return private.reject(v_campaign.business_id, 'campaign.publish', 'invalid_request');
  end if;

  perform 1 from public.campaigns where id = p_campaign_id for update;
  select * into v_last from public.campaign_versions where campaign_id = p_campaign_id order by version desc limit 1;
  v_next := coalesce(v_last.version, 0) + 1;

  begin
    insert into public.campaign_versions (
      campaign_id, business_id, version, name, reward_description, stamps_required, stamps_per_purchase,
      reward_cap_kind, reward_cap_max_cents, min_seconds_between_earns, max_earns_per_day, change_reason, created_by,
      stamp_conditions, reward_conditions
    ) values (
      v_campaign.id, v_campaign.business_id, v_next,
      p_rules ->> 'name',
      p_rules ->> 'rewardDescription',
      (p_rules ->> 'stampsRequired')::integer,
      coalesce((p_rules ->> 'stampsPerPurchase')::integer, 1),
      (p_rules -> 'rewardCap' ->> 'kind')::public.reward_cap_kind,
      (p_rules -> 'rewardCap' ->> 'maxCents')::integer,
      coalesce((p_rules ->> 'minSecondsBetweenEarns')::integer, 600),
      coalesce((p_rules ->> 'maxEarnsPerDay')::integer, 3),
      v_reason, auth.uid(),
      -- Clave ausente = quien publica no conoce el campo (app anterior): se conserva el texto vigente.
      case when p_rules ? 'stampConditions' then nullif(btrim(p_rules ->> 'stampConditions'), '') else v_last.stamp_conditions end,
      case when p_rules ? 'rewardConditions' then nullif(btrim(p_rules ->> 'rewardConditions'), '') else v_last.reward_conditions end
    ) returning * into v_version;
  exception when others then
    return private.reject(v_campaign.business_id, 'campaign.publish', 'invalid_rules');
  end;

  perform private.audit(v_campaign.business_id, 'campaign.publish', 'campaign_version', v_version.id::text, 'success',
    jsonb_build_object('version', v_next, 'reason', v_reason, 'rules', p_rules));
  return jsonb_build_object('ok', true, 'campaign_version_id', v_version.id, 'version', v_next);
end;
$$;

-- Agrega: program.stamp_conditions.
create or replace function public.platform_get_business(p_business_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guard jsonb := private.platform_guard('platform.business_view', 300, 600);
  v_b public.businesses;
  v_version public.campaign_versions;
begin
  if v_guard is not null then return v_guard; end if;
  select * into v_b from public.businesses where id = p_business_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  v_version := private.current_campaign_version(v_b.id);

  perform private.audit(v_b.id, 'platform.business_view', 'business', v_b.id::text, 'success');
  return jsonb_build_object('ok', true, 'business', jsonb_build_object(
    'id', v_b.id, 'slug', v_b.slug, 'name', v_b.name, 'is_demo', v_b.is_demo,
    'enrollment_open', v_b.customer_enrollment_open, 'created_at', v_b.created_at,
    'has_logo', v_b.card_logo_path is not null,
    'brand_headline', v_b.brand_headline, 'brand_description', v_b.brand_description,
    -- Estos tres datos son públicos: se muestran en el aviso de privacidad del negocio.
    'privacy_responsible', v_b.privacy_responsible, 'privacy_address', v_b.privacy_address, 'privacy_email', v_b.privacy_email,
    'program', case when v_version.id is null then null else jsonb_build_object(
      'version', v_version.version, 'stamps_required', v_version.stamps_required, 'reward_description', v_version.reward_description,
      'stamp_conditions', v_version.stamp_conditions) end,
    'has_owner', private.has_active_owner(v_b.id),
    -- El correo que escribió el propio administrador; al aceptarse deja de mostrarse.
    'owner_invitation', (
      select jsonb_build_object('email', i.email, 'display_name', i.display_name, 'created_at', i.created_at)
      from public.staff_invitations i
      where i.business_id = v_b.id and i.role = 'owner' and i.accepted_at is null and i.revoked_at is null
        and not private.has_active_owner(v_b.id)
      order by i.created_at desc limit 1),
    'counts', jsonb_build_object(
      'branches', (select count(*) from public.branches x where x.business_id = v_b.id and x.active),
      'staff', (select count(*) from public.staff_members x where x.business_id = v_b.id and x.active),
      'products', (select count(*) from public.products x where x.business_id = v_b.id and x.active),
      'eligible_products', (select count(*) from public.products x where x.business_id = v_b.id and x.active and x.eligible_for_stamp),
      'customers', (select count(*) from public.customers x where x.business_id = v_b.id and x.status = 'active'),
      'cards', (select count(*) from public.loyalty_cards x where x.business_id = v_b.id))
  ));
end;
$$;

-- La primera regla de un negocio nuevo ya no lleva tope en dinero.
create or replace function public.platform_create_business(
  p_name text, p_slug text, p_branch_name text, p_stamps_required integer, p_reward_description text,
  p_owner_name text, p_owner_email text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guard jsonb := private.platform_guard('platform.business_create', 20, 3600);
  v_business_id uuid;
  v_campaign_id uuid;
  v_error text;
begin
  if v_guard is not null then return v_guard; end if;
  if not private.is_plain_text(btrim(p_name), 2, 120) or not private.is_plain_text(btrim(p_branch_name), 2, 120)
     or not private.is_plain_text(btrim(p_reward_description), 3, 160)
     or p_stamps_required is null or p_stamps_required not between 1 and 50
     or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 60 then
    return private.reject(null, 'platform.business_create', 'invalid_request');
  end if;

  -- Subtransacción: si algo falla no queda un negocio a medias.
  begin
    insert into public.businesses (slug, name, is_demo) values (p_slug, btrim(p_name), false) returning id into v_business_id;
    insert into public.branches (business_id, slug, name) values (v_business_id, 'principal', btrim(p_branch_name));
    insert into public.campaigns (business_id, name) values (v_business_id, 'Programa de visitas') returning id into v_campaign_id;
    insert into public.campaign_versions (campaign_id, business_id, version, name, reward_description, stamps_required, change_reason)
    values (v_campaign_id, v_business_id, 1, 'Programa de visitas', btrim(p_reward_description), p_stamps_required,
            'Configuración inicial');
    v_error := private.create_owner_invitation(v_business_id, p_owner_email, p_owner_name);
    if v_error is not null then raise exception using errcode = 'PL001'; end if;
  exception
    when unique_violation then v_error := 'slug_taken';
    when sqlstate 'PL001' then null;
  end;
  if v_error is not null then return private.reject(null, 'platform.business_create', v_error); end if;

  perform private.audit(v_business_id, 'platform.business_create', 'business', v_business_id::text, 'success', jsonb_build_object('slug', p_slug));
  return jsonb_build_object('ok', true, 'business_id', v_business_id, 'slug', p_slug);
end;
$$;
