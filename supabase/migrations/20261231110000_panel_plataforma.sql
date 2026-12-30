-- =====================================================================
-- ADR-038: panel de plataforma. Alta y puesta en marcha de cada negocio.
--
-- El administrador de plataforma (iautomexa) NO es personal de ningún negocio:
-- no aparece en `staff_members`, ninguna política RLS lo menciona y estas RPC
-- solo devuelven conteos y configuración, nunca clientes, tarjetas ni movimientos.
--
-- Nombrar administradores: solo por SQL (SQL Editor de Supabase), con una cuenta
-- que ya exista en Authentication. El comando está en docs/seguridad.md. El permiso
-- vive únicamente en esta tabla: nunca se deduce de user_metadata ni del correo.
--
-- No cambia datos existentes. Reversión: borrar las funciones `platform_*`,
-- `get_platform_context`, `private.platform_guard`, `private.is_platform_admin` y
-- la tabla; restaurar `request_staff_login_code` (20261025100000) y
-- `get_staff_context` (20261218100000).
-- =====================================================================

create table private.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table private.platform_admins is
  'Administradores de la plataforma. Solo se escribe por SQL como postgres; ningún rol de la API tiene acceso.';
alter table private.platform_admins enable row level security;
revoke all on private.platform_admins from public, anon, authenticated, service_role;
create trigger platform_admins_touch before update on private.platform_admins
  for each row execute function private.touch_updated_at();

-- Nombrar, desactivar o quitar a un administrador deja rastro aunque se haga por SQL.
create function private.audit_platform_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
begin
  perform private.audit(null, 'platform.admin_change', 'platform_admin', v_user::text, 'success',
    jsonb_build_object('op', lower(tg_op), 'active', case when tg_op = 'DELETE' then false else new.active end));
  return null;
end;
$$;
create trigger platform_admins_audit after insert or update or delete on private.platform_admins
  for each row execute function private.audit_platform_admin_change();

-- ---------------------------------------------------------------------
-- Autorización
-- ---------------------------------------------------------------------
create function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.platform_admins a where a.user_id = auth.uid() and a.active)
     and private.mfa_satisfied()
$$;

-- Para la app: ¿es administrador activo? ¿le falta el segundo paso? No da permiso de nada.
create function public.get_platform_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  select exists (select 1 from private.platform_admins a where a.user_id = auth.uid() and a.active) into v_admin;
  return jsonb_build_object(
    'ok', true,
    'is_admin', v_admin,
    'mfa_pending', v_admin and not private.mfa_satisfied(),
    'mfa_enrolled', v_admin and private.mfa_enrolled()
  );
end;
$$;

