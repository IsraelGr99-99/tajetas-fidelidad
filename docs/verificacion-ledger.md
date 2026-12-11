# Verificación del ledger transaccional

La migración `supabase/migrations/002_ledger_transactions.sql` expone estos RPC:

- `earn(business_id, branch_id, customer_id, campaign_version_id, idempotency_key, purchase_reference_hash)` suma un sello.
- `redeem(business_id, branch_id, customer_id, campaign_version_id, idempotency_key)` descuenta `campaign_versions.stamps_required` de forma atómica.
- `reverse(business_id, event_id, idempotency_key, reason)` crea un evento compensatorio y solo permite una reversión por evento.
- `manual_adjustment(business_id, branch_id, customer_id, stamps_delta, idempotency_key, reason)` permite correcciones entre `-100` y `100`, solo a owner/manager.

## Propiedades verificadas por diseño

1. Las cuatro funciones son `SECURITY DEFINER`, validan membresía y sucursal para usuarios autenticados, y aceptan `service_role` únicamente como proceso backend confiable. Son las únicas escrituras otorgadas al rol `authenticated`.
2. El cliente se bloquea con `SELECT ... FOR UPDATE` antes de calcular el balance. Por eso dos canjes concurrentes no pueden gastar los mismos sellos.
3. La clave de idempotencia se bloquea con `pg_advisory_xact_lock` y es única por negocio. Repetir el mismo request devuelve la misma fila; reutilizar la clave con otro payload aborta con `P0001`.
4. Las reversiones son append-only: no actualizan el evento original. El balance suma sus eventos aceptados y el evento `reverse` usa el delta opuesto.
5. Las operaciones que dejarían el balance negativo abortan toda la transacción. No se inserta un evento parcial.

## Smoke test en un proyecto local

Ejecutar primero `supabase db reset`. Con una sesión autenticada y fixtures de un negocio, una sucursal, un cliente, una membresía activa y una campaña vigente, ejecutar el siguiente SQL reemplazando los UUID:

```sql
-- El RPC devuelve una fila accepted con stamps_delta = 1.
select * from public.earn(
  'BUSINESS_UUID', 'BRANCH_UUID', 'CUSTOMER_UUID', 'CAMPAIGN_UUID',
  'smoke-earn-1', 'purchase-hash-1'
);

-- La segunda llamada debe devolver el mismo id y no crear otra fila.
select * from public.earn(
  'BUSINESS_UUID', 'BRANCH_UUID', 'CUSTOMER_UUID', 'CAMPAIGN_UUID',
  'smoke-earn-1', 'purchase-hash-1'
);

select count(*) = 1 as idempotent_earn
from public.ledger_events
where business_id = 'BUSINESS_UUID'
  and idempotency_key = 'smoke-earn-1';

-- Con stamps_required = 1, el primer canje queda en cero.
select * from public.redeem(
  'BUSINESS_UUID', 'BRANCH_UUID', 'CUSTOMER_UUID', 'CAMPAIGN_UUID',
  'smoke-redeem-1'
);

-- Este segundo canje debe abortar por balance insuficiente; no deja fila.
select * from public.redeem(
  'BUSINESS_UUID', 'BRANCH_UUID', 'CUSTOMER_UUID', 'CAMPAIGN_UUID',
  'smoke-redeem-2'
);

-- Un owner/manager puede revertir el earn usando el id devuelto por el primer RPC.
select * from public.reverse(
  'BUSINESS_UUID', 'EARN_EVENT_UUID', 'smoke-reverse-1', 'compra cancelada'
);

-- Un segundo reverse del mismo evento debe abortar y no crear otra fila.
select * from public.reverse(
  'BUSINESS_UUID', 'EARN_EVENT_UUID', 'smoke-reverse-2', 'duplicado'
);

-- Un owner/manager puede corregir el balance con motivo obligatorio.
select * from public.manual_adjustment(
  'BUSINESS_UUID', 'BRANCH_UUID', 'CUSTOMER_UUID', 2,
  'smoke-adjustment-1', 'compensación aprobada'
);

-- Un request distinto con una clave ya usada debe abortar con P0001.
select * from public.earn(
  'BUSINESS_UUID', 'BRANCH_UUID', 'CUSTOMER_UUID', 'CAMPAIGN_UUID',
  'smoke-earn-1', 'different-purchase-hash'
);
```

Para comprobar la concurrencia real, ejecutar dos sesiones simultáneas con varios `earn` y un `redeem` usando claves distintas. Después:

```sql
select coalesce(sum(stamps_delta) filter (where status = 'accepted'), 0) as balance
from public.ledger_events
where customer_id = 'CUSTOMER_UUID';

select id, event_type, stamps_delta, reversal_of_event_id, validation
from public.ledger_events
where customer_id = 'CUSTOMER_UUID'
order by created_at;
```

El balance debe coincidir con la suma de los eventos aceptados; nunca debe haber más de una fila `reverse` para el mismo `reversal_of_event_id`, y los canjes aceptados no pueden producir un balance negativo.

## Checks recomendados

```bash
supabase db reset
supabase db lint
npm run lint
npm run build
```

`supabase db reset` y `supabase db lint` requieren Supabase CLI y Docker. El smoke test requiere fixtures y una sesión autenticada; no se incluyen credenciales ni datos reales en el repositorio.
