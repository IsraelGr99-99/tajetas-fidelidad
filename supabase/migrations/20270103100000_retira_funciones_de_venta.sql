-- =====================================================================
-- Retiro del camino de venta, parte 1 de 2 (ADR-042): funciones y permisos.
--
-- El producto es solo sellos. Esta migración NO modifica ni borra ninguna fila:
--  1. Tres funciones vivas dejan de leer el catálogo.
--  2. Se eliminan las RPC de catálogo, compra con folio, ventas, inventario, gastos y NFC.
--  3. Se cierra la lectura por API de las tablas que quedaron sin uso.
--
-- Se conservan `purchases`, `purchase_items`, `ledger_events` y los topes en dinero: sostienen el
-- historial, los reversos y las recompensas anteriores.
--
-- Orden: primero la app sin catálogo y después esta migración. La app anterior sigue dando sellos y
-- canjes con ella aplicada, pero su pantalla Catálogo deja de funcionar. Las tablas siguen en la base
-- hasta la parte 2 (20270103110000), que sí borra datos y se aplica aparte.
--
-- Reversión: una migración nueva que vuelva a crear lo que haga falta. Las definiciones están en las
-- migraciones anteriores y los datos siguen completos mientras no se aplique la parte 2.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Funciones vivas sin catálogo. Misma firma y mismos permisos.
-- ---------------------------------------------------------------------

-- Las recompensas ya emitidas no cambian: su tope está guardado en el historial.
-- `p_min_eligible_price_cents` llega siempre nulo desde que no hay compras; se conserva para no
-- reescribir `add_stamp`, `adjust_stamps` y `reverse_ledger_event`.
create or replace function private.issue_rewards(p_card_id uuid, p_cv campaign_versions, p_trigger_event_id uuid, p_min_eligible_price_cents integer, p_idempotency_base text, p_branch_id uuid, p_actor_staff_id uuid, p_source ledger_source)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_card public.loyalty_cards;
  v_issued integer := 0;
  v_cap integer;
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
      -- Regla anterior, ligada al producto más barato: ya no hay productos con qué calcularlo. Queda el
      -- máximo que la regla tenga escrito o, si no tiene, sin tope: valen el texto y las condiciones de
      -- su versión. (`least` ignora los nulos; nunca se guarda 0.)
      v_cap := least(p_min_eligible_price_cents, p_cv.reward_cap_max_cents);
    end if;

    insert into public.ledger_events (
      business_id, branch_id, card_id, customer_id, campaign_version_id, event_type,
      stamps_delta, rewards_delta, related_event_id, reward_value_cap_cents,
      idempotency_key, source, actor_user_id, actor_staff_id, validation, occurred_at
    ) values (
      v_card.business_id, p_branch_id, v_card.id, v_card.customer_id, p_cv.id, 'reward_issued',
      -p_cv.stamps_required, 1, p_trigger_event_id, v_cap,
      left(p_idempotency_base, 110) || ':rw' || v_issued, p_source, auth.uid(), p_actor_staff_id,
      jsonb_build_object('cap_kind', p_cv.reward_cap_kind, 'cap_base_price_cents', p_min_eligible_price_cents),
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

-- El negocio de prueba nace con un programa y sin producto de ejemplo.
create or replace function public.create_demo_business(p_slug text, p_name text, p_branch_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_display_name text;
  v_business_id uuid;
  v_branch_id uuid;
  v_staff_id uuid;
  v_campaign_id uuid;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'code', 'not_authenticated'); end if;
  if not exists (
    select 1 from auth.users u where u.id = v_uid and u.email_confirmed_at is not null
  ) then return jsonb_build_object('ok', false, 'code', 'email_unverified'); end if;
  select sm.display_name into v_display_name
    from public.staff_members sm where sm.user_id = v_uid and sm.role = 'owner' and sm.active
    order by sm.created_at limit 1;
  if v_display_name is null then return jsonb_build_object('ok', false, 'code', 'forbidden'); end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2'
    or not exists (select 1 from auth.mfa_factors f where f.user_id = v_uid and f.status = 'verified')
  then return jsonb_build_object('ok', false, 'code', 'mfa_required'); end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 60
    or p_name is null or length(btrim(p_name)) not between 2 and 120
    or p_branch_name is null or length(btrim(p_branch_name)) not between 2 and 120
  then return jsonb_build_object('ok', false, 'code', 'invalid_request'); end if;
  if exists (select 1 from public.businesses where slug = p_slug) then
    return jsonb_build_object('ok', false, 'code', 'slug_taken');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_uid::text, 0));
  if (select count(*) from public.staff_members sm join public.businesses b on b.id = sm.business_id
      where sm.user_id = v_uid and sm.role = 'owner' and sm.active and b.is_demo) >= 3
  then return jsonb_build_object('ok', false, 'code', 'demo_limit'); end if;
  if not private.rate_limit_allow('create_demo_business:' || v_uid::text, 3, 86400) then
    return jsonb_build_object('ok', false, 'code', 'rate_limited'); end if;

  insert into public.businesses (slug, name, is_demo) values (p_slug, btrim(p_name), true) returning id into v_business_id;
  insert into public.branches (business_id, slug, name)
    values (v_business_id, 'principal', btrim(p_branch_name)) returning id into v_branch_id;
  insert into public.staff_members (business_id, user_id, role, display_name)
    values (v_business_id, v_uid, 'owner', v_display_name) returning id into v_staff_id;
  insert into public.campaigns (business_id, name)
    values (v_business_id, 'Programa de visitas') returning id into v_campaign_id;
  insert into public.campaign_versions (
    campaign_id, business_id, version, name, reward_description, stamps_required,
    change_reason, created_by
  ) values (
    v_campaign_id, v_business_id, 1, 'Programa de visitas', 'Una recompensa de cortesía', 5,
    'Configuración inicial DEMO', v_staff_id
  );
  perform private.audit(v_business_id, 'business.create_demo', 'business', v_business_id::text, 'success');
  return jsonb_build_object('ok', true, 'business_id', v_business_id, 'branch_id', v_branch_id, 'slug', p_slug);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'code', 'slug_taken');
