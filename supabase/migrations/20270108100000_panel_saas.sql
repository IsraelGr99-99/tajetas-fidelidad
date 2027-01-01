-- ADR-047: el panel de plataforma responde «cómo va el negocio y a quién atiendo hoy».
--
-- Qué hace
--   1. Portada (`platform_home`): negocios por estado, altas, resultado de las pruebas y pendientes por urgencia.
--   2. Lista con uso, filtros y orden (`platform_search_businesses`). Cada número de la portada usa la misma regla que
--      su filtro, así que siempre coinciden.
--   3. Bitácora de la plataforma (`platform_audit_log`), solo lectura, sobre el registro que ya existe.
--   4. Avisos de cobro sin terminar (`platform_service_status`).
--   5. El detalle de un negocio agrega su uso y sus pendientes.
--
-- Solo devuelve conteos, fechas y configuración: nunca clientes, tarjetas ni movimientos. No muestra dinero.
-- No cambia datos. `platform_list_businesses` y `platform_billing_overview` siguen para la app anterior.
-- Orden: primero esta migración y después la app.
-- Reversión: borrar las funciones y los dos índices que se crean aquí, y volver a crear `platform_get_business` sin las
-- líneas 'usage' y 'attention'.

set lock_timeout = '5s';

-- La bitácora completa crece con cada sello; la de la plataforma es una parte pequeña.
create index audit_log_platform_idx on public.audit_log (id desc) where action like 'platform.%';
create index billing_events_open_idx on private.billing_events (business_id) where status in ('pending', 'failed');

