-- =====================================================================
-- ADR-039: permisos de lectura por conjunto y fin de la lista pública de negocios.
--
-- 1. Las políticas llamaban `private.has_role(business_id, …)` u `owns_card(id)` una vez
--    por FILA. Ahora comparan la columna con un arreglo que se calcula una vez por
--    CONSULTA (`= any (array(select …))` es un InitPlan). Quién ve qué no cambia.
-- 2. `businesses` y `branches` dejan de ser públicas. Un visitante obtiene UN negocio por
--    enlace exacto con `get_public_business`; nadie puede listarlos.
-- 3. `platform_list_businesses` cuenta solo los negocios de la página pedida.
--
-- Orden: publicar primero la app y después aplicar esta migración (docs/despliegue.md).
-- No cambia datos. Las funciones por fila (`has_role`, `owns_card`…) siguen: las usan las RPC.
--
-- Reversión, con una migración nueva: recrear las políticas anteriores de 20261022180100,
-- 20261024120000, 20261026100000, 20261028100000, 20261028130000, 20261029100000,
-- 20261029155000, 20261030100000, 20261030110000 y 20261030130000; `grant select` de
-- businesses y branches a anon; `platform_list_businesses` de 20261231110000. Las funciones
-- y los índices nuevos pueden quedarse.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Conjuntos permitidos para quien consulta. Solo devuelven identificadores propios.
-- `security definer`: leen staff_members y customers sin pasar por su RLS, así que las
-- políticas de esas mismas tablas pueden usarlas sin recursión.
-- ---------------------------------------------------------------------

