-- Módulos por negocio (ADR-034, hallazgo H-09 de la auditoría).
--
-- Caja POS, inventario/recetas y finanzas (ventas importadas, gastos, costos y
-- calculadora de precios) quedan CONGELADOS fuera de la v1. No se borra código
-- ni datos: cada negocio tiene una lista de módulos habilitados y las RPC de
-- esos módulos rechazan con {ok:false, code:'module_disabled'} si el módulo
-- está apagado para el negocio del objeto.
--
-- Módulos:
--   'pos'       Caja: record_pos_sale, pos_catalog, pos_sales_report.
--   'inventory' Inventario y recetas: inventory_overview, upsert_stock_item,
--               change_stock_item_unit, set_product_recipe, adjust_stock,
--               import_stock_count.
--   'finance'   Ventas importadas, gastos, costos y tablero financiero:
--               import_sales, delete_sales_import, add_expenses, delete_expense,
--               generate_demo_finance, clear_demo_finance, finance_dashboard,
--               finance_records, set_product_cost.
--   operations_dashboard mezcla ventas de caja e inventario: exige 'pos' e 'inventory'.
--
-- La fidelidad (sellos, canjes, catálogo, clientes, programa, equipo) no es un
-- módulo: siempre está disponible.
--
-- Implementación: cada RPC original se mueve sin cambios al esquema private
-- (mismo nombre y cuerpo) y en public queda una envoltura con la misma firma
-- que resuelve el negocio del objeto, verifica el módulo y delega. Así no se
-- copia ni se reescribe la lógica existente.
--
-- La bandera solo la cambia service_role (set_business_modules); los dueños no
-- pueden cambiarla todavía (lo hará el panel de plataforma en la fase 2).

-- ---------------------------------------------------------------------
-- Columna
-- ---------------------------------------------------------------------
alter table public.businesses
  add column enabled_modules text[] not null default '{}'::text[];

alter table public.businesses
  add constraint businesses_enabled_modules_valid
  check (enabled_modules <@ array['pos', 'inventory', 'finance']::text[]);

comment on column public.businesses.enabled_modules is
  'Módulos opcionales habilitados (pos, inventory, finance). Vacío = solo fidelidad. Solo lo cambia service_role (ADR-034).';

-- Café Nómada (piloto con datos reales) conserva los módulos que hoy usa.
-- No se toca ningún otro dato ni otro negocio.
update public.businesses
  set enabled_modules = array['pos', 'inventory', 'finance']::text[]
  where slug = 'cafe-nomada';

-- ---------------------------------------------------------------------
-- Helpers internos
-- ---------------------------------------------------------------------
create or replace function private.business_has_modules(p_business_id uuid, p_modules text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select b.enabled_modules @> p_modules from public.businesses b where b.id = p_business_id), false)
$$;

