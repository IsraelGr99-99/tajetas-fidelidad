-- Datos iniciales (solo entorno local / proyecto nuevo): un negocio de ejemplo neutro.
-- No contiene clientes ni personal. Cada negocio real cambia su nombre, colores,
-- textos y programa desde la app: ver docs/personalizar-negocio.md.

insert into public.businesses (id, slug, name, timezone, currency, is_demo, customer_enrollment_open)
values ('00000000-0000-4000-8000-000000000001', 'negocio-ejemplo', 'Negocio de ejemplo', 'America/Mexico_City', 'MXN', true, true)
on conflict (id) do nothing;

insert into public.branches (id, business_id, slug, name, address)
values ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000001', 'principal',
        'Sucursal principal', null)
on conflict (id) do nothing;

insert into public.campaigns (id, business_id, name)
values ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 'Tarjeta de sellos')
on conflict (id) do nothing;

insert into public.campaign_versions (
  campaign_id, business_id, version, name, reward_description, stamps_required, stamps_per_purchase,
  reward_cap_kind, reward_cap_max_cents, min_seconds_between_earns, max_earns_per_day, change_reason, effective_from
)
select '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 1, 'Tarjeta de sellos',
       'Una recompensa de cortesía', 9, 1, 'min_eligible_item_in_completing_ticket', null, 600, 3,
       'Regla inicial de ejemplo', '2026-01-01T00:00:00-06:00'
where not exists (select 1 from public.campaign_versions where campaign_id = '00000000-0000-4000-8000-0000000000c1');

-- El personal elige qué se compró al dar un sello: hacen falta algunos productos.
-- Nombres y precios de ejemplo. Idempotente: no pisa lo que ya se haya modificado.
insert into public.products (business_id, name, category, price_cents, eligible_for_stamp) values
  ('00000000-0000-4000-8000-000000000001', 'Producto o servicio A (ejemplo)', 'General', 10000, true),
  ('00000000-0000-4000-8000-000000000001', 'Producto o servicio B (ejemplo)', 'General', 20000, true),
  ('00000000-0000-4000-8000-000000000001', 'Producto que no suma sello (ejemplo)', 'General', 5000, false)
on conflict (business_id, name) do nothing;