-- ---------------------------------------------------------------------------
-- 1. Reglas de las métricas
-- ---------------------------------------------------------------------------
/** Primer instante, en el centro de México, del día de hace `p_days_back` días. «Últimos 7 días» = hoy y los 6 anteriores. */
create function private.mx_day_start(p_days_back integer, p_at timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select ((p_at at time zone 'America/Mexico_City')::date - p_days_back)::timestamp at time zone 'America/Mexico_City'
$$;

/**
 * En qué acabó la prueba de un negocio. Null: nunca tuvo. El identificador externo solo lo pone el cobro cuando Stripe
 * confirma una suscripción y no se borra al cancelar: contratar y darse de baja después cuenta como contratada.
 */
create function private.trial_outcome(p_sub private.subscriptions, p_at timestamptz) returns text
language sql immutable set search_path = '' as $$
  select case when p_sub.trial_ends_at is null then null
    when p_sub.external_subscription_id is not null then 'contracted'
    when p_sub.status <> 'trial' then 'other'
    when p_sub.trial_ends_at > p_at then 'running' else 'lost' end
$$;

/** Uso de un negocio. Sellos y canjes de los últimos 30 días sin contar los que después se anularon. */
create function private.platform_usage_json(p_business_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'customers', (select count(*) from public.customers c where c.business_id = p_business_id and c.status = 'active'),
    'stamps_30d', coalesce(sum(e.stamps_delta) filter (where e.event_type = 'earn'), 0),
    'redeems_30d', count(*) filter (where e.event_type = 'redeem'),
    'last_activity_at', (select l.occurred_at from public.ledger_events l where l.business_id = p_business_id order by l.occurred_at desc limit 1))
  from public.ledger_events e
  where e.business_id = p_business_id and e.occurred_at >= private.mx_day_start(29, now()) and e.event_type in ('earn', 'redeem')
    and not exists (select 1 from public.ledger_events r where r.related_event_id = e.id and r.event_type = 'reverse')
$$;

/**
 * Qué negocios necesitan a alguien y por qué. Una fila por negocio y motivo; `rank` es la urgencia (1 = primero) y
 * `due` ordena dentro de cada motivo. Los tres últimos hablan de la puesta en marcha: no aplican a demostraciones ni a
 * negocios que ya no pueden operar.
 */
create function private.platform_attention(p_ids uuid[])
returns table (business_id uuid, reason text, rank integer, due timestamptz, detail text)
language sql stable security definer set search_path = '' as $$
  with base as materialized (
    select b.id, b.created_at, b.is_demo, s.status, s.suspended_at, s.trial_ends_at, d.redeem_from,
      coalesce(private.subscription_access(s, now()), 'closed') as access
    from public.businesses b
    left join private.subscriptions s on s.business_id = b.id
    left join lateral private.subscription_dates(s) d on s.business_id is not null
    where p_ids is null or b.id = any (p_ids)
  ), setup as materialized (
    select x.*, private.current_campaign_version(x.id) as cv from base x where not x.is_demo and x.access in ('full', 'grace')
  )
  select x.id, 'payment_overdue', 1, x.redeem_from, x.access from base x
   where x.status = 'past_due' and x.suspended_at is null and x.access in ('grace', 'redeem_only')
  union all
  select x.id, case when n.kind = 'dispute' then 'dispute' else 'billing_notice' end, case when n.kind = 'dispute' then 2 else 3 end,
    min(n.created_at), (array_agg(n.kind order by n.id))[1]
    from base x join private.billing_notices n on n.business_id = x.id and n.resolved_at is null
   group by x.id, n.kind = 'dispute', case when n.kind = 'dispute' then 'dispute' else 'billing_notice' end, case when n.kind = 'dispute' then 2 else 3 end
  union all
  -- Un aviso que sigue en proceso tras una hora se quedó a medias. Después de 30 días ya no hay nada que reintentar.
  select f.id, 'billing_error', 4, min(f.at), (array_agg(f.code order by f.at))[1] from (
    select x.id, a.sync_error_at as at, a.sync_error as code from base x join private.billing_accounts a on a.business_id = x.id where a.sync_error is not null
    union all
    select x.id, e.received_at, 'event' from base x join private.billing_events e on e.business_id = x.id
     where e.status in ('pending', 'failed') and e.received_at > now() - interval '30 days'
       and (e.status = 'failed' or e.received_at < now() - interval '1 hour')) f
   group by f.id
  union all
  select x.id, 'trial_ended', 5, x.redeem_from, null from base x where x.status = 'trial' and x.access = 'grace'
  union all
  select x.id, 'trial_ending', 6, x.trial_ends_at, null from base x
   where x.status = 'trial' and x.access = 'full' and x.trial_ends_at <= now() + interval '7 days'
  union all
  select x.id, 'owner_access', 7, x.created_at, o.detail from setup x cross join lateral (
    select case
      when private.has_active_owner(x.id) then case when not exists (
          select 1 from public.staff_members sm join auth.mfa_factors f on f.user_id = sm.user_id and f.status = 'verified'
          where sm.business_id = x.id and sm.role = 'owner' and sm.active) then 'no_second_factor' end
      when exists (select 1 from public.staff_invitations i where i.business_id = x.id and i.role = 'owner' and i.accepted_at is null and i.revoked_at is null)
        then 'invited' else 'no_owner' end as detail) o
   where o.detail = 'no_owner' or (o.detail is not null and x.created_at <= now() - interval '3 days')
  union all
  -- La versión 1 la crea el alta con lo mínimo: mientras no diga qué compras suman, el dueño no ha publicado la suya.
  select x.id, 'no_program', 8, x.created_at, null from setup x
   where x.created_at <= now() - interval '3 days' and ((x.cv).id is null or ((x.cv).version = 1 and (x.cv).stamp_conditions is null))
  union all
  select x.id, 'no_customers', 9, x.created_at, null from setup x
   where x.created_at <= now() - interval '7 days' and (x.cv).id is not null and not ((x.cv).version = 1 and (x.cv).stamp_conditions is null)
     and not exists (select 1 from public.customers c where c.business_id = x.id)
$$;

create function private.platform_attention_json(p_business_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('reason', a.reason, 'due', a.due, 'detail', a.detail) order by a.rank), '[]'::jsonb)
  from private.platform_attention(array[p_business_id]) a