-- Misma regla que `private.staff_role_in`: activo y, si es owner/admin, segundo paso.
create function private.staff_business_ids(p_roles public.staff_role[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select sm.business_id
  from public.staff_members sm
  where sm.user_id = (select auth.uid()) and sm.active and sm.role = any (p_roles)
    and (sm.role not in ('owner', 'admin') or (select private.mfa_satisfied()))
$$;

-- Misma regla que `private.can_operate_branch`: sucursal activa y, si no es owner/admin, asignada.
create function private.operable_branch_ids(p_roles public.staff_role[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select b.id
  from public.staff_members sm
  join public.branches b on b.business_id = sm.business_id and b.active
  where sm.user_id = (select auth.uid()) and sm.active and sm.role = any (p_roles)
    and (sm.role not in ('owner', 'admin') or (select private.mfa_satisfied()))
    and (
      sm.role in ('owner', 'admin')
      or exists (select 1 from public.staff_branch_access a where a.staff_member_id = sm.id and a.branch_id = b.id)
    )
$$;

-- Negocios donde la persona es cliente. Una cuenta eliminada ya no conserva `auth_user_id`.
create function private.customer_business_ids(p_only_active boolean)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.business_id
  from public.customers c
  where c.auth_user_id = (select auth.uid()) and (not p_only_active or c.status = 'active')
$$;

-- Misma regla que `private.owns_card`, por cliente en lugar de por tarjeta.
create function private.active_customer_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.customers c where c.auth_user_id = (select auth.uid()) and c.status = 'active'
$$;

revoke execute on function private.staff_business_ids(public.staff_role[]), private.operable_branch_ids(public.staff_role[]),
  private.customer_business_ids(boolean), private.active_customer_ids() from public, anon, authenticated;
grant execute on function private.staff_business_ids(public.staff_role[]), private.operable_branch_ids(public.staff_role[]),
  private.customer_business_ids(boolean), private.active_customer_ids() to authenticated;

-- ---------------------------------------------------------------------
-- Índices: los que usa EXPLAIN con 100 000 tarjetas y 300 negocios (medidas en ADR-039).
-- `created_at` no va: con el permiso en `or` el plan junta mapas de bits y no lo aprovecha.
-- ---------------------------------------------------------------------
create index loyalty_cards_business_idx on public.loyalty_cards (business_id);
create index customers_business_status_idx on public.customers (business_id, status);
create index customers_auth_user_idx on public.customers (auth_user_id) where auth_user_id is not null;

-- ---------------------------------------------------------------------
-- Página pública: un negocio por enlace exacto
-- ---------------------------------------------------------------------
create function public.get_public_business(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('ok', true, 'business', jsonb_build_object(
        'name', b.name,
        'customer_enrollment_open', b.customer_enrollment_open,
        'card_background_color', b.card_background_color,
        'card_secondary_color', b.card_secondary_color,
        'card_text_color', b.card_text_color,
        'card_logo_path', b.card_logo_path,
        'brand_headline', b.brand_headline,
        'brand_description', b.brand_description,
        'brand_cta', b.brand_cta,
        'brand_terms', b.brand_terms,
        'privacy_responsible', b.privacy_responsible,
        'privacy_address', b.privacy_address,
        'privacy_email', b.privacy_email))
     from public.businesses b where b.slug = p_slug),
    jsonb_build_object('ok', false, 'code', 'not_found'))
$$;
comment on function public.get_public_business(text) is
  'Única lectura anónima de la base: lo que muestra /c/[slug]. Exige el enlace exacto; no lista ni busca.';
revoke execute on function public.get_public_business(text) from public;
grant execute on function public.get_public_business(text) to anon, authenticated;

revoke select on public.businesses, public.branches from anon;

drop policy businesses_public_read on public.businesses;
create policy businesses_read_members on public.businesses for select to authenticated
  using (
    id = any (array(select private.staff_business_ids(array['owner', 'admin', 'manager', 'barista']::public.staff_role[])))
    or id = any (array(select private.customer_business_ids(false)))
  );

drop policy branches_public_read on public.branches;
drop policy branches_admin_read_all on public.branches;
create policy branches_read_members on public.branches for select to authenticated
  using (
    business_id = any (array(select private.staff_business_ids(array['owner', 'admin']::public.staff_role[])))
    or (active and (
      business_id = any (array(select private.staff_business_ids(array['manager', 'barista']::public.staff_role[])))
      or business_id = any (array(select private.customer_business_ids(false)))
    ))
  );

-- ---------------------------------------------------------------------
-- Personal
-- ---------------------------------------------------------------------
drop policy staff_read_self_or_admin on public.staff_members;
create policy staff_read_self_or_admin on public.staff_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or business_id = any (array(select private.staff_business_ids(array['owner', 'admin']::public.staff_role[])))
  );

-- La subconsulta pasa por la política de arriba, que siempre deja ver la fila propia.
drop policy staff_access_read on public.staff_branch_access;
create policy staff_access_read on public.staff_branch_access for select to authenticated
  using (
    staff_member_id = any (array(select sm.id from public.staff_members sm where sm.user_id = (select auth.uid())))
    or business_id = any (array(select private.staff_business_ids(array['owner', 'admin']::public.staff_role[])))
  );

-- ---------------------------------------------------------------------
-- Clientes, tarjetas y movimientos
-- ---------------------------------------------------------------------
drop policy customers_read_self_or_admin on public.customers;
create policy customers_read_self_or_admin on public.customers for select to authenticated
  using (
    auth_user_id = (select auth.uid())
    or business_id = any (array(select private.staff_business_ids(array['owner', 'admin']::public.staff_role[])))
  );

drop policy cards_read_owner_or_admin on public.loyalty_cards;
create policy cards_read_owner_or_admin on public.loyalty_cards for select to authenticated
  using (
    customer_id = any (array(select private.active_customer_ids()))
    or business_id = any (array(select private.staff_business_ids(array['owner', 'admin']::public.staff_role[])))
  );

drop policy ledger_read_managers on public.ledger_events;
create policy ledger_read_managers on public.ledger_events for select to authenticated
  using (
    business_id = any (array(select private.staff_business_ids(array['owner', 'admin']::public.staff_role[])))
    or branch_id = any (array(select private.operable_branch_ids(array['manager']::public.staff_role[])))
  );

drop policy purchases_read_managers on public.purchases;
create policy purchases_read_managers on public.purchases for select to authenticated
  using (branch_id = any (array(select private.operable_branch_ids(array['owner', 'admin', 'manager']::public.staff_role[]))));

-- Sin columna de negocio: sigue preguntando por su compra (llave primaria), pero sin llamar funciones por fila.
drop policy purchase_items_read_managers on public.purchase_items;
create policy purchase_items_read_managers on public.purchase_items for select to authenticated
  using (exists (
    select 1 from public.purchases p
    where p.id = purchase_id
      and p.branch_id = any (array(select private.operable_branch_ids(array['owner', 'admin', 'manager']::public.staff_role[])))
  ));

-- ---------------------------------------------------------------------
-- Programa y catálogo
-- ---------------------------------------------------------------------
drop policy campaigns_read_business on public.campaigns;
create policy campaigns_read_business on public.campaigns for select to authenticated
  using (
    business_id = any (array(select private.staff_business_ids(array['owner', 'admin', 'manager', 'barista']::public.staff_role[])))
    or business_id = any (array(select private.customer_business_ids(false)))
  );

drop policy campaign_versions_read_business on public.campaign_versions;
create policy campaign_versions_read_business on public.campaign_versions for select to authenticated
  using (
    business_id = any (array(select private.staff_business_ids(array['owner', 'admin', 'manager', 'barista']::public.staff_role[])))
    or business_id = any (array(select private.customer_business_ids(false)))
  );

drop policy products_read_business on public.products;
create policy products_read_business on public.products for select to authenticated
  using (
    business_id = any (array(select private.staff_business_ids(array['owner', 'admin', 'manager', 'barista']::public.staff_role[])))
    or business_id = any (array(select private.customer_business_ids(true)))
  );

drop policy nfc_read_staff on public.nfc_devices;
create policy nfc_read_staff on public.nfc_devices for select to authenticated
  using (business_id = any (array(select private.staff_business_ids(array['owner', 'admin', 'manager', 'barista']::public.staff_role[]))));

-- ---------------------------------------------------------------------
-- Tablas que solo leen owner y admin: misma condición en todas
-- ---------------------------------------------------------------------
do $$
declare
  v record;
begin
  for v in
    select * from (values
      ('audit_log', 'audit_read_admins'),
      ('staff_invitations', 'staff_invitations_read_admins'),
      ('product_categories', 'product_categories_admin_read'),
      ('product_recipes', 'product_recipes_admin_read'),
      ('stock_items', 'stock_items_admin_read'),
      ('stock_balances', 'stock_balances_admin_read'),
      ('stock_movements', 'stock_movements_admin_read'),
      ('stock_unit_changes', 'stock_unit_changes_admin_read'),
      ('pos_sales', 'pos_sales_admin_read'),
      ('pos_sale_lines', 'pos_sale_lines_admin_read'),
      ('sales_imports', 'sales_imports_admin_read'),
      ('sales_lines', 'sales_lines_admin_read'),
      ('expenses', 'expenses_admin_read')
    ) as t (tabla, politica)
  loop
    execute format('drop policy %I on public.%I', v.politica, v.tabla);
    execute format(
      'create policy %I on public.%I for select to authenticated using (business_id = any (array(select private.staff_business_ids(array[''owner'', ''admin'']::public.staff_role[]))))',
      v.politica, v.tabla);
  end loop;
end $$;

-- Storage: la carpeta de primer nivel es el negocio; en fotos, la segunda es el producto.
do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy business_logos_admin_select on storage.objects';
  execute 'drop policy product_photos_admin_select on storage.objects';
  execute $policy$
    create policy business_logos_admin_select on storage.objects for select to authenticated
    using (bucket_id = 'business-logos' and (storage.foldername(name))[1] = any (array(
      select b.id::text from private.staff_business_ids(array['owner', 'admin']::public.staff_role[]) as b (id))))
  $policy$;
  execute $policy$
    create policy product_photos_admin_select on storage.objects for select to authenticated
    using (bucket_id = 'product-photos' and (storage.foldername(name))[1:2] in (
      select array[p.business_id::text, p.id::text] from public.products p
      where p.business_id = any (array(select private.staff_business_ids(array['owner', 'admin']::public.staff_role[])))))
  $policy$;
end $$;

-- ---------------------------------------------------------------------
-- Lista de plataforma: mismos permisos, orden y respuesta que en 20261231110000. Antes los
-- conteos se calculaban también para los negocios que `offset` descarta; ahora primero se
-- elige la página y después se cuenta.
-- ---------------------------------------------------------------------
create or replace function public.platform_list_businesses(p_search text default null, p_limit integer default 20, p_offset integer default 0)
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

  with pagina as materialized (
    select b.id, b.slug, b.name, b.is_demo, b.customer_enrollment_open as enrollment_open, b.created_at
    from public.businesses b
    where v_q = '' or position(v_q in private.search_key(b.name)) > 0 or position(v_q in b.slug) > 0
    order by b.created_at desc, b.id
    limit v_limit offset v_offset
  )
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id), '[]'::jsonb) into v_rows
  from (
    select p.*,
      private.has_active_owner(p.id) as has_owner,
      (select count(*) from public.branches x where x.business_id = p.id and x.active) as branches,
      (select count(*) from public.customers x where x.business_id = p.id and x.status = 'active') as customers,
      (select count(*) from public.loyalty_cards x where x.business_id = p.id) as cards
    from pagina p
  ) t;

  -- Sin el texto buscado: podría contener un dato personal escrito por error.
  perform private.audit(null, 'platform.business_list', null, null, 'success', jsonb_build_object('search', v_q <> '', 'offset', v_offset));
  return jsonb_build_object('ok', true, 'total', v_total, 'limit', v_limit, 'offset', v_offset, 'businesses', v_rows);
end;
$$;