-- Primera línea de cada RPC de plataforma: identidad, segundo paso y límite de uso.
-- Devuelve NULL si puede continuar o el rechazo (ya auditado) si no.
create function private.platform_guard(p_action text, p_max integer, p_window_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;
  if not private.is_platform_admin() then
    return private.reject(null, p_action,
      case when exists (select 1 from private.platform_admins a where a.user_id = auth.uid() and a.active)
        then 'mfa_required' else 'forbidden' end);
  end if;
  if not private.rate_limit_allow(p_action || ':' || auth.uid(), p_max, p_window_seconds) then
    return private.reject(null, p_action, 'rate_limited');
  end if;
  return null;
end;
$$;

create function private.has_active_owner(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff_members where business_id = p_business_id and role = 'owner' and active)
$$;

-- Texto de una línea sin etiquetas ni caracteres de control, ya recortado.
create function private.is_plain_text(p_value text, p_min integer, p_max integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(length(p_value) between p_min and p_max and p_value !~ '[<>[:cntrl:]]', false)
$$;

-- Búsqueda por nombre sin distinguir mayúsculas ni acentos.
create function private.search_key(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(lower(coalesce(p_value, '')), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')
$$;

-- ---------------------------------------------------------------------
-- Consulta: solo conteos agregados
-- ---------------------------------------------------------------------
create function public.platform_list_businesses(p_search text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guard jsonb := private.platform_guard('platform.business_list', 300, 600);
  v_q text := private.search_key(btrim(left(p_search, 120)));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
  v_total integer;
  v_rows jsonb;
begin
  if v_guard is not null then return v_guard; end if;

  select count(*) into v_total from public.businesses b
  where v_q = '' or position(v_q in private.search_key(b.name)) > 0 or position(v_q in b.slug) > 0;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id), '[]'::jsonb) into v_rows
  from (
    select b.id, b.slug, b.name, b.is_demo, b.customer_enrollment_open as enrollment_open, b.created_at,
      private.has_active_owner(b.id) as has_owner,
      (select count(*) from public.branches x where x.business_id = b.id and x.active) as branches,
      (select count(*) from public.customers x where x.business_id = b.id and x.status = 'active') as customers,
      (select count(*) from public.loyalty_cards x where x.business_id = b.id) as cards
    from public.businesses b
    where v_q = '' or position(v_q in private.search_key(b.name)) > 0 or position(v_q in b.slug) > 0
    order by b.created_at desc, b.id
    limit v_limit offset v_offset
  ) t;

  -- Sin el texto buscado: podría contener un dato personal escrito por error.
  perform private.audit(null, 'platform.business_list', null, null, 'success', jsonb_build_object('search', v_q <> '', 'offset', v_offset));
  return jsonb_build_object('ok', true, 'total', v_total, 'limit', v_limit, 'offset', v_offset, 'businesses', v_rows);
end;
$$;

create function public.platform_get_business(p_business_id uuid)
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
      'version', v_version.version, 'stamps_required', v_version.stamps_required, 'reward_description', v_version.reward_description) end,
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

-- ---------------------------------------------------------------------
-- Alta e invitación del dueño
--
-- `staff_invitations` y `claim_staff_invitations` ya admiten el rol owner; lo que
-- impide que un admin invite owners es `private.can_manage_role` dentro de
-- `invite_staff`, que no cambia. Aquí se inserta la invitación con otra autorización.
-- ---------------------------------------------------------------------
create function private.create_owner_invitation(p_business_id uuid, p_email text, p_display_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_display_name, ''));
begin
  if not private.is_plain_text(v_name, 1, 80) or not private.is_plain_text(v_email, 3, 254) then return 'invalid_request'; end if;
  -- Quien administra la plataforma no entra a un negocio por esta vía (vería a sus clientes).
  if exists (select 1 from private.platform_admins a join auth.users u on u.id = a.user_id where lower(u.email) = v_email) then
    return 'owner_is_platform_admin';
  end if;
  -- `claim_staff_invitations` no cambia el rol de quien ya es personal del negocio.
  if exists (select 1 from public.staff_members sm join auth.users u on u.id = sm.user_id
             where sm.business_id = p_business_id and lower(u.email) = v_email) then
    return 'staff_exists';
  end if;
  insert into public.staff_invitations (business_id, email, display_name, role, invited_by)
  values (p_business_id, v_email, v_name, 'owner', auth.uid());
  return null;
exception
  when unique_violation then return 'invitation_exists';
  when check_violation then return 'invalid_request';
end;
$$;

create function public.platform_create_business(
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
    insert into public.campaign_versions (campaign_id, business_id, version, name, reward_description, stamps_required, reward_cap_kind, change_reason)
    values (v_campaign_id, v_business_id, 1, 'Programa de visitas', btrim(p_reward_description), p_stamps_required,
            'min_eligible_item_in_completing_ticket', 'Configuración inicial');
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

-- Vuelve a invitar: anula la pendiente y crea otra (con el mismo correo o uno corregido).
create function public.platform_reissue_owner_invitation(p_business_id uuid, p_owner_name text, p_owner_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guard jsonb := private.platform_guard('platform.owner_invite', 30, 3600);
  v_error text;
begin
  if v_guard is not null then return v_guard; end if;
  -- `no key update` serializa a dos administradores sin chocar con quien está aceptando.
  perform 1 from public.businesses where id = p_business_id for no key update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  -- Bloquear la pendiente ANTES de mirar si hay dueño: si la están aceptando, se espera.
  perform 1 from public.staff_invitations
    where business_id = p_business_id and role = 'owner' and accepted_at is null and revoked_at is null for update;
  if private.has_active_owner(p_business_id) then
    return private.reject(p_business_id, 'platform.owner_invite', 'owner_exists', 'business', p_business_id::text);
  end if;

  begin
    update public.staff_invitations set revoked_at = now()
      where business_id = p_business_id and role = 'owner' and accepted_at is null and revoked_at is null;
    v_error := private.create_owner_invitation(p_business_id, p_owner_email, p_owner_name);
    if v_error is not null then raise exception using errcode = 'PL001'; end if; -- la anterior sigue vigente
  exception when sqlstate 'PL001' then null;
  end;
  if v_error is not null then
    return private.reject(p_business_id, 'platform.owner_invite', v_error, 'business', p_business_id::text);
  end if;
  perform private.audit(p_business_id, 'platform.owner_invite', 'business', p_business_id::text, 'success');
  return jsonb_build_object('ok', true);
end;
$$;

create function public.platform_revoke_owner_invitation(p_business_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guard jsonb := private.platform_guard('platform.owner_invite_revoke', 30, 3600);
begin
  if v_guard is not null then return v_guard; end if;
  perform 1 from public.businesses where id = p_business_id for no key update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  perform 1 from public.staff_invitations
    where business_id = p_business_id and role = 'owner' and accepted_at is null and revoked_at is null for update;
  -- Con dueño, las invitaciones de owner son suyas: las administra desde su consola.
  if private.has_active_owner(p_business_id) then
    return private.reject(p_business_id, 'platform.owner_invite_revoke', 'owner_exists', 'business', p_business_id::text);
  end if;
  update public.staff_invitations set revoked_at = now()
    where business_id = p_business_id and role = 'owner' and accepted_at is null and revoked_at is null;
  if not found then return jsonb_build_object('ok', false, 'code', 'invitation_closed'); end if;
  perform private.audit(p_business_id, 'platform.owner_invite_revoke', 'business', p_business_id::text, 'success');
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- Puesta en marcha: registro de clientes, enlace y marca DEMO
-- ---------------------------------------------------------------------
create function public.platform_set_enrollment(p_business_id uuid, p_open boolean, p_legal_reviewed boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guard jsonb := private.platform_guard('platform.enrollment_set', 30, 3600);
  v_b public.businesses;
begin
  if v_guard is not null then return v_guard; end if;
  if p_open is null then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  select * into v_b from public.businesses where id = p_business_id for no key update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;

  if p_open then
    if coalesce(btrim(v_b.privacy_responsible), '') = '' or coalesce(btrim(v_b.privacy_address), '') = ''
       or coalesce(btrim(v_b.privacy_email), '') = '' then
      return private.reject(v_b.id, 'platform.enrollment_set', 'privacy_incomplete', 'business', v_b.id::text);
    end if;
    if p_legal_reviewed is not true then
      return private.reject(v_b.id, 'platform.enrollment_set', 'legal_review_required', 'business', v_b.id::text);
    end if;
  end if;
  if v_b.customer_enrollment_open = p_open then return jsonb_build_object('ok', true, 'enrollment_open', p_open); end if;

  update public.businesses set customer_enrollment_open = p_open where id = v_b.id;
  perform private.audit(v_b.id, 'platform.enrollment_set', 'business', v_b.id::text, 'success',
    jsonb_build_object('open', p_open) || case when p_open then '{"legal_review_confirmed": true}'::jsonb else '{}'::jsonb end);
  return jsonb_build_object('ok', true, 'enrollment_open', p_open);
end;
$$;

comment on column public.businesses.customer_enrollment_open is
  'Alta pública de clientes. La cambia platform_set_enrollment (exige datos de privacidad y confirmación legal), service_role o una migración.';

create function public.platform_change_slug(p_business_id uuid, p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guard jsonb := private.platform_guard('platform.slug_change', 20, 3600);
  v_old text;
begin
  if v_guard is not null then return v_guard; end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 60 then
    return private.reject(p_business_id, 'platform.slug_change', 'invalid_request', 'business', p_business_id::text);
  end if;
  -- `for update` espera a las altas de clientes en curso (toman la llave foránea del negocio)
  -- y detiene las nuevas, así que el conteo de abajo no se queda viejo.
  select slug into v_old from public.businesses where id = p_business_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if exists (select 1 from public.loyalty_cards where business_id = p_business_id) then
    return private.reject(p_business_id, 'platform.slug_change', 'has_cards', 'business', p_business_id::text);
  end if;
  if v_old = p_slug then return jsonb_build_object('ok', true, 'slug', p_slug, 'previous_slug', v_old); end if;

  begin
    update public.businesses set slug = p_slug where id = p_business_id;
  exception when unique_violation then
    return private.reject(p_business_id, 'platform.slug_change', 'slug_taken', 'business', p_business_id::text);
  end;
  perform private.audit(p_business_id, 'platform.slug_change', 'business', p_business_id::text, 'success',
    jsonb_build_object('before', v_old, 'after', p_slug));
  return jsonb_build_object('ok', true, 'slug', p_slug, 'previous_slug', v_old);
end;
$$;

create function public.platform_clear_demo(p_business_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guard jsonb := private.platform_guard('platform.demo_clear', 20, 3600);
  v_demo boolean;
begin
  if v_guard is not null then return v_guard; end if;
  select is_demo into v_demo from public.businesses where id = p_business_id for no key update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if v_demo then
    update public.businesses set is_demo = false where id = p_business_id;
    perform private.audit(p_business_id, 'platform.demo_clear', 'business', p_business_id::text, 'success');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- Entrada: el administrador puede no tener ninguna membresía
-- ---------------------------------------------------------------------
create or replace function public.request_staff_login_code(p_email text, p_client_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_eligible boolean;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 254
     or p_client_hash is null or p_client_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  -- Límites antes de consultar elegibilidad: aplican igual a cualquier correo.
  if not private.rate_limit_allow('staff_otp_email:' || md5(v_email), 5, 3600)
     or not private.rate_limit_allow('staff_otp_client:' || p_client_hash, 20, 3600) then
    return jsonb_build_object('ok', false, 'code', 'rate_limited');
  end if;

  select exists (
    select 1 from public.staff_members sm join auth.users u on u.id = sm.user_id
    where sm.active and lower(u.email) = v_email
  ) or exists (
    select 1 from public.staff_invitations i
    where i.email = v_email and i.accepted_at is null and i.revoked_at is null
  ) or exists (
    -- ADR-038: solo decide si se envía el código; el permiso sigue saliendo de la tabla por user_id.
    select 1 from private.platform_admins a join auth.users u on u.id = a.user_id
    where a.active and lower(u.email) = v_email
  ) into v_eligible;

  if not v_eligible then
    insert into public.audit_log (action, outcome, details)
    values ('staff.login_code', 'denied', jsonb_build_object('reason', 'not_staff'));
  end if;

  return jsonb_build_object('ok', true, 'eligible', v_eligible);
end;
$$;

-- Igual que en 20261218100000, más `pending_invitations` (solo aparece cuando hay alguna):
-- quien ya es personal de un negocio también debe poder aceptar la invitación de otro.
create or replace function public.get_staff_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;

  return jsonb_build_object(
    'ok', true,
    'memberships', coalesce((
      select jsonb_agg(m order by m.business_name)
      from (
        select
          sm.id as staff_member_id,
          sm.display_name,
          sm.role,
          (sm.role in ('owner', 'admin') and not private.mfa_satisfied()) as mfa_pending,
          (sm.role in ('owner', 'admin') and private.mfa_enrolled()) as mfa_enrolled,
          b.id as business_id,
          b.slug as business_slug,
          b.name as business_name,
          b.is_demo,
          coalesce((
            select jsonb_agg(jsonb_build_object('id', br.id, 'slug', br.slug, 'name', br.name) order by br.name)
            from public.branches br
            where br.business_id = b.id
              and br.active
              and (
                sm.role in ('owner', 'admin')
                or exists (select 1 from public.staff_branch_access a where a.staff_member_id = sm.id and a.branch_id = br.id)
              )
          ), '[]'::jsonb) as branches
        from public.staff_members sm
        join public.businesses b on b.id = sm.business_id
        where sm.user_id = v_uid and sm.active
      ) m
    ), '[]'::jsonb)
  ) || case when exists (
    select 1 from public.staff_invitations i
    join auth.users u on lower(u.email) = i.email
    where u.id = v_uid and u.email_confirmed_at is not null and i.accepted_at is null and i.revoked_at is null
  ) then '{"pending_invitations": true}'::jsonb else '{}'::jsonb end;
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos mínimos
-- ---------------------------------------------------------------------
revoke execute on function
  private.audit_platform_admin_change(), private.is_platform_admin(), private.platform_guard(text, integer, integer),
  private.has_active_owner(uuid), private.is_plain_text(text, integer, integer), private.search_key(text), private.create_owner_invitation(uuid, text, text)
from public, anon, authenticated;

revoke execute on function
  public.get_platform_context(),
  public.platform_list_businesses(text, integer, integer),
  public.platform_get_business(uuid),
  public.platform_create_business(text, text, text, integer, text, text, text),
  public.platform_reissue_owner_invitation(uuid, text, text),
  public.platform_revoke_owner_invitation(uuid),
  public.platform_set_enrollment(uuid, boolean, boolean),
  public.platform_change_slug(uuid, text),
  public.platform_clear_demo(uuid),
  public.get_staff_context()
from public, anon;
grant execute on function
  public.get_platform_context(),
  public.platform_list_businesses(text, integer, integer),
  public.platform_get_business(uuid),
  public.platform_create_business(text, text, text, integer, text, text, text),
  public.platform_reissue_owner_invitation(uuid, text, text),
  public.platform_revoke_owner_invitation(uuid),
  public.platform_set_enrollment(uuid, boolean, boolean),
  public.platform_change_slug(uuid, text),
  public.platform_clear_demo(uuid),
  public.get_staff_context()
to authenticated;

revoke execute on function public.request_staff_login_code(text, text) from public, anon, authenticated;
grant execute on function public.request_staff_login_code(text, text) to service_role;