$$;

/** Consultar no debe llenar la bitácora: una constancia por persona y tipo de consulta cada 10 minutos. */
create function private.audit_platform_read(p_action text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if private.rate_limit_allow('audit_read:' || p_action || ':' || auth.uid(), 1, 600) then
    perform private.audit(null, p_action, null, null, 'success');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Portada
-- ---------------------------------------------------------------------------
create function public.platform_home() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.home', 120, 600);
  v_numbers jsonb;
  v_attention jsonb;
begin
  if v_guard is not null then return v_guard; end if;

  with b as materialized (
    select x.is_demo, x.created_at, coalesce(private.subscription_state(s, now()), 'closed') as state, private.trial_outcome(s, now()) as trial
    from public.businesses x left join private.subscriptions s on s.business_id = x.id
  )
  select jsonb_build_object('total', count(*), 'demo', count(*) filter (where b.is_demo),
    'states', coalesce((select jsonb_object_agg(g.state, g.n) from (select state, count(*) as n from b group by state) g), '{}'::jsonb),
    'signups', jsonb_build_object('d7', count(*) filter (where b.created_at >= private.mx_day_start(6, now())),
      'd30', count(*) filter (where b.created_at >= private.mx_day_start(29, now()))),
    'trials', jsonb_build_object('contracted', count(*) filter (where b.trial = 'contracted'), 'lost', count(*) filter (where b.trial = 'lost'),
      'running', count(*) filter (where b.trial = 'running'), 'other', count(*) filter (where b.trial = 'other')))
  into v_numbers from b;

  with a as materialized (select * from private.platform_attention(null)),
  first as (select distinct on (a.business_id) a.* from a order by a.business_id, a.rank)
  select jsonb_build_object('total', (select count(*) from first),
    'reasons', coalesce((select jsonb_object_agg(g.reason, g.n) from (select reason, count(*) as n from a group by reason) g), '{}'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', t.business_id, 'name', t.name, 'reason', t.reason, 'due', t.due, 'detail', t.detail,
        'others', (select coalesce(jsonb_agg(o.reason order by o.rank), '[]'::jsonb) from a o where o.business_id = t.business_id and o.reason <> t.reason))
        order by t.rank, t.due, t.name, t.business_id)
      from (select f.*, z.name from first f join public.businesses z on z.id = f.business_id
            order by f.rank, f.due, z.name, f.business_id limit 10) t), '[]'::jsonb))
  into v_attention;

  perform private.audit_platform_read('platform.home');
  return jsonb_build_object('ok', true, 'numbers', v_numbers, 'attention', v_attention,
    -- Avisos que no se pudieron ligar a un negocio: también necesitan a alguien.
    'orphan_notices', (select count(*) from private.billing_notices n where n.business_id is null and n.resolved_at is null),
    'orphan_events', (select count(*) from private.billing_events e where e.business_id is null and e.status in ('pending', 'failed')
      and e.received_at > now() - interval '30 days' and (e.status = 'failed' or e.received_at < now() - interval '1 hour')),
    'last_reconciled_at', (select r.last_finished_at from private.billing_reconciliation r));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Lista con uso, filtros y orden
-- ---------------------------------------------------------------------------
/** Negocios que cumplen un filtro. Las mismas reglas que cuenta la portada. */
create function private.platform_filter_matches(p_filter text) returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_filter = 'attention' then
    return query select distinct a.business_id from private.platform_attention(null) a;
  elsif p_filter like 'attention:%' then
    return query select a.business_id from private.platform_attention(null) a where a.reason = substr(p_filter, 11);
  elsif p_filter like 'trial:%' then
    return query select s.business_id from private.subscriptions s where private.trial_outcome(s, now()) = substr(p_filter, 7);
  elsif p_filter in ('signup:7', 'signup:30') then
    return query select b.id from public.businesses b where b.created_at >= private.mx_day_start(substr(p_filter, 8)::integer - 1, now());
  elsif p_filter = 'demo' then
    return query select b.id from public.businesses b where b.is_demo;
  elsif p_filter in ('usage:active', 'usage:idle') then
    return query select b.id from public.businesses b where (p_filter = 'usage:active') = exists (
      select 1 from public.ledger_events e where e.business_id = b.id and e.occurred_at >= private.mx_day_start(29, now()));
  end if;