end;
$$;

-- El detalle de plataforma ya no cuenta productos.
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
      'customers', (select count(*) from public.customers x where x.business_id = v_b.id and x.status = 'active'),
      'cards', (select count(*) from public.loyalty_cards x where x.business_id = v_b.id))
  ));
end;
$$;

-- ---------------------------------------------------------------------
-- 2. RPC retiradas. Sin `cascade`: si algo dependiera de ellas, la migración falla.
-- ---------------------------------------------------------------------
drop function
  -- Compra con folio, productos y NFC (la reemplaza `add_stamp`) y consulta sin apartado.
  public.record_earn(uuid, text, text, jsonb, text, uuid, text),
  public.staff_lookup_card(uuid, text),
  -- Catálogo.
  public.staff_catalog(uuid),
  public.admin_catalog(uuid),
  public.upsert_product(uuid, uuid, text, text, integer, boolean, boolean),
  public.bulk_upsert_products(uuid, jsonb),
  public.upsert_product_variant(uuid, uuid, text, text, text, integer, integer, boolean, boolean),
  public.bulk_upsert_product_variants(uuid, jsonb),
  public.upsert_product_category(uuid, text),
  public.set_product_image_path(uuid, text),
  public.set_product_cost(uuid, uuid, integer),
  -- Caja, inventario y recetas (sin permiso de ejecución desde ADR-035).
  public.record_pos_sale(uuid, uuid, text, jsonb),
  public.pos_catalog(uuid),
  public.pos_sales_report(uuid, uuid),
  public.operations_dashboard(uuid, uuid),
  public.inventory_overview(uuid),
  public.upsert_stock_item(uuid, text, text),
  public.change_stock_item_unit(uuid, uuid, text, text),
  public.set_product_recipe(uuid, uuid, jsonb),
  public.adjust_stock(uuid, uuid, numeric, numeric, text),
  public.import_stock_count(uuid, jsonb),
  -- Ventas importadas y gastos.
  public.import_sales(uuid, uuid, text, jsonb),
  public.delete_sales_import(uuid),
  public.add_expenses(uuid, jsonb),
  public.delete_expense(uuid),
  public.finance_dashboard(uuid, date, date, boolean),
  public.finance_records(uuid),
  public.generate_demo_finance(uuid, integer),
  public.clear_demo_finance(uuid);

-- ---------------------------------------------------------------------
-- 3. Nadie lee por la API las tablas sin uso. RLS sigue activa.
-- ---------------------------------------------------------------------
drop policy products_read_business on public.products;
drop policy product_categories_admin_read on public.product_categories;
drop policy product_recipes_admin_read on public.product_recipes;
drop policy stock_items_admin_read on public.stock_items;
drop policy stock_balances_admin_read on public.stock_balances;
drop policy stock_movements_admin_read on public.stock_movements;
drop policy stock_unit_changes_admin_read on public.stock_unit_changes;
drop policy pos_sales_admin_read on public.pos_sales;
drop policy pos_sale_lines_admin_read on public.pos_sale_lines;
drop policy sales_imports_admin_read on public.sales_imports;
drop policy sales_lines_admin_read on public.sales_lines;
drop policy expenses_admin_read on public.expenses;
drop policy nfc_read_staff on public.nfc_devices;

revoke all on
  public.products, public.product_categories, public.product_recipes,
  public.stock_items, public.stock_balances, public.stock_movements, public.stock_movements_with_unit, public.stock_unit_changes,
  public.pos_sales, public.pos_sale_lines, public.sales_imports, public.sales_lines, public.expenses, public.nfc_devices
from anon, authenticated;

-- Las fotos de producto ya no se listan con la sesión. Las políticas `imagenes_solo_servidor_*` se
-- quedan: mientras el bucket exista, nadie más escribe en él. Cómo retirarlo: docs/despliegue.md.
do $$ begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists product_photos_admin_select on storage.objects;
  end if;
end $$;
