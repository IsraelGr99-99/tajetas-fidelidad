-- ADR-035: el producto queda solo con lealtad. Caja, inventario, recetas, finanzas,
-- ventas importadas y tablero operativo dejan de poder ejecutarse desde la API.
-- No borra ni modifica tablas, columnas, funciones, políticas ni datos.
-- Ninguna RPC de lealtad o de catálogo llama a estas funciones; además, todas son
-- `security definer` y `service_role` conserva su permiso.
--
-- Para revertir: crear una migración nueva con la misma lista de funciones y
--   grant execute on function <lista de abajo> to authenticated;
-- (nunca a public ni anon: antes de este cambio solo las ejecutaba authenticated).

revoke execute on function
  -- Caja
  public.record_pos_sale(uuid, uuid, text, jsonb),
  public.pos_catalog(uuid),
  public.pos_sales_report(uuid, uuid),
  -- Inventario y recetas
  public.inventory_overview(uuid),
  public.upsert_stock_item(uuid, text, text),
  public.change_stock_item_unit(uuid, uuid, text, text),
  public.set_product_recipe(uuid, uuid, jsonb),
  public.adjust_stock(uuid, uuid, numeric, numeric, text),
  public.import_stock_count(uuid, jsonb),
  -- Ventas importadas, gastos y datos DEMO
  public.import_sales(uuid, uuid, text, jsonb),
  public.delete_sales_import(uuid),
  public.add_expenses(uuid, jsonb),
  public.delete_expense(uuid),
  public.generate_demo_finance(uuid, integer),
  public.clear_demo_finance(uuid),
  public.finance_dashboard(uuid, date, date, boolean),
  public.finance_records(uuid),
  public.set_product_cost(uuid, uuid, integer),
  public.operations_dashboard(uuid, uuid)
from public, anon, authenticated;