end $$;

create function public.platform_search_businesses(p_search text default null, p_state text default null, p_filter text default null,
  p_sort text default 'newest', p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.business_list', 300, 600);
  v_q text := private.search_key(btrim(left(p_search, 120)));
  v_sort text := coalesce(p_sort, 'newest');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
  v_total integer;
  v_rows jsonb;
begin
  if v_guard is not null then return v_guard; end if;
  if p_state not in ('trial', 'grace', 'redeem_only', 'closed', 'active', 'cancel_scheduled', 'past_due', 'suspended', 'courtesy')
     or p_filter not in ('attention', 'attention:payment_overdue', 'attention:dispute', 'attention:billing_notice', 'attention:billing_error',
       'attention:trial_ended', 'attention:trial_ending', 'attention:owner_access', 'attention:no_program', 'attention:no_customers',
       'trial:contracted', 'trial:lost', 'trial:running', 'trial:other', 'signup:7', 'signup:30', 'usage:active', 'usage:idle', 'demo')
     or v_sort not in ('newest', 'customers', 'stamps', 'recent_activity', 'idle_first') then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  with filtro as materialized (
    select b.id, b.created_at, case v_sort
        when 'customers' then (select count(*) from public.customers c where c.business_id = b.id and c.status = 'active')::double precision
        when 'stamps' then (private.platform_usage_json(b.id) ->> 'stamps_30d')::double precision
        when 'recent_activity' then (select extract(epoch from e.occurred_at) from public.ledger_events e where e.business_id = b.id order by e.occurred_at desc limit 1)
        -- Primero quien nunca ha tenido movimientos, después el más antiguo.
        when 'idle_first' then coalesce((select -extract(epoch from e.occurred_at) from public.ledger_events e where e.business_id = b.id order by e.occurred_at desc limit 1), 'infinity')
      end as k
    from public.businesses b left join private.subscriptions s on s.business_id = b.id
    where (coalesce(v_q, '') = '' or position(v_q in private.search_key(b.name)) > 0 or position(v_q in b.slug) > 0
        or b.id in (select private.businesses_by_owner_email(p_search)))
      and (p_state is null or coalesce(private.subscription_state(s, now()), 'closed') = p_state)
      and (p_filter is null or b.id in (select private.platform_filter_matches(p_filter)))
  ), pagina as materialized (
    select f.id, row_number() over (order by f.k desc nulls last, f.created_at desc, f.id) as n
    from filtro f order by f.k desc nulls last, f.created_at desc, f.id limit v_limit offset v_offset
  ), pendientes as materialized (
    select a.business_id, jsonb_agg(jsonb_build_object('reason', a.reason, 'due', a.due, 'detail', a.detail) order by a.rank) as list
    from private.platform_attention(array(select p.id from pagina p)) a group by a.business_id
  )
  select (select count(*) from filtro), coalesce((select jsonb_agg(jsonb_build_object(
      'id', b.id, 'slug', b.slug, 'name', b.name, 'is_demo', b.is_demo, 'enrollment_open', b.customer_enrollment_open, 'created_at', b.created_at,
      'subscription', private.subscription_json(b.id), 'has_owner', private.has_active_owner(b.id),
      'usage', private.platform_usage_json(b.id), 'attention', coalesce(x.list, '[]'::jsonb)) order by p.n)
    from pagina p join public.businesses b on b.id = p.id left join pendientes x on x.business_id = p.id), '[]'::jsonb)
  into v_total, v_rows;

  -- Sin el texto buscado: podría contener un dato personal.
  perform private.audit_platform_read('platform.business_list');
  return jsonb_build_object('ok', true, 'total', v_total, 'limit', v_limit, 'offset', v_offset, 'businesses', v_rows);
end $$;

do $patch$
declare
  v_fn constant regprocedure := 'public.platform_get_business(uuid)';
  v_anchor constant text := $a$    'billing', private.platform_billing_json(v_b.id),$a$;
  v_def text := pg_catalog.pg_get_functiondef(v_fn);
begin
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise exception 'panel_saas: % no tiene la forma esperada; no se cambió nada', v_fn;
  end if;
  execute replace(v_def, v_anchor, v_anchor || E'\n    ''usage'', private.platform_usage_json(v_b.id),\n    ''attention'', private.platform_attention_json(v_b.id),');
end $patch$;

-- ---------------------------------------------------------------------------
-- 4. Estado del servicio
-- ---------------------------------------------------------------------------
/** Avisos de Stripe sin terminar, sin su contenido. Lo demás del servicio lo sabe la app por su configuración. */
create function public.platform_service_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.service_view', 120, 600);
begin
  if v_guard is not null then return v_guard; end if;
  perform private.audit_platform_read('platform.service_view');
  return (select jsonb_build_object('ok', true, 'last_started_at', r.last_started_at, 'last_finished_at', r.last_finished_at, 'last_error', r.last_error,
    'failed_events', coalesce((select jsonb_agg(jsonb_build_object('type', e.type, 'status', e.status, 'at', e.received_at, 'attempts', e.attempts,
        'business_id', b.id, 'business_name', b.name) order by e.received_at desc, e.event_id)
      from (select * from private.billing_events v where v.status in ('pending', 'failed') and v.received_at > now() - interval '30 days'
              and (v.status = 'failed' or v.received_at < now() - interval '1 hour') order by v.received_at desc, v.event_id limit 20) e
      left join public.businesses b on b.id = e.business_id), '[]'::jsonb))
  from private.billing_reconciliation r);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Bitácora de la plataforma
-- ---------------------------------------------------------------------------
create function private.audit_uuid(p_value text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_value ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then p_value::uuid end
$$;

/**
 * Solo lectura. `p_kind`: changes (lo que cambió algo), views (consultas), denied (intentos rechazados), all, o el nombre
 * de una acción. Se pagina con el identificador del último renglón visto: los nuevos no mueven las páginas.
 * El correo solo se muestra de quien administra o administró la plataforma: un intento ajeno puede ser de un cliente.
 */
create function public.platform_audit_log(p_kind text default 'changes', p_actor uuid default null, p_business text default null,
  p_from date default null, p_to date default null, p_before bigint default null, p_limit integer default 30)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.audit_view', 200, 600);
  v_kind text := coalesce(p_kind, 'changes');
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_q text := private.search_key(btrim(left(p_business, 120)));
  v_ids uuid[];
  v_from timestamptz := p_from::timestamp at time zone 'America/Mexico_City';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'America/Mexico_City';
  v_rows jsonb;
begin
  if v_guard is not null then return v_guard; end if;
  if (v_kind not in ('changes', 'views', 'denied', 'all') and v_kind !~ '^platform\.[a-z_]{1,60}$') or p_from > p_to then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  if v_q <> '' then
    -- El enlace exacto gana: «sol» no trae también a «sol-norte» cuando existe un negocio «sol».
    select array_agg(b.id) into v_ids from public.businesses b where b.slug = v_q;
    v_ids := coalesce(v_ids, array(select b.id from public.businesses b where position(v_q in private.search_key(b.name)) > 0 or position(v_q in b.slug) > 0));
  end if;

  with filas as materialized (
    select a.id, a.action, a.outcome, a.created_at, a.details, a.entity_type, a.entity_id, x.business_id, x.actor_id
    from public.audit_log a
    cross join lateral (select
      coalesce(a.business_id, case when a.entity_type = 'business' then private.audit_uuid(a.entity_id) end, private.audit_uuid(a.details ->> 'business_id')) as business_id,
      -- El resultado de una recuperación lo anota el servidor: la pidió alguien.
      coalesce(a.actor_user_id, private.audit_uuid(a.details ->> 'requested_by')) as actor_id) x
    where a.action like 'platform.%'
      -- Copia para la bitácora del propio negocio; la de la plataforma ya tiene la suya.
      and not (a.action = 'platform.mfa_reset' and a.business_id is not null)
      and case v_kind when 'all' then true
        when 'denied' then a.outcome in ('denied', 'rejected')
        when 'views' then a.outcome = 'success' and a.action in ('platform.home', 'platform.business_list', 'platform.business_view', 'platform.access_view', 'platform.service_view', 'platform.audit_view')
        when 'changes' then a.outcome in ('success', 'error') and a.action not in ('platform.home', 'platform.business_list', 'platform.business_view', 'platform.access_view', 'platform.service_view', 'platform.audit_view')
        else a.action = v_kind end
      and (p_before is null or a.id < p_before)
      and (v_from is null or a.created_at >= v_from) and (v_to is null or a.created_at < v_to)
      and (p_actor is null or x.actor_id = p_actor)
      and (v_ids is null or x.business_id = any (v_ids))
    order by a.id desc limit v_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'action', f.action, 'outcome', f.outcome, 'at', f.created_at,
      'actor', case when f.actor_id is null then 'system' when p.user_id is null then 'outsider' else 'admin' end,
      'actor_email', case when p.user_id is not null then u.email end,
      'business_id', f.business_id, 'business_name', b.name,
      'subject', case f.entity_type when 'staff_member' then (select sm.display_name from public.staff_members sm where sm.id = private.audit_uuid(f.entity_id))
        when 'platform_admin' then (select o.email from auth.users o where o.id = private.audit_uuid(f.entity_id)) end,
      'reason', f.details ->> 'reason',
      -- Lista cerrada: nada que se agregue después a los detalles aparece aquí sin decidirlo.
      'details', (select coalesce(jsonb_object_agg(d.key, d.value), '{}'::jsonb) from jsonb_each(f.details) d
        where d.key in ('code', 'action', 'days', 'open', 'before', 'after', 'step', 'failed_step', 'kind', 'op', 'active', 'slug'))) order by f.id desc), '[]'::jsonb)
  into v_rows
  from filas f left join private.platform_admins p on p.user_id = f.actor_id left join auth.users u on u.id = p.user_id
  left join public.businesses b on b.id = f.business_id;

  perform private.audit_platform_read('platform.audit_view');
  return jsonb_build_object('ok', true, 'entries', case when jsonb_array_length(v_rows) > v_limit then v_rows - v_limit else v_rows end,
    'has_more', jsonb_array_length(v_rows) > v_limit,
    'admins', coalesce((select jsonb_agg(jsonb_build_object('id', p.user_id, 'email', u.email) order by p.active desc, u.email)
      from private.platform_admins p join auth.users u on u.id = p.user_id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Permisos
-- ---------------------------------------------------------------------------
revoke all on function
  private.mx_day_start(integer, timestamptz), private.trial_outcome(private.subscriptions, timestamptz), private.platform_usage_json(uuid),
  private.platform_attention(uuid[]), private.platform_attention_json(uuid), private.audit_platform_read(text), private.platform_filter_matches(text), private.audit_uuid(text),
  public.platform_home(), public.platform_search_businesses(text, text, text, text, integer, integer), public.platform_service_status(),
  public.platform_audit_log(text, uuid, text, date, date, bigint, integer)
from public, anon, authenticated, service_role;
grant execute on function
  public.platform_home(), public.platform_search_businesses(text, text, text, text, integer, integer), public.platform_service_status(),
  public.platform_audit_log(text, uuid, text, date, date, bigint, integer)
to authenticated;

reset lock_timeout;
notify pgrst, 'reload schema';
