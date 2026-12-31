-- Datos iniciales (solo entorno local / proyecto nuevo): un negocio de ejemplo neutro.
-- No contiene clientes ni personal. Cada negocio real cambia su nombre, colores,
-- textos y programa desde la app: ver docs/personalizar-negocio.md.

insert into public.businesses (id, slug, name, timezone, currency, is_demo, customer_enrollment_open)
values ('00000000-0000-4000-8000-000000000001', 'negocio-ejemplo', 'Negocio de ejemplo', 'America/Mexico_City', 'MXN', true, true)
on conflict (id) do nothing;

insert into private.subscriptions (business_id, status) values ('00000000-0000-4000-8000-000000000001', 'courtesy')
on conflict (business_id) do nothing;

insert into public.branches (id, business_id, slug, name, address)
values ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000001', 'principal',
        'Sucursal principal', null)
on conflict (id) do nothing;

insert into public.campaigns (id, business_id, name)
values ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 'Tarjeta de sellos')
on conflict (id) do nothing;

insert into public.campaign_versions (
  campaign_id, business_id, version, name, reward_description, stamps_required, stamps_per_purchase,
  min_seconds_between_earns, max_earns_per_day, change_reason, effective_from
)
select '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 1, 'Tarjeta de sellos',
       'Una recompensa de cortesía', 9, 1, 600, 3,
       'Regla inicial de ejemplo', '2026-01-01T00:00:00-06:00'
where not exists (select 1 from public.campaign_versions where campaign_id = '00000000-0000-4000-8000-0000000000c1');
