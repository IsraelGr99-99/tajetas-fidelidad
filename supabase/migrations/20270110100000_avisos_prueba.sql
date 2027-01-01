-- =====================================================================
-- Avisos por correo del fin de la prueba (ADR-050).
-- - Una fila por negocio, persona, tipo de aviso y fecha de término: el mismo aviso no se manda dos veces,
--   y si la prueba se extiende, los de la fecha nueva sí aplican.
-- - Qué aviso toca se calcula con la hora actual, y es uno o ninguno: después de una caída o al encenderlo
--   por primera vez sale solo el vigente, nunca los que ya pasaron.
-- - Quien envía aparta la fila (con caducidad). Antes de entregarla, la base vuelve a comprobar todo.
-- Aditiva: no cambia ninguna tabla ni función anterior. Todo es solo para service_role, salvo el resumen del panel.
-- =====================================================================
set lock_timeout = '5s';

create table private.trial_notices (
  -- También es la llave con la que el proveedor de correo descarta un envío repetido.
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('three_days', 'one_day', 'trial_ended', 'redeem_soon')),
  trial_ends_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  retry_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  claimed_at timestamptz,
  -- Primer intento que pudo llegar al proveedor sin que nos enteráramos.
  unconfirmed_since timestamptz,
  -- Solo un código corto: nunca el correo ni el mensaje del proveedor.
  last_error text check (last_error ~ '^[a-z0-9_]{1,60}$'),
  last_error_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, user_id, kind, trial_ends_at)
);
create index trial_notices_user_idx on private.trial_notices (user_id);
create index trial_notices_errors_idx on private.trial_notices (last_error_at) where last_error_at is not null;
alter table private.trial_notices enable row level security;
revoke all on private.trial_notices from public, anon, authenticated, service_role;
comment on table private.trial_notices is 'Avisos del fin de la prueba (ADR-050). El correo de la persona no se guarda aquí.';

/**
 * El aviso que toca en ese instante, o null. `trial` es la única situación de quien no ha contratado: quien contrata
 * durante su prueba pasa a `active`, y los cobros fallidos los avisa Stripe.
 */
create function private.trial_notice_kind(p_sub private.subscriptions, p_at timestamptz)
returns text language sql stable set search_path = '' as $$
  select case
    when p_sub.status is distinct from 'trial' or p_sub.suspended_at is not null or p_at >= d.redeem_from then null
    when p_at >= d.redeem_from - interval '48 hours' then 'redeem_soon'
    when p_at >= d.grace_from then 'trial_ended'
    when p_at >= d.grace_from - interval '24 hours' then 'one_day'
    when p_at >= d.grace_from - interval '72 hours' then 'three_days' end
  from private.subscription_dates(p_sub) d
$$;

