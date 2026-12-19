-- =====================================================================
-- H-07 (parte técnica): el alta de clientes se decide por negocio en la base.
--
-- Antes, el cierre del registro vivía solo en la app (`slug === 'cafe-nomada'`),
-- y las RPC de alta se podían llamar directo con la llave publicable.
-- Ahora `businesses.customer_enrollment_open` (falso por defecto) lo decide, y
-- `enroll_customer` (y por tanto `enroll_customer_with_birthday`) y
-- `reactivate_my_customer_account` responden `enrollment_closed` si está cerrado.
--
-- Datos reales: la única escritura de datos es abrir el alta del piloto
-- (`slug = 'cafe-nomada'`), que hoy ya está abierta en la app. Ninguna otra fila cambia.
-- Reversión: `alter table public.businesses drop column customer_enrollment_open`
-- y restaurar las funciones de 20261023180000 y 20261029170000.
-- =====================================================================

alter table public.businesses
  add column customer_enrollment_open boolean not null default false;

comment on column public.businesses.customer_enrollment_open is
  'Alta pública de clientes. Solo se abre con aviso de privacidad propio del negocio. Lo cambia únicamente service_role o una migración.';

update public.businesses set customer_enrollment_open = true where slug = 'cafe-nomada';

-- La lectura sigue siendo pública (la UI la usa para mostrar el estado del registro),
-- pero nadie fuera de service_role puede escribir en la tabla. Las migraciones ya lo
-- revocaron; se repite explícitamente para que esta columna no dependa de ello.
revoke insert, update, delete, truncate on public.businesses from public, anon, authenticated;

create or replace function public.enroll_customer(p_business_slug text, p_display_name text, p_privacy_version text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_business public.businesses;
  v_customer public.customers;
  v_card public.loyalty_cards;
  v_email text;
  v_phone text;
  v_email_confirmed timestamptz;
  v_phone_confirmed timestamptz;
  v_name text := nullif(btrim(regexp_replace(coalesce(p_display_name, ''), '[[:cntrl:]<>]', '', 'g')), '');
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'not_authenticated');
  end if;

  select * into v_business from public.businesses where slug = p_business_slug;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'business_not_found');
  end if;

  -- Sin auditoría: cualquiera podría llenar audit_log llamando a un negocio cerrado.
  if not v_business.customer_enrollment_open then
    return jsonb_build_object('ok', false, 'code', 'enrollment_closed');
  end if;

  if not private.rate_limit_allow('enroll:' || v_uid, 10, 3600) then
    return private.reject(v_business.id, 'customer.enroll', 'rate_limited');
  end if;

  select * into v_customer from public.customers where business_id = v_business.id and auth_user_id = v_uid;
  if found then
    select * into v_card from public.loyalty_cards where customer_id = v_customer.id;
    return jsonb_build_object('ok', true, 'already_enrolled', true) || private.card_result(v_card.id);
  end if;

  if (v_name is not null and length(v_name) > 40)
     or p_privacy_version is null or p_privacy_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;

  -- El canal de contacto proviene de Auth (verificado), nunca del navegador.
  select lower(u.email), u.phone, u.email_confirmed_at, u.phone_confirmed_at
    into v_email, v_phone, v_email_confirmed, v_phone_confirmed
  from auth.users u where u.id = v_uid;

  begin
    if v_email is not null and v_email <> '' and v_email_confirmed is not null then
      insert into public.customers (business_id, auth_user_id, contact_channel, contact_email, display_name, verified_at,
        privacy_version, privacy_accepted_at)
      values (v_business.id, v_uid, 'email', v_email, v_name, v_email_confirmed, p_privacy_version, now())
      returning * into v_customer;
    elsif v_phone is not null and v_phone <> '' and v_phone_confirmed is not null then
      insert into public.customers (business_id, auth_user_id, contact_channel, contact_phone, display_name, verified_at,
        privacy_version, privacy_accepted_at)
      values (v_business.id, v_uid, 'phone', '+' || regexp_replace(v_phone, '\D', '', 'g'), v_name, v_phone_confirmed,
        p_privacy_version, now())
      returning * into v_customer;
    else
      return private.reject(v_business.id, 'customer.enroll', 'contact_not_verified');
    end if;
  exception when unique_violation then
    return private.reject(v_business.id, 'customer.enroll', 'contact_already_enrolled');
  end;

  insert into public.loyalty_cards (business_id, customer_id) values (v_business.id, v_customer.id)
  returning * into v_card;

  perform private.audit(v_business.id, 'customer.enroll', 'customer', v_customer.id::text, 'success',
    jsonb_build_object('channel', v_customer.contact_channel, 'privacy_version', p_privacy_version));
  return jsonb_build_object('ok', true, 'already_enrolled', false) || private.card_result(v_card.id);
end;
$$;

-- Reactivar vuelve a aceptar el aviso de privacidad del negocio: mismo cierre que el alta.
create or replace function public.reactivate_my_customer_account(p_business_slug text,p_privacy_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_customer public.customers; v_open boolean;
begin
  if auth.uid() is null then return jsonb_build_object('ok',false,'code','not_authenticated'); end if;
  if p_privacy_version is null or p_privacy_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return jsonb_build_object('ok',false,'code','invalid_request'); end if;
  select b.customer_enrollment_open into v_open from public.businesses b where b.slug = p_business_slug;
  if not found then return jsonb_build_object('ok',false,'code','business_not_found'); end if;
  if not v_open then return jsonb_build_object('ok',false,'code','enrollment_closed'); end if;
  select cu.* into v_customer from public.customers cu
    join public.businesses b on b.id = cu.business_id
    where b.slug = p_business_slug and cu.auth_user_id = auth.uid() and cu.status = 'disabled'
    for update of cu;
  if not found then return jsonb_build_object('ok',false,'code','not_disabled'); end if;
  update public.customers set status = 'active', disabled_at = null,
    closure_category = null, closure_reason = null,
    privacy_version = p_privacy_version, privacy_accepted_at = now()
    where id = v_customer.id;
  update public.loyalty_cards set version = version + 1 where customer_id = v_customer.id;
  perform private.audit(v_customer.business_id,'customer.reactivate','customer',v_customer.id::text,'success');
  return jsonb_build_object('ok',true);
end $$;

-- `create or replace` conserva los permisos; se repiten para dejarlo explícito.
revoke execute on function public.enroll_customer(text, text, text),
  public.reactivate_my_customer_account(text, text) from public, anon;
grant execute on function public.enroll_customer(text, text, text),
  public.reactivate_my_customer_account(text, text) to authenticated;
