-- ADR-043: suscripción por negocio y registro autoservicio.
--
-- Qué hace
--   1. `private.subscriptions`: una fila por negocio. Los negocios que ya existen quedan en CORTESÍA
--      (sin vencimiento): aplicar esta migración no suspende a nadie.
--   2. El acceso (completo, gracia, solo canje, cerrado) se calcula al consultar, con fechas absolutas.
--      No hay cron ni columna de "vencido" que pueda quedarse atrasada.
--   3. Cada RPC de escritura lo comprueba. `private.subscriptions` no se expone por la API.
--   4. Registro autoservicio (`signup_create_business`), con un interruptor global que nace CERRADO.
--   5. Retira `create_demo_business`: la reemplaza el registro.
--
-- Orden: primero esta migración y después la app (docs/despliegue.md). No borra datos.
-- Reversión: docs/despliegue.md. Conservar las tablas; no borrar `private.business_signups`, que es la
-- constancia de aceptación de los términos.

set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Datos
-- ---------------------------------------------------------------------------
create table private.subscriptions (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  status text not null check (status in ('trial', 'courtesy', 'active', 'past_due', 'canceled')),
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  past_due_since timestamptz,
  cancel_at_period_end boolean not null default false,
  ended_at timestamptz,
  -- Aparte de `status`: al reactivar, la prueba o el pago siguen donde iban.
  suspended_at timestamptz,
  -- Los llena el paso de pagos. Aquí nunca se guardan datos de tarjeta.
  external_customer_id text unique check (length(external_customer_id) between 1 and 255),
  external_subscription_id text unique check (length(external_subscription_id) between 1 and 255),
  -- Sube en cada cambio: quien decide viendo datos viejos recibe `stale_state`.
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscriptions_trial_needs_end check (status <> 'trial' or trial_ends_at is not null),
  constraint subscriptions_past_due_needs_start check (status <> 'past_due' or past_due_since is not null),
  constraint subscriptions_canceled_needs_end check (status <> 'canceled' or ended_at is not null),
  constraint subscriptions_scheduled_needs_end check (not cancel_at_period_end or current_period_end is not null)
);
comment on table private.subscriptions is
  'Estado de pago de cada negocio (ADR-043). Un negocio sin fila se trata como cerrado. Solo la escriben el alta, el panel de plataforma y billing_sync_subscription.';

create table private.platform_settings (
  id boolean primary key default true check (id),
  signups_open boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into private.platform_settings default values;

create table private.business_signups (
  -- Sin llave foránea: borrar la cuenta no debe dar derecho a otra prueba.
  user_id uuid primary key,
  email_hash text not null unique,
  business_id uuid references public.businesses (id) on delete set null,
  request_hash text not null,
  terms_version text not null,
  privacy_version text not null,
  accepted_at timestamptz not null default now()
);
create index business_signups_business_idx on private.business_signups (business_id);
comment on table private.business_signups is
  'Una prueba por persona y constancia de los textos legales aceptados (ADR-043). El correo se guarda solo como huella.';

alter table private.subscriptions enable row level security;
alter table private.platform_settings enable row level security;
alter table private.business_signups enable row level security;
revoke all on private.subscriptions, private.platform_settings, private.business_signups
  from public, anon, authenticated, service_role;

create trigger subscriptions_touch before update on private.subscriptions
  for each row execute function private.touch_updated_at();
create trigger platform_settings_touch before update on private.platform_settings
  for each row execute function private.touch_updated_at();

insert into private.subscriptions (business_id, status) select id, 'courtesy' from public.businesses;

-- El detalle del panel muestra los últimos cambios de un negocio sin recorrer la bitácora.
create index audit_log_subscription_idx on public.audit_log (entity_id, id desc) where action = 'platform.subscription_set';

-- ---------------------------------------------------------------------------
-- 2. Acceso efectivo
-- ---------------------------------------------------------------------------
-- Plazos en horas exactas (14, 7 y 60 días de 24 h): el resultado no depende de la zona horaria de la sesión.
-- Cada fecha es el PRIMER instante del estado nuevo. Con varias causas gana la más restrictiva.
create function private.subscription_dates(p_sub private.subscriptions,
  out grace_from timestamptz, out redeem_from timestamptz, out closed_from timestamptz)
language plpgsql stable set search_path = '' as $$
declare
  v_end timestamptz := case when p_sub.status = 'canceled' then p_sub.ended_at
                            when p_sub.cancel_at_period_end and p_sub.status in ('active', 'past_due') then p_sub.current_period_end end;
begin
  grace_from := case p_sub.status when 'trial' then p_sub.trial_ends_at when 'past_due' then p_sub.past_due_since end;
  -- `least` ignora los nulos. Cancelar o suspender no tiene gracia: pasa directo a solo canje.
  redeem_from := least(grace_from + interval '168 hours', v_end, p_sub.suspended_at);
  closed_from := least(grace_from + interval '1608 hours', v_end + interval '1440 hours', p_sub.suspended_at + interval '1440 hours');
end $$;

create function private.subscription_access(p_sub private.subscriptions, p_at timestamptz)
returns text language sql stable set search_path = '' as $$
  select case
    when p_sub.business_id is null or p_at >= d.closed_from then 'closed'
    when p_at >= d.redeem_from then 'redeem_only'
    when p_at >= d.grace_from then 'grace'
    else 'full' end
  from private.subscription_dates(p_sub) d
$$;

/** Estado para mostrar y filtrar. No decide permisos. */
create function private.subscription_state(p_sub private.subscriptions, p_at timestamptz)
returns text language sql stable set search_path = '' as $$
  select case
    when p_sub.suspended_at is not null then 'suspended'
    when a.access <> 'full' then a.access
    when p_sub.status = 'active' and p_sub.cancel_at_period_end then 'cancel_scheduled'
    else p_sub.status end
  from (select private.subscription_access(p_sub, p_at) as access) a
$$;

/** Para lecturas: no bloquea. */
create function private.business_access(p_business_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select private.subscription_access(s, now()) from private.subscriptions s where s.business_id = p_business_id), 'closed')
$$;