/** Personas dueñas activas con correo confirmado, y el aviso que les toca ahora. Nunca clientes ni personal. */
create function private.trial_notice_targets(p_at timestamptz)
returns table (business_id uuid, slug text, name text, user_id uuid, email text, kind text, trial_ends_at timestamptz, redeem_from timestamptz, closed_from timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id, b.slug, b.name, u.id, u.email::text, k.kind, s.trial_ends_at, d.redeem_from, d.closed_from
  from private.subscriptions s
  cross join lateral (select private.trial_notice_kind(s, p_at) as kind) k
  cross join lateral private.subscription_dates(s) d
  join public.businesses b on b.id = s.business_id and not b.is_demo
  join public.staff_members m on m.business_id = b.id and m.role = 'owner' and m.active
  join auth.users u on u.id = m.user_id and u.email_confirmed_at is not null and coalesce(u.email, '') <> ''
  where s.status = 'trial' and k.kind is not null
$$;

/** A quién falta avisar. Solo lee. `p_slugs` limita a esos negocios, para probarlo antes de encenderlo para todos. */
create function public.trial_notices_due(p_limit integer default 50, p_slugs text[] default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with due as (
    select t.business_id, t.user_id, t.trial_ends_at, n.retry_at
    from private.trial_notice_targets(now()) t
    left join private.trial_notices n on n.business_id = t.business_id and n.user_id = t.user_id and n.kind = t.kind and n.trial_ends_at = t.trial_ends_at
    where (p_slugs is null or t.slug = any (p_slugs))
      and (n.id is null or (n.status = 'pending' and (n.retry_at is null or n.retry_at <= now()) and (n.lease_until is null or n.lease_until <= now())))
  )
  select jsonb_build_object('ok', true, 'total', (select count(*) from due),
    -- Los que ya fallaron van al final: no le quitan el turno a quien no ha recibido nada.
    'items', coalesce((select jsonb_agg(jsonb_build_object('business_id', x.business_id, 'user_id', x.user_id))
      from (select * from due order by retry_at nulls first, trial_ends_at, business_id, user_id limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb))
$$;

/**
 * Aparta el aviso vigente de esa persona y devuelve lo necesario para escribirlo. Todo se vuelve a comprobar aquí,
 * justo antes de enviar: si contrató, la suspendieron o dejó de ser dueña desde que se hizo la lista, no hay aviso.
 */
create function public.trial_notice_begin(p_business_id uuid, p_user_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_t record;
  v_n private.trial_notices;
  v_now timestamptz;
begin
  select * into v_t from private.trial_notice_targets(clock_timestamp()) t where t.business_id = p_business_id and t.user_id = p_user_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_due'); end if;
  insert into private.trial_notices (business_id, user_id, kind, trial_ends_at) values (p_business_id, p_user_id, v_t.kind, v_t.trial_ends_at)
    on conflict (business_id, user_id, kind, trial_ends_at) do nothing;
  select * into v_n from private.trial_notices
    where business_id = p_business_id and user_id = p_user_id and kind = v_t.kind and trial_ends_at = v_t.trial_ends_at for update;
  v_now := clock_timestamp();
  if v_n.status <> 'pending' then return jsonb_build_object('ok', false, 'code', 'done'); end if;
  if v_n.lease_until > v_now then return jsonb_build_object('ok', false, 'code', 'busy'); end if;
  if v_n.retry_at > v_now then return jsonb_build_object('ok', false, 'code', 'waiting'); end if;
  -- El proveedor recuerda la llave 24 horas. Pasado ese plazo, repetir un envío que no supimos si salió podría duplicarlo.
  if v_n.attempts >= 8 or v_n.unconfirmed_since < v_now - interval '23 hours' then
    update private.trial_notices set status = 'failed', lease_token = null, lease_until = null, last_error = coalesce(last_error, 'not_confirmed'), last_error_at = v_now
      where id = v_n.id;
    return jsonb_build_object('ok', false, 'code', 'gave_up');
  end if;
  update private.trial_notices set lease_token = gen_random_uuid(), lease_until = v_now + interval '60 seconds', claimed_at = v_now, attempts = attempts + 1,
    unconfirmed_since = coalesce(unconfirmed_since, v_now) where id = v_n.id returning * into v_n;
  return jsonb_build_object('ok', true, 'id', v_n.id, 'token', v_n.lease_token, 'email', v_t.email, 'kind', v_t.kind, 'business_name', v_t.name,
    'trial_ends_at', v_t.trial_ends_at, 'redeem_from', v_t.redeem_from, 'closed_from', v_t.closed_from);
end $$;

/**
 * Resultado del intento: `sent`; `rejected`, este correo nunca va a salir; `retry`, falla pasajera; `blocked`, el servicio
 * de correo no acepta nada (llave, dominio o cuota) y no cuenta como intento. `p_certain`: consta que no se envió.
 */
create function public.trial_notice_finish(p_id uuid, p_token uuid, p_outcome text, p_error text default null, p_certain boolean default false, p_wait_seconds integer default 0)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_n private.trial_notices;
  v_now timestamptz;
  v_failed boolean;
begin
  if coalesce(p_outcome, '') not in ('sent', 'rejected', 'retry', 'blocked') then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  select * into v_n from private.trial_notices where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  v_now := clock_timestamp();
  -- Un envío confirmado se anota siempre, aunque haya tardado más que su apartado.
  if p_outcome = 'sent' then
    update private.trial_notices set status = 'sent', sent_at = coalesce(sent_at, v_now), last_error = null, last_error_at = null, retry_at = null,
      lease_token = null, lease_until = null, unconfirmed_since = null where id = p_id;
    return jsonb_build_object('ok', true, 'status', 'sent');
  end if;
  if v_n.status <> 'pending' or v_n.lease_token is distinct from p_token then return jsonb_build_object('ok', false, 'code', 'lease_lost'); end if;
  v_failed := p_outcome = 'rejected' or (p_outcome = 'retry' and v_n.attempts >= 8);
  update private.trial_notices set
    status = case when v_failed then 'failed' else 'pending' end,
    attempts = attempts - case when p_outcome = 'blocked' then 1 else 0 end,
    last_error = case when p_error ~ '^[a-z0-9_]{1,60}$' then p_error else 'unknown' end, last_error_at = v_now,
    retry_at = case when v_failed then null else v_now + greatest(
      make_interval(secs => least(greatest(coalesce(p_wait_seconds, 0), 0), 86400)),
      case when p_outcome = 'blocked' then interval '30 minutes' else interval '15 minutes' * power(2, v_n.attempts - 1) end) end,
    -- Solo se olvida la duda si nació en este intento y consta que no salió.
    unconfirmed_since = case when p_certain and unconfirmed_since = claimed_at then null else unconfirmed_since end,
    lease_token = null, lease_until = null
    where id = p_id;
  return jsonb_build_object('ok', true, 'status', case when v_failed then 'failed' else 'pending' end);
end $$;

/** Para el panel: cuántos no han salido en 7 días y cuándo salió el último. Sin correos ni nombres. */
create function public.platform_trial_notices_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.notices_view', 120, 600);
begin
  if v_guard is not null then return v_guard; end if;
  return (select jsonb_build_object('ok', true,
      'failed', count(*) filter (where n.last_error_at > now() - interval '7 days' and n.status = 'failed'),
      'pending', count(*) filter (where n.last_error_at > now() - interval '7 days' and n.status = 'pending'),
      'last_sent_at', max(n.sent_at))
    from private.trial_notices n);
end $$;

revoke all on function
  private.trial_notice_kind(private.subscriptions, timestamptz), private.trial_notice_targets(timestamptz),
  public.trial_notices_due(integer, text[]), public.trial_notice_begin(uuid, uuid),
  public.trial_notice_finish(uuid, uuid, text, text, boolean, integer), public.platform_trial_notices_status()
from public, anon, authenticated, service_role;
grant execute on function
  public.trial_notices_due(integer, text[]), public.trial_notice_begin(uuid, uuid),
  public.trial_notice_finish(uuid, uuid, text, text, boolean, integer)
to service_role;
grant execute on function public.platform_trial_notices_status() to authenticated;

reset lock_timeout;
notify pgrst, 'reload schema';