-- Devuelve null si se puede continuar; si no, el rechazo. Para no revelar la
-- configuración de un negocio ajeno, quien no es personal activo recibe 'forbidden'.
-- Si el negocio no se pudo resolver (objeto inexistente), devuelve null y la
-- función original responde con su propio código (not_found/forbidden).
create or replace function private.module_gate(p_business_id uuid, p_modules text[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_business_id is null or not exists (select 1 from public.businesses where id = p_business_id) then null
    when private.business_has_modules(p_business_id, p_modules) then null
    when private.staff_role_in(p_business_id) is null then jsonb_build_object('ok', false, 'code', 'forbidden')
    else jsonb_build_object('ok', false, 'code', 'module_disabled', 'modules', to_jsonb(p_modules))
  end
$$;

revoke execute on function private.business_has_modules(uuid, text[]), private.module_gate(uuid, text[])
  from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Mover las implementaciones a private (sin cambios) y quitar su ejecución
-- ---------------------------------------------------------------------
alter function public.record_pos_sale(uuid, uuid, text, jsonb) set schema private;
alter function public.pos_catalog(uuid) set schema private;
alter function public.pos_sales_report(uuid, uuid) set schema private;
alter function public.inventory_overview(uuid) set schema private;
alter function public.upsert_stock_item(uuid, text, text) set schema private;
alter function public.change_stock_item_unit(uuid, uuid, text, text) set schema private;
alter function public.set_product_recipe(uuid, uuid, jsonb) set schema private;
alter function public.adjust_stock(uuid, uuid, numeric, numeric, text) set schema private;
alter function public.import_stock_count(uuid, jsonb) set schema private;
alter function public.operations_dashboard(uuid, uuid) set schema private;
alter function public.import_sales(uuid, uuid, text, jsonb) set schema private;
alter function public.delete_sales_import(uuid) set schema private;
alter function public.add_expenses(uuid, jsonb) set schema private;
alter function public.delete_expense(uuid) set schema private;
alter function public.generate_demo_finance(uuid, integer) set schema private;
alter function public.clear_demo_finance(uuid) set schema private;
alter function public.finance_dashboard(uuid, date, date, boolean) set schema private;
alter function public.finance_records(uuid) set schema private;
alter function public.set_product_cost(uuid, uuid, integer) set schema private;

revoke execute on function
  private.record_pos_sale(uuid, uuid, text, jsonb), private.pos_catalog(uuid), private.pos_sales_report(uuid, uuid),
  private.inventory_overview(uuid), private.upsert_stock_item(uuid, text, text),
  private.change_stock_item_unit(uuid, uuid, text, text), private.set_product_recipe(uuid, uuid, jsonb),
  private.adjust_stock(uuid, uuid, numeric, numeric, text), private.import_stock_count(uuid, jsonb),
  private.operations_dashboard(uuid, uuid),
  private.import_sales(uuid, uuid, text, jsonb), private.delete_sales_import(uuid),
  private.add_expenses(uuid, jsonb), private.delete_expense(uuid),
  private.generate_demo_finance(uuid, integer), private.clear_demo_finance(uuid),
  private.finance_dashboard(uuid, date, date, boolean), private.finance_records(uuid),
  private.set_product_cost(uuid, uuid, integer)
from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Envolturas públicas (misma firma, mismos valores por omisión)
-- ---------------------------------------------------------------------

-- Caja (pos) ------------------------------------------------------------
create function public.record_pos_sale(p_branch_id uuid, p_idempotency_key uuid, p_payment_method text, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate((select business_id from public.branches where id = p_branch_id), array['pos']);
  if v_gate is not null then return v_gate; end if;
  return private.record_pos_sale(p_branch_id, p_idempotency_key, p_payment_method, p_lines);
end $$;

create function public.pos_catalog(p_branch_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate((select business_id from public.branches where id = p_branch_id), array['pos']);
  if v_gate is not null then return v_gate; end if;
  return private.pos_catalog(p_branch_id);
end $$;

create function public.pos_sales_report(p_business_id uuid, p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['pos']);
  if v_gate is not null then return v_gate; end if;
  return private.pos_sales_report(p_business_id, p_branch_id);
end $$;

-- Inventario y recetas (inventory) -------------------------------------
create function public.inventory_overview(p_business_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['inventory']);
  if v_gate is not null then return v_gate; end if;
  return private.inventory_overview(p_business_id);
end $$;

create function public.upsert_stock_item(p_business_id uuid, p_name text, p_unit text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['inventory']);
  if v_gate is not null then return v_gate; end if;
  return private.upsert_stock_item(p_business_id, p_name, p_unit);
end $$;

create function public.change_stock_item_unit(p_business_id uuid, p_item_id uuid, p_unit text, p_mode text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['inventory']);
  if v_gate is not null then return v_gate; end if;
  return private.change_stock_item_unit(p_business_id, p_item_id, p_unit, p_mode);
end $$;

create function public.set_product_recipe(p_business_id uuid, p_product_id uuid, p_components jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['inventory']);
  if v_gate is not null then return v_gate; end if;
  return private.set_product_recipe(p_business_id, p_product_id, p_components);
end $$;

create function public.adjust_stock(p_branch_id uuid, p_item_id uuid, p_delta numeric, p_minimum numeric, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate((select business_id from public.branches where id = p_branch_id), array['inventory']);
  if v_gate is not null then return v_gate; end if;
  return private.adjust_stock(p_branch_id, p_item_id, p_delta, p_minimum, p_reason);
end $$;

create function public.import_stock_count(p_branch_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate((select business_id from public.branches where id = p_branch_id), array['inventory']);
  if v_gate is not null then return v_gate; end if;
  return private.import_stock_count(p_branch_id, p_rows);
end $$;

-- Tablero operativo (pos + inventory) ----------------------------------
create function public.operations_dashboard(p_business_id uuid, p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['pos', 'inventory']);
  if v_gate is not null then return v_gate; end if;
  return private.operations_dashboard(p_business_id, p_branch_id);
end $$;

-- Finanzas (finance) ----------------------------------------------------
create function public.import_sales(p_business_id uuid, p_branch_id uuid, p_file_name text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.import_sales(p_business_id, p_branch_id, p_file_name, p_rows);
end $$;

create function public.delete_sales_import(p_import_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate((select business_id from public.sales_imports where id = p_import_id), array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.delete_sales_import(p_import_id);
end $$;

create function public.add_expenses(p_business_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.add_expenses(p_business_id, p_rows);
end $$;

create function public.delete_expense(p_expense_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate((select business_id from public.expenses where id = p_expense_id), array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.delete_expense(p_expense_id);
end $$;

create function public.generate_demo_finance(p_business_id uuid, p_days integer default 60)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.generate_demo_finance(p_business_id, p_days);
end $$;

create function public.clear_demo_finance(p_business_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.clear_demo_finance(p_business_id);
end $$;

create function public.finance_dashboard(p_business_id uuid, p_from date, p_to date, p_include_demo boolean default true)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.finance_dashboard(p_business_id, p_from, p_to, p_include_demo);
end $$;

create function public.finance_records(p_business_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.finance_records(p_business_id);
end $$;

create function public.set_product_cost(p_business_id uuid, p_product_id uuid, p_cost_cents integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_gate jsonb;
begin
  v_gate := private.module_gate(p_business_id, array['finance']);
  if v_gate is not null then return v_gate; end if;
  return private.set_product_cost(p_business_id, p_product_id, p_cost_cents);
end $$;

-- Mismos permisos que antes: solo authenticated (la base vuelve a validar rol).
revoke execute on function
  public.record_pos_sale(uuid, uuid, text, jsonb), public.pos_catalog(uuid), public.pos_sales_report(uuid, uuid),
  public.inventory_overview(uuid), public.upsert_stock_item(uuid, text, text),
  public.change_stock_item_unit(uuid, uuid, text, text), public.set_product_recipe(uuid, uuid, jsonb),
  public.adjust_stock(uuid, uuid, numeric, numeric, text), public.import_stock_count(uuid, jsonb),
  public.operations_dashboard(uuid, uuid),
  public.import_sales(uuid, uuid, text, jsonb), public.delete_sales_import(uuid),
  public.add_expenses(uuid, jsonb), public.delete_expense(uuid),
  public.generate_demo_finance(uuid, integer), public.clear_demo_finance(uuid),
  public.finance_dashboard(uuid, date, date, boolean), public.finance_records(uuid),
  public.set_product_cost(uuid, uuid, integer)
from public, anon;
grant execute on function
  public.record_pos_sale(uuid, uuid, text, jsonb), public.pos_catalog(uuid), public.pos_sales_report(uuid, uuid),
  public.inventory_overview(uuid), public.upsert_stock_item(uuid, text, text),
  public.change_stock_item_unit(uuid, uuid, text, text), public.set_product_recipe(uuid, uuid, jsonb),
  public.adjust_stock(uuid, uuid, numeric, numeric, text), public.import_stock_count(uuid, jsonb),
  public.operations_dashboard(uuid, uuid),
  public.import_sales(uuid, uuid, text, jsonb), public.delete_sales_import(uuid),
  public.add_expenses(uuid, jsonb), public.delete_expense(uuid),
  public.generate_demo_finance(uuid, integer), public.clear_demo_finance(uuid),
  public.finance_dashboard(uuid, date, date, boolean), public.finance_records(uuid),
  public.set_product_cost(uuid, uuid, integer)
to authenticated;

-- ---------------------------------------------------------------------
-- Cambio de la bandera: solo service_role (panel de plataforma, fase 2)
-- ---------------------------------------------------------------------
create or replace function public.set_business_modules(p_business_id uuid, p_modules text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old text[];
  v_new text[];
begin
  if p_modules is null or not (p_modules <@ array['pos', 'inventory', 'finance']::text[]) then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  select coalesce(array_agg(distinct m order by m), '{}'::text[]) into v_new from unnest(p_modules) m;
  select enabled_modules into v_old from public.businesses where id = p_business_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  update public.businesses set enabled_modules = v_new where id = p_business_id;
  perform private.audit(p_business_id, 'business.set_modules', 'business', p_business_id::text, 'success',
    jsonb_build_object('before', to_jsonb(v_old), 'after', to_jsonb(v_new)));
  return jsonb_build_object('ok', true, 'enabled_modules', to_jsonb(v_new));
end;
$$;

revoke execute on function public.set_business_modules(uuid, text[]) from public, anon, authenticated;
grant execute on function public.set_business_modules(uuid, text[]) to service_role;

-- ---------------------------------------------------------------------
-- get_staff_context(): expone los módulos habilitados de cada negocio.
-- Mismo cuerpo que 20261218100000_mfa_obligatoria.sql (ADR-032: mfa_pending
-- para todo owner/admin sin aal2 y mfa_enrolled) + enabled_modules.
-- ---------------------------------------------------------------------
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
          b.enabled_modules,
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
  );
end;
$$;

revoke execute on function public.get_staff_context() from public, anon;
grant execute on function public.get_staff_context() to authenticated;