/**
 * Para escrituras: verdadero si el negocio NO puede hacer lo pedido. `full` = todo; `redeem` = solo canjes.
 * El candado compartido hace que un cambio de estado espere a la operación en curso, y que la siguiente ya lo vea.
 * Orden: cliente, tarjeta, SUSCRIPCIÓN, código. Quien la modifica no toma ningún otro candado después, así que
 * no hay forma de cerrar un ciclo.
 */
create function private.subscription_blocks(p_business_id uuid, p_need text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sub private.subscriptions;
  v_access text;
begin
  select * into v_sub from private.subscriptions where business_id = p_business_id for share;
  -- Hora posterior al candado: la espera pudo cruzar una frontera.
  v_access := private.subscription_access(v_sub, clock_timestamp());
  return case p_need when 'full' then v_access not in ('full', 'grace') when 'redeem' then v_access = 'closed' else true end;
end $$;

/** Lo único que ve el cliente final: nada de pagos. */
create function private.program_state(p_business_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when a in ('full', 'grace') then 'open' else a end from private.business_access(p_business_id) a
$$;

/** Vista para el dueño y el panel. Sin identificadores externos. */
create function private.subscription_json(p_business_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'state', private.subscription_state(s, now()), 'access', private.subscription_access(s, now()),
    'trial_ends_at', s.trial_ends_at, 'current_period_end', s.current_period_end,
    'grace_from', d.grace_from, 'redeem_from', d.redeem_from, 'closed_from', d.closed_from)
  from private.subscriptions s, private.subscription_dates(s) d where s.business_id = p_business_id
$$;

-- ---------------------------------------------------------------------------
-- 3. Compuerta en las RPC existentes
-- ---------------------------------------------------------------------------
-- Se inserta la comprobación en la definición VIGENTE en vez de volver a copiar unas 1 500 líneas: lo revisable
-- es lo que cambia. Cada ancla es una línea que debe aparecer exactamente una vez; si no, la migración se
-- detiene y no cambia nada. Los permisos de cada función se conservan.
do $patch$
declare
  r record;
  v_def text;
begin
  for r in
    select * from (values
    -- Sellos: después de cliente y tarjeta, antes de gastar el apartado.
    ('public.add_stamp(uuid,text,integer,text)',
     '  perform 1 from public.scan_tokens where id = v_hold.id and consumed_at is null and expires_at > clock_timestamp() for update;',
     $a$  if private.subscription_blocks(v_branch.business_id, 'full') then
    return private.reject(v_branch.business_id, 'ledger.earn', 'subscription_required', 'card', v_card.id::text);
  end if;
@@$a$),
    -- Canje: la tarjeta se bloquea antes que el código, como en el resto.
    ('public.redeem_reward(uuid,text,text)',
     '  update public.scan_tokens',
     $a$  perform 1 from public.loyalty_cards where id = (
    select t.card_id from public.scan_tokens t
    where t.token_hash = p_scan_token_hash and t.business_id = v_branch.business_id) for update;
  if private.subscription_blocks(v_branch.business_id, 'redeem') then
    return private.reject(v_branch.business_id, 'ledger.redeem', 'subscription_required');
  end if;
@@$a$),
    -- Escanear no gasta el código si el negocio no puede usarlo.
    ('public.staff_claim_card(uuid,text,text)',
     '  update public.scan_tokens',
     $a$  if private.subscription_blocks(v_branch.business_id, case when exists (
       select 1 from public.scan_tokens t
       where t.token_hash = p_token_hash and t.business_id = v_branch.business_id and t.purpose = 'identify')
     then 'full' else 'redeem' end) then
    return private.reject(v_branch.business_id, 'card.claim', 'subscription_required');
  end if;
@@$a$),
    ('public.issue_scan_token(uuid,public.scan_token_purpose,text,integer)',
     $a$  if p_purpose = 'redeem' and v_card.rewards_balance < 1 then$a$,
     $a$  if private.subscription_blocks(v_card.business_id, case when p_purpose = 'redeem' then 'redeem' else 'full' end) then
    return jsonb_build_object('ok', false, 'code', 'program_paused');
  end if;
@@$a$),
    ('public.adjust_stamps(uuid,integer,text,text)',
     '  select * into v_card from public.loyalty_cards where id = p_card_id for update;',
     $a$  perform 1 from public.customers where id = v_card.customer_id for key share;
@@
  if private.subscription_blocks(v_card.business_id, 'full') then
    return private.reject(v_card.business_id, 'ledger.adjust', 'subscription_required', 'card', p_card_id::text);
  end if;$a$),
    -- En solo canje se puede deshacer un canje equivocado (devuelve la recompensa al cliente); nada más.
    ('public.reverse_ledger_event(uuid,text,text,public.purchase_status)',
     '  select * into v_card from public.loyalty_cards where id = v_event.card_id for update;',
     $a$  perform 1 from public.customers where id = v_event.customer_id for key share;
@@
  if private.subscription_blocks(v_event.business_id, case when v_event.event_type = 'redeem' then 'redeem' else 'full' end) then
    return private.reject(v_event.business_id, 'ledger.reverse', 'subscription_required', 'ledger_event', p_event_id::text);
  end if;$a$),
    -- Clientes: quien ya tiene tarjeta entra siempre; solo se detienen las altas. Sin auditoría, como `enrollment_closed`.
    ('public.enroll_customer(text,text,text)',
     '  if (v_name is not null and length(v_name) > 40)',
     $a$  if private.subscription_blocks(v_business.id, 'full') then
    return jsonb_build_object('ok', false, 'code', 'program_paused');
  end if;
@@$a$),
    ('public.enroll_customer_with_birthday(text,text,text,integer,integer,boolean,text)',
     $a$  if not coalesce((v_pref->>'ok')::boolean, false) then raise exception 'birthday preference failed'; end if;$a$,
     $a$  if v_pref->>'code' = 'program_paused' then return v_result; end if; -- ya tenía tarjeta: entra sin cambiar su cumpleaños
@@$a$),
    ('public.reactivate_my_customer_account(text,text)',
     $a$  if not found then return jsonb_build_object('ok',false,'code','not_disabled'); end if;$a$,
     $a$@@
  if private.subscription_blocks(v_customer.business_id, 'redeem') then
    return jsonb_build_object('ok',false,'code','program_paused'); end if;$a$),
    -- Retirar el consentimiento (más arriba en la función) sigue siendo posible siempre.
    ('public.set_my_birthday_offer(text,integer,integer,boolean,text)',
     '  v_max_day := case p_month when 2 then 29 when 4 then 30 when 6 then 30 when 9 then 30 when 11 then 30',
     $a$  if private.subscription_blocks(v_customer.business_id, 'full') then
    return jsonb_build_object('ok', false, 'code', 'program_paused');
  end if;
@@$a$),
    -- Personal: quitar accesos siempre se puede; sumar personas, no.
    ('public.invite_staff(uuid,text,text,public.staff_role,uuid[])',
     $a$  if not private.rate_limit_allow('invite:' || auth.uid(), 30, 3600) then$a$,
     $a$  if private.subscription_blocks(p_business_id, 'full') then
    return private.reject(p_business_id, 'staff.invite', 'subscription_required');
  end if;
@@$a$),
    ('public.claim_staff_invitations()',
     '    insert into public.staff_members (business_id, user_id, role, display_name)',
     $a$    -- La del dueño se acepta siempre: es quien puede regularizar el negocio. Las demás quedan pendientes.
    if v_inv.role <> 'owner' and private.subscription_blocks(v_inv.business_id, 'full') then continue; end if;
@@$a$),
    ('public.update_staff_member(uuid,public.staff_role,boolean,uuid[])',
     $a$  v_before := jsonb_build_object('role', v_target.role, 'active', v_target.active,$a$,
     $a$  if not v_target.active and coalesce(p_active, true) and private.subscription_blocks(v_target.business_id, 'full') then
    return private.reject(v_target.business_id, 'staff.update', 'subscription_required', 'staff_member', p_staff_member_id::text);
  end if;
@@$a$),
    -- Configuración.
    ('public.upsert_branch(uuid,uuid,text,text,text,boolean)',
     '  if p_branch_id is not null then',
     $a$  if private.subscription_blocks(p_business_id, 'full') then
    return private.reject(p_business_id, 'branch.upsert', 'subscription_required');
  end if;
@@$a$),
    ('public.publish_campaign_version(uuid,jsonb,text)',
     '  perform 1 from public.campaigns where id = p_campaign_id for update;',
     $a$  if private.subscription_blocks(v_campaign.business_id, 'full') then
    return private.reject(v_campaign.business_id, 'campaign.publish', 'subscription_required', 'campaign', p_campaign_id::text);
  end if;
@@$a$),
    ('public.set_business_brand(uuid,text,text,text,text,text,text,text,text)',
     '  select * into v_old from public.businesses where id = p_business_id for update;',
     $a$  if private.subscription_blocks(p_business_id, 'full') then
    return private.reject(p_business_id, 'business.brand_set', 'subscription_required');
  end if;
@@$a$),
    -- Con el registro de clientes abierto no se puede vaciar el aviso que se exigió para abrirlo.
    ('public.set_business_brand(uuid,text,text,text,text,text,text,text,text)',
     $a$  if v_new.name is null or v_new.name ~ '[<>[:cntrl:]]' then$a$,
     $a$  if v_old.customer_enrollment_open and (
       (v_old.privacy_responsible is not null and v_new.privacy_responsible is null)
       or (v_old.privacy_address is not null and v_new.privacy_address is null)
       or (v_old.privacy_email is not null and v_new.privacy_email is null)) then
    return jsonb_build_object('ok', false, 'code', 'privacy_incomplete');
  end if;
@@$a$),
    ('public.set_business_card_theme(uuid,text,text,text,text)',
     '  select card_logo_path into v_previous_logo from public.businesses where id = p_business_id for update;',
     $a$  if private.subscription_blocks(p_business_id, 'full') then
    return private.reject(p_business_id, 'business.card_theme_set', 'subscription_required');
  end if;
@@$a$),
    -- Lecturas: agregan el estado. El personal que no es dueño no recibe fechas ni la gracia.
    ('public.get_staff_context()',
     '          b.is_demo,',
     $a$@@
          case when sm.role = 'owner' then private.business_access(b.id)
            else case private.program_state(b.id) when 'open' then 'full' else private.program_state(b.id) end end as access,
          case when sm.role = 'owner' and private.mfa_satisfied() then private.subscription_json(b.id) end as subscription,$a$),
    ('public.get_staff_context()',
     '    where u.id = v_uid and u.email_confirmed_at is not null and i.accepted_at is null and i.revoked_at is null',
     $a$@@
      and (i.role = 'owner' or private.program_state(i.business_id) = 'open')$a$),
    ('public.get_my_card(text)',
     $a$    'card', jsonb_build_object($a$,
     $a$    'program', private.program_state(v_card.business_id),
@@$a$),
    ('public.get_public_business(text)',
     $a$        'customer_enrollment_open', b.customer_enrollment_open,$a$,
     $a$@@
        'program', private.program_state(b.id),$a$),
    ('public.platform_get_business(uuid)',
     $a$    'has_owner', private.has_active_owner(v_b.id),$a$,
     $a$@@
    'subscription', private.platform_subscription_json(v_b.id),$a$),
    ('public.platform_change_slug(uuid,text)',
     $a$  if v_old = p_slug then return jsonb_build_object('ok', true, 'slug', p_slug, 'previous_slug', v_old); end if;$a$,
     $a$@@
  if private.slug_reserved(p_slug) then
    return private.reject(p_business_id, 'platform.slug_change', 'slug_reserved', 'business', p_business_id::text);
  end if;$a$)
    ) as t (fn, anchor, body)
  loop
    v_def := pg_catalog.pg_get_functiondef(r.fn::pg_catalog.regprocedure);
    if (length(v_def) - length(replace(v_def, r.anchor, ''))) / length(r.anchor) <> 1 then
      raise exception 'suscripciones: % no tiene la forma esperada; no se cambió nada', r.fn;
    end if;
    execute replace(v_def, r.anchor, replace(r.body, '@@', r.anchor));
  end loop;
end $patch$;

-- ---------------------------------------------------------------------------
-- 4. Alta de negocios: una sola función para el panel y el registro
-- ---------------------------------------------------------------------------
create function private.slug_reserved(p_slug text) returns boolean
language sql immutable set search_path = '' as $$
  select p_slug ~ '^(loyalty|iautomexa)(-|$)' or p_slug = any (array[
    'admin', 'administrador', 'api', 'app', 'auth', 'ayuda', 'barra', 'c', 'contacto', 'cuenta', 'demo', 'en', 'entrar',
    'facturacion', 'inicio', 'legal', 'login', 'mail', 'movimientos', 'negocio', 'negocios', 'null', 'pago', 'pagos',
    'personal', 'plataforma', 'precios', 'privacidad', 'registro', 'robots', 'seguridad', 'signup', 'sin-acceso', 'sitemap',
    'soporte', 'static', 'status', 'stripe', 'suscripcion', 'suscripciones', 'tarjeta', 'terminos', 'undefined', 'webhook',
    'webhooks', 'www'])
$$;

/**
 * Crea negocio, sucursal, programa y prueba de 14 días. Los rechazos se lanzan con el código como mensaje
 * (`PL001`): quien llama los atrapa en una subtransacción y no queda nada a medias.
 */
create function private.create_business(p_name text, p_slug text, p_branch_name text, p_stamps_required integer, p_reward_description text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_business_id uuid;
  v_campaign_id uuid;
begin
  if not private.is_plain_text(btrim(p_name), 2, 120) or not private.is_plain_text(btrim(p_branch_name), 2, 120)
     or not private.is_plain_text(btrim(p_reward_description), 3, 160)
     or p_stamps_required is null or p_stamps_required not between 1 and 50
     or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 60 then
    raise exception using errcode = 'PL001', message = 'invalid_request';
  end if;
  if private.slug_reserved(p_slug) then raise exception using errcode = 'PL001', message = 'slug_reserved'; end if;

  begin
    insert into public.businesses (slug, name, is_demo) values (p_slug, btrim(p_name), false) returning id into v_business_id;
  exception when unique_violation then
    raise exception using errcode = 'PL001', message = 'slug_taken';
  end;
  insert into public.branches (business_id, slug, name) values (v_business_id, 'principal', btrim(p_branch_name));
  insert into public.campaigns (business_id, name) values (v_business_id, 'Programa de visitas') returning id into v_campaign_id;
  insert into public.campaign_versions (campaign_id, business_id, version, name, reward_description, stamps_required, change_reason)
  values (v_campaign_id, v_business_id, 1, 'Programa de visitas', btrim(p_reward_description), p_stamps_required, 'Configuración inicial');
  insert into private.subscriptions (business_id, status, trial_ends_at) values (v_business_id, 'trial', now() + interval '336 hours');
  return v_business_id;
end $$;

create or replace function public.platform_create_business(
  p_name text, p_slug text, p_branch_name text, p_stamps_required integer, p_reward_description text, p_owner_name text, p_owner_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.business_create', 20, 3600);
  v_business_id uuid;
  v_error text;
begin
  if v_guard is not null then return v_guard; end if;
  begin
    v_business_id := private.create_business(p_name, p_slug, p_branch_name, p_stamps_required, p_reward_description);
    v_error := private.create_owner_invitation(v_business_id, p_owner_email, p_owner_name);
    if v_error is not null then raise exception using errcode = 'PL001', message = v_error; end if;
  exception when sqlstate 'PL001' then v_error := sqlerrm;
  end;
  if v_error is not null then return private.reject(null, 'platform.business_create', v_error); end if;
  perform private.audit(v_business_id, 'platform.business_create', 'business', v_business_id::text, 'success', jsonb_build_object('slug', p_slug));
  return jsonb_build_object('ok', true, 'business_id', v_business_id, 'slug', p_slug);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Registro autoservicio
-- ---------------------------------------------------------------------------
create function public.get_signup_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'open', coalesce((select signups_open from private.platform_settings), false))
$$;

/**
 * Antes de que el navegador pida el código a Supabase Auth. Limita por correo y por IP, y responde lo mismo
 * tenga o no cuenta ese correo: ni siquiera lo consulta.
 */
create function public.request_signup_code(p_email text, p_client_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 254
     or p_client_hash is null or p_client_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  if not coalesce((select signups_open from private.platform_settings), false) then
    return jsonb_build_object('ok', false, 'code', 'signup_closed');
  end if;
  if not private.rate_limit_allow('signup_otp_email:' || md5(v_email), 5, 3600)
     or not private.rate_limit_allow('signup_otp_client:' || p_client_hash, 20, 3600) then
    return jsonb_build_object('ok', false, 'code', 'rate_limited');
  end if;
  return jsonb_build_object('ok', true);
end $$;

/** Mismo buzón = misma persona: sin mayúsculas ni «+etiqueta», y sin puntos en Gmail. */
create function private.signup_email_hash(p_email text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(
    case when d in ('gmail.com', 'googlemail.com') then replace(u, '.', '') || '@gmail.com' else u || '@' || d end, 'UTF8')), 'hex')
  from (select split_part(split_part(lower(btrim(p_email)), '@', 1), '+', 1) as u, split_part(lower(btrim(p_email)), '@', 2) as d) x
$$;

create function public.signup_create_business(
  p_owner_name text, p_name text, p_slug text, p_branch_name text, p_stamps_required integer, p_reward_description text,
  p_terms_version text, p_privacy_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_hash text;
  v_request text;
  v_prev private.business_signups;
  v_open boolean;
  v_business_id uuid;
  v_error text;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  select u.email into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if coalesce(v_email, '') = '' then return jsonb_build_object('ok', false, 'code', 'email_unverified'); end if;
  if not private.mfa_satisfied() then return jsonb_build_object('ok', false, 'code', 'mfa_required'); end if;
  if not private.rate_limit_allow('signup_create:' || v_uid, 20, 3600) then
    return private.reject(null, 'signup.business_create', 'rate_limited');
  end if;

  v_hash := private.signup_email_hash(v_email);
  v_request := encode(sha256(convert_to(jsonb_build_array(btrim(p_owner_name), btrim(p_name), p_slug, btrim(p_branch_name),
    p_stamps_required, btrim(p_reward_description))::text, 'UTF8')), 'hex');
  -- Doble envío, dos pestañas o dos cuentas con el mismo buzón: de una en una.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('signup:' || v_hash, 0));

  select * into v_prev from private.business_signups where user_id = v_uid;
  if v_prev.business_id is not null and v_prev.request_hash = v_request then
    return jsonb_build_object('ok', true, 'replayed', true, 'business_id', v_prev.business_id,
      'slug', (select slug from public.businesses where id = v_prev.business_id));
  end if;
  -- `for share`: cerrar el registro espera a las altas en curso y detiene las siguientes.
  select signups_open into v_open from private.platform_settings for share;
  if v_open is not true then return private.reject(null, 'signup.business_create', 'signup_closed'); end if;
  if exists (select 1 from private.platform_admins a where a.user_id = v_uid and a.active) then
    return private.reject(null, 'signup.business_create', 'owner_is_platform_admin');
  end if;
  -- También cuenta la prueba de un negocio que le dio de alta el administrador.
  if v_prev.user_id is not null or exists (select 1 from private.business_signups where email_hash = v_hash)
     or exists (select 1 from public.staff_members sm join private.subscriptions s on s.business_id = sm.business_id
                where sm.user_id = v_uid and sm.role = 'owner' and sm.active and s.trial_ends_at is not null) then
    return private.reject(null, 'signup.business_create', 'trial_used');
  end if;
  if not private.is_plain_text(btrim(p_owner_name), 1, 80)
     or coalesce(p_terms_version, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(-borrador)?$'
     or coalesce(p_privacy_version, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(-borrador)?$' then
    return private.reject(null, 'signup.business_create', 'invalid_request');
  end if;

  begin
    v_business_id := private.create_business(p_name, p_slug, p_branch_name, p_stamps_required, p_reward_description);
    insert into public.staff_members (business_id, user_id, role, display_name) values (v_business_id, v_uid, 'owner', btrim(p_owner_name));
    insert into private.business_signups (user_id, email_hash, business_id, request_hash, terms_version, privacy_version)
    values (v_uid, v_hash, v_business_id, v_request, p_terms_version, p_privacy_version);
  exception
    when sqlstate 'PL001' then v_error := sqlerrm;
    -- La misma cuenta con el correo recién cambiado no comparte candado; la llave sí la detiene.
    when unique_violation then v_error := 'trial_used';
  end;
  if v_error is not null then return private.reject(null, 'signup.business_create', v_error); end if;
  perform private.audit(v_business_id, 'signup.business_create', 'business', v_business_id::text, 'success',
    jsonb_build_object('slug', p_slug, 'terms_version', p_terms_version, 'privacy_version', p_privacy_version));
  return jsonb_build_object('ok', true, 'replayed', false, 'business_id', v_business_id, 'slug', p_slug);
end $$;

/** Mismos requisitos para el panel y para el dueño: datos de privacidad completos y revisión legal confirmada. */
create function private.set_enrollment(p_business_id uuid, p_open boolean, p_legal_reviewed boolean, p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_b public.businesses;
begin
  if p_open is null then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  select * into v_b from public.businesses where id = p_business_id for no key update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if p_open then
    if coalesce(btrim(v_b.privacy_responsible), '') = '' or coalesce(btrim(v_b.privacy_address), '') = ''
       or coalesce(btrim(v_b.privacy_email), '') = '' then
      return private.reject(v_b.id, p_action, 'privacy_incomplete', 'business', v_b.id::text);
    end if;
    if p_legal_reviewed is not true then
      return private.reject(v_b.id, p_action, 'legal_review_required', 'business', v_b.id::text);
    end if;
  end if;
  if v_b.customer_enrollment_open = p_open then return jsonb_build_object('ok', true, 'enrollment_open', p_open); end if;
  update public.businesses set customer_enrollment_open = p_open where id = v_b.id;
  perform private.audit(v_b.id, p_action, 'business', v_b.id::text, 'success',
    jsonb_build_object('open', p_open) || case when p_open then '{"legal_review_confirmed": true}'::jsonb else '{}'::jsonb end);
  return jsonb_build_object('ok', true, 'enrollment_open', p_open);
end $$;

create or replace function public.platform_set_enrollment(p_business_id uuid, p_open boolean, p_legal_reviewed boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.enrollment_set', 30, 3600);
begin
  if v_guard is not null then return v_guard; end if;
  return private.set_enrollment(p_business_id, p_open, p_legal_reviewed, 'platform.enrollment_set');
end $$;

/** El dueño abre o cierra el registro de sus clientes. Es el responsable de esos datos (ADR-033, ADR-043). */
create function public.set_customer_enrollment(p_business_id uuid, p_open boolean, p_legal_reviewed boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  if private.staff_role_in(p_business_id) is distinct from 'owner'::public.staff_role then
    return private.reject(p_business_id, 'business.enrollment_set', 'forbidden');
  end if;
  if not private.rate_limit_allow('enrollment_set:' || auth.uid(), 30, 3600) then
    return private.reject(p_business_id, 'business.enrollment_set', 'rate_limited');
  end if;
  -- Cerrar siempre se puede.
  if p_open and private.subscription_blocks(p_business_id, 'full') then
    return private.reject(p_business_id, 'business.enrollment_set', 'subscription_required');
  end if;
  return private.set_enrollment(p_business_id, p_open, p_legal_reviewed, 'business.enrollment_set');
end $$;

drop function public.create_demo_business(text, text, text);

-- ---------------------------------------------------------------------------
-- 6. Panel de plataforma
-- ---------------------------------------------------------------------------
create function private.platform_subscription_json(p_business_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.subscription_json(s.business_id) || jsonb_build_object(
    'version', s.version, 'status', s.status, 'suspended_at', s.suspended_at,
    'billing_managed', s.external_subscription_id is not null and s.status in ('active', 'past_due'),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('action', h.details ->> 'action', 'reason', h.details ->> 'reason', 'at', h.created_at) order by h.id desc)
      from (select id, details, created_at from public.audit_log
            where action = 'platform.subscription_set' and entity_id = s.business_id::text and outcome = 'success'
            order by id desc limit 5) h), '[]'::jsonb))
  from private.subscriptions s where s.business_id = p_business_id
$$;

create function public.platform_set_signups(p_open boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.signups_set', 30, 3600);
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_guard is not null then return v_guard; end if;
  if p_open is null or not private.is_plain_text(v_reason, 5, 300) then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  update private.platform_settings set signups_open = p_open where signups_open <> p_open;
  if found then
    perform private.audit(null, 'platform.signups_set', 'platform', null, 'success', jsonb_build_object('open', p_open, 'reason', v_reason));
  end if;
  return jsonb_build_object('ok', true, 'open', p_open);
end $$;

/**
 * Acciones: extend_trial (con días), courtesy, suspend y resume. La bitácora va sin negocio a propósito: su
 * personal no debe leer motivos de pago, y así no se toma ningún candado sobre `businesses`.
 */
create function public.platform_set_subscription(p_business_id uuid, p_action text, p_reason text, p_version integer, p_days integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.subscription_set', 60, 3600);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old private.subscriptions;
  v_new private.subscriptions;
  v_error text;
begin
  if v_guard is not null then return v_guard; end if;
  if not private.is_plain_text(v_reason, 5, 300) or p_version is null
     or coalesce(p_action, '') not in ('extend_trial', 'courtesy', 'suspend', 'resume')
     or (p_action = 'extend_trial') <> (p_days is not null) or p_days not between 1 and 90 then
    return private.reject(null, 'platform.subscription_set', 'invalid_request', 'business', p_business_id::text);
  end if;
  select * into v_old from private.subscriptions where business_id = p_business_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;

  v_new := v_old;
  if v_old.version <> p_version then v_error := 'stale_state';
  elsif p_action = 'suspend' then
    if v_old.suspended_at is not null then v_error := 'invalid_state'; end if;
    v_new.suspended_at := now();
  elsif p_action = 'resume' then
    if v_old.suspended_at is null then v_error := 'invalid_state'; end if;
    v_new.suspended_at := null;
  elsif v_old.external_subscription_id is not null and v_old.status in ('active', 'past_due') then
    -- Hay un cobro en curso: se cambia en el proveedor de pagos, o seguiría cobrando.
    v_error := 'billing_managed';
  elsif p_action = 'courtesy' then
    if v_old.status = 'courtesy' then v_error := 'invalid_state'; end if;
    v_new.status := 'courtesy';
  elsif v_old.status in ('trial', 'courtesy') then
    v_new.status := 'trial';
    v_new.trial_ends_at := (case when v_old.status = 'trial' then greatest(v_old.trial_ends_at, now())
      else now() end) + make_interval(hours => 24 * p_days);
  else v_error := 'invalid_state';
  end if;
  if v_error is not null then
    return private.reject(null, 'platform.subscription_set', v_error, 'business', p_business_id::text);
  end if;

  update private.subscriptions set status = v_new.status, trial_ends_at = v_new.trial_ends_at, suspended_at = v_new.suspended_at,
    version = version + 1 where business_id = p_business_id;
  perform private.audit(null, 'platform.subscription_set', 'business', p_business_id::text, 'success',
    jsonb_strip_nulls(jsonb_build_object('action', p_action, 'reason', v_reason, 'days', p_days,
      'before', jsonb_build_object('status', v_old.status, 'trial_ends_at', v_old.trial_ends_at, 'suspended', v_old.suspended_at is not null),
      'after', jsonb_build_object('status', v_new.status, 'trial_ends_at', v_new.trial_ends_at, 'suspended', v_new.suspended_at is not null))));
  return jsonb_build_object('ok', true, 'subscription', private.platform_subscription_json(p_business_id));
end $$;

drop function public.platform_list_businesses(text, integer, integer);
create function public.platform_list_businesses(p_search text default null, p_limit integer default 20, p_offset integer default 0, p_state text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_guard jsonb := private.platform_guard('platform.business_list', 300, 600);
  v_q text := private.search_key(btrim(left(p_search, 120)));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
  v_total integer;
  v_rows jsonb;
begin
  if v_guard is not null then return v_guard; end if;

  with filtro as materialized (
    select b.id, b.created_at from public.businesses b left join private.subscriptions s on s.business_id = b.id
    where (coalesce(v_q, '') = '' or position(v_q in private.search_key(b.name)) > 0 or position(v_q in b.slug) > 0)
      and (p_state is null or coalesce(private.subscription_state(s, now()), 'closed') = p_state)
  ), pagina as materialized (
    select b.id, b.slug, b.name, b.is_demo, b.customer_enrollment_open as enrollment_open, b.created_at
    from public.businesses b where b.id in (select f.id from filtro f order by f.created_at desc, f.id limit v_limit offset v_offset)
  )
  select (select count(*) from filtro), coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id) from (
    select p.*,
      private.subscription_json(p.id) as subscription,
      private.has_active_owner(p.id) as has_owner,
      (select count(*) from public.branches x where x.business_id = p.id and x.active) as branches,
      (select count(*) from public.customers x where x.business_id = p.id and x.status = 'active') as customers,
      (select count(*) from public.loyalty_cards x where x.business_id = p.id) as cards
    from pagina p) t), '[]'::jsonb)
  into v_total, v_rows;

  -- Sin el texto buscado: podría contener un dato personal escrito por error.
  perform private.audit(null, 'platform.business_list', null, null, 'success', jsonb_build_object('search', v_q <> '', 'offset', v_offset));
  return jsonb_build_object('ok', true, 'total', v_total, 'limit', v_limit, 'offset', v_offset, 'businesses', v_rows);
end $$;

-- ---------------------------------------------------------------------------
-- 7. PUNTO DE CONEXIÓN DE PAGOS (paso siguiente)
-- ---------------------------------------------------------------------------
/**
 * Lo llamará el webhook del proveedor de pagos, ya con la firma verificada, con el estado COMPLETO y vigente de
 * la suscripción (consultado al proveedor, no tomado del evento: los avisos pueden llegar en desorden).
 * Repetirlo con los mismos datos no cambia nada. No toca la suspensión de la plataforma.
 */
create function public.billing_sync_subscription(
  p_business_id uuid, p_external_customer_id text, p_external_subscription_id text, p_status text,
  p_current_period_end timestamptz, p_cancel_at_period_end boolean default false,
  p_past_due_since timestamptz default null, p_ended_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old private.subscriptions;
  v_new private.subscriptions;
begin
  if coalesce(p_status, '') not in ('active', 'past_due', 'canceled') or coalesce(p_external_customer_id, '') = ''
     or coalesce(p_external_subscription_id, '') = '' or p_current_period_end is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  select * into v_old from private.subscriptions where business_id = p_business_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  -- Un negocio no cambia de cliente externo, ni de suscripción mientras tenga otra sin terminar.
  if v_old.external_customer_id <> p_external_customer_id
     or (v_old.external_subscription_id <> p_external_subscription_id and (v_old.status in ('active', 'past_due') or p_status = 'canceled')) then
    return private.reject(null, 'billing.sync', 'external_id_conflict', 'business', p_business_id::text);
  end if;

  v_new := v_old;
  v_new.status := p_status;
  v_new.external_customer_id := p_external_customer_id;
  v_new.external_subscription_id := p_external_subscription_id;
  v_new.current_period_end := p_current_period_end;
  v_new.cancel_at_period_end := p_status <> 'canceled' and coalesce(p_cancel_at_period_end, false);
  -- La gracia cuenta desde el primer cobro fallido; un reintento fallido no la reinicia.
  v_new.past_due_since := case when p_status = 'past_due' then
    coalesce(case when v_old.status = 'past_due' then v_old.past_due_since end, p_past_due_since, now()) end;
  v_new.ended_at := case when p_status = 'canceled' then
    coalesce(p_ended_at, case when v_old.status = 'canceled' then v_old.ended_at end, now()) end;
  if v_new = v_old then return jsonb_build_object('ok', true, 'changed', false); end if;

  begin
    update private.subscriptions set status = v_new.status, external_customer_id = v_new.external_customer_id,
      external_subscription_id = v_new.external_subscription_id, current_period_end = v_new.current_period_end,
      cancel_at_period_end = v_new.cancel_at_period_end, past_due_since = v_new.past_due_since, ended_at = v_new.ended_at,
      version = version + 1 where business_id = p_business_id;
  exception when unique_violation then
    return private.reject(null, 'billing.sync', 'external_id_conflict', 'business', p_business_id::text);
  end;
  perform private.audit(null, 'billing.sync', 'business', p_business_id::text, 'success',
    jsonb_build_object('before', v_old.status, 'after', v_new.status));
  return jsonb_build_object('ok', true, 'changed', true);
end $$;

-- ---------------------------------------------------------------------------
-- 8. Permisos
-- ---------------------------------------------------------------------------
revoke all on function
  private.subscription_dates(private.subscriptions), private.subscription_access(private.subscriptions, timestamptz),
  private.subscription_state(private.subscriptions, timestamptz), private.business_access(uuid), private.subscription_blocks(uuid, text),
  private.program_state(uuid), private.subscription_json(uuid), private.platform_subscription_json(uuid), private.slug_reserved(text),
  private.create_business(text, text, text, integer, text), private.signup_email_hash(text),
  private.set_enrollment(uuid, boolean, boolean, text)
from public, anon, authenticated, service_role;

revoke all on function
  public.get_signup_status(), public.request_signup_code(text, text),
  public.signup_create_business(text, text, text, text, integer, text, text, text),
  public.set_customer_enrollment(uuid, boolean, boolean), public.platform_set_signups(boolean, text),
  public.platform_set_subscription(uuid, text, text, integer, integer), public.platform_list_businesses(text, integer, integer, text),
  public.billing_sync_subscription(uuid, text, text, text, timestamptz, boolean, timestamptz, timestamptz)
from public, anon, authenticated, service_role;

grant execute on function public.get_signup_status() to anon, authenticated;
grant execute on function
  public.signup_create_business(text, text, text, text, integer, text, text, text),
  public.set_customer_enrollment(uuid, boolean, boolean), public.platform_set_signups(boolean, text),
  public.platform_set_subscription(uuid, text, text, integer, integer), public.platform_list_businesses(text, integer, integer, text)
to authenticated;
grant execute on function
  public.request_signup_code(text, text),
  public.billing_sync_subscription(uuid, text, text, text, timestamptz, boolean, timestamptz, timestamptz)
to service_role;

reset lock_timeout;
notify pgrst, 'reload schema';
