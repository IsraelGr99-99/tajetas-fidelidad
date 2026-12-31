-- =====================================================================
-- Retiro del camino de venta, parte 2 de 2 (ADR-042): tablas.
--
--   ***  MIGRACIÓN DESTRUCTIVA: BORRA DATOS Y NO TIENE REVERSIÓN.  ***
--
-- No se aplica en producción sin autorización expresa del dueño y sin un respaldo completo,
-- reciente y ya probado. Lo borrado solo se recupera restaurando ese respaldo.
--
-- Elimina para siempre, de TODOS los negocios: productos, categorías, recetas, inventario y sus
-- movimientos, ventas de caja, ventas importadas, gastos y sellos NFC.
--
-- Conserva: `purchases`, `purchase_items` (nombre, precio y cantidad ya están copiados en cada
-- línea), `ledger_events` y los topes de `campaign_versions`. Son el historial, los reversos y las
-- recompensas anteriores. No toca saldos.
--
-- PROTECCIÓN. Si alguna tabla a eliminar tiene filas, falla y no cambia nada. Para borrar con datos
-- hay que confirmarlo antes, en la misma sesión:
--
--     set loyalty.eliminar_datos_de_venta = 'si, tengo respaldo';
--
-- Todo va en un solo bloque a propósito: aunque la herramienta no abra una transacción o siga después
-- de un error, o se aplica completo o no se aplica nada. Pasos y respaldo: docs/despliegue.md.
--
-- Requiere 20270103100000. No borra archivos: las fotos del bucket `product-photos` se retiran con la
-- API de Storage, nunca con SQL (docs/despliegue.md).
-- =====================================================================
do $retiro$
declare
  v_table text;
  v_rows bigint;
  v_with_data text[] := '{}';
begin
  -- Si otra sesión usa estas tablas, falla pronto en lugar de detener la operación del negocio.
  perform set_config('lock_timeout', '5s', true);
  -- Si RLS le ocultara filas a quien ejecuta esto, el conteo falla en lugar de dar cero.
  perform set_config('row_security', 'off', true);

  foreach v_table in array array[
    'products', 'product_categories', 'product_recipes',
    'stock_items', 'stock_balances', 'stock_movements', 'stock_unit_changes',
    'pos_sales', 'pos_sale_lines', 'sales_imports', 'sales_lines', 'expenses', 'nfc_devices'
  ] loop
    -- Bloqueada antes de contar: nadie agrega filas entre la revisión y el borrado.
    execute format('lock table public.%I in access exclusive mode', v_table);
    execute format('select count(*) from public.%I', v_table) into v_rows;
    if v_rows > 0 then
      v_with_data := v_with_data || format('%s (%s)', v_table, v_rows);
    end if;
  end loop;

  if cardinality(v_with_data) > 0
     and current_setting('loyalty.eliminar_datos_de_venta', true) is distinct from 'si, tengo respaldo' then
    raise exception 'No se eliminó nada. Estas tablas todavía tienen filas: %', array_to_string(v_with_data, ', ')
      using hint = 'Respalda la base y pide autorización al dueño. Después, en la misma sesión: '
        || 'set loyalty.eliminar_datos_de_venta = ''si, tengo respaldo'';';
  end if;

  -- El historial deja de apuntar a lo que se elimina, pero conserva los identificadores.
  alter table public.purchase_items drop constraint purchase_items_product_id_fkey;
  alter table public.ledger_events drop constraint ledger_events_nfc_device_id_business_id_fkey;
  comment on column public.purchase_items.product_id is
    'Identificador histórico: la tabla de productos ya no existe (ADR-042). Nombre y precio están en esta misma fila.';
  comment on column public.ledger_events.nfc_device_id is
    'Identificador histórico: los sellos NFC se retiraron (ADR-042). Los movimientos nuevos lo dejan vacío.';

  -- Sin `cascade`: si algo más dependiera de estas tablas, falla y no se elimina nada.
  drop view public.stock_movements_with_unit;
  drop table
    public.products, public.product_categories, public.product_recipes,
    public.stock_items, public.stock_balances, public.stock_movements, public.stock_unit_changes,
    public.pos_sales, public.pos_sale_lines, public.sales_imports, public.sales_lines, public.expenses, public.nfc_devices;

  -- Solo las usaban los triggers y restricciones de esas tablas. No queda ningún tipo huérfano.
  drop function private.normalize_product_category(), private.ensure_product_category(uuid, text),
    private.catalog_key(text), private.snapshot_stock_movement_unit();
end
$retiro$;
