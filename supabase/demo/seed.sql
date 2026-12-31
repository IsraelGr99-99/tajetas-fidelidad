-- Solo para un proyecto Supabase NUEVO y aislado de demostración.
-- No ejecutar sobre un proyecto con negocios reales. No contiene PII ni credenciales.
-- Dos negocios con sus sucursales y su programa de sellos, sin clientes ni movimientos.

begin;

do $$
begin
  if exists (
    select 1 from public.businesses
    where id not in ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001')
  ) then
    raise exception 'Seed DEMO cancelado: este proyecto contiene otras empresas';
  end if;
end $$;

insert into public.businesses (id, slug, name, timezone, currency, is_demo,
  card_background_color, card_secondary_color, card_text_color) values
  ('10000000-0000-4000-8000-000000000001', 'norte-barber-studio', 'Norte Barber Studio', 'America/Mexico_City', 'MXN', true, '#17243D', '#67D7CF', '#FFFFFF'),
  ('20000000-0000-4000-8000-000000000001', 'brisa-helados', 'Brisa Helados', 'America/Mexico_City', 'MXN', true, '#234D68', '#FFD48D', '#FFFFFF')
on conflict (id) do nothing;

insert into private.subscriptions (business_id, status) values
  ('10000000-0000-4000-8000-000000000001', 'courtesy'), ('20000000-0000-4000-8000-000000000001', 'courtesy')
on conflict (business_id) do nothing;

insert into public.branches (id, business_id, slug, name, address) values
  ('10000000-0000-4000-8000-0000000000b1', '10000000-0000-4000-8000-000000000001', 'centro', 'Centro', 'Centro, Puebla, Pue.'),
  ('10000000-0000-4000-8000-0000000000b2', '10000000-0000-4000-8000-000000000001', 'angelopolis', 'Angelópolis', 'Angelópolis, Puebla, Pue.'),
  ('20000000-0000-4000-8000-0000000000b1', '20000000-0000-4000-8000-000000000001', 'cholula', 'Cholula', 'San Pedro Cholula, Pue.'),
  ('20000000-0000-4000-8000-0000000000b2', '20000000-0000-4000-8000-000000000001', 'la-paz', 'La Paz', 'Col. La Paz, Puebla, Pue.')
on conflict (id) do nothing;

insert into public.campaigns (id, business_id, name) values
  ('10000000-0000-4000-8000-0000000000c1', '10000000-0000-4000-8000-000000000001', 'Cortes que cuentan'),
  ('20000000-0000-4000-8000-0000000000c1', '20000000-0000-4000-8000-000000000001', 'Momentos de sabor')
on conflict (id) do nothing;

insert into public.campaign_versions (campaign_id, business_id, version, name, reward_description,
  stamps_required, stamps_per_purchase, stamp_conditions, min_seconds_between_earns,
  max_earns_per_day, change_reason, effective_from)
select c.id, c.business_id, 1, c.name,
  case c.business_id when '10000000-0000-4000-8000-000000000001' then 'Un arreglo de barba de cortesía'
    else 'Una bola de helado de cortesía' end,
  case c.business_id when '10000000-0000-4000-8000-000000000001' then 6 else 8 end,
  1,
  case c.business_id when '10000000-0000-4000-8000-000000000001' then 'Cortes y arreglos de barba'
    else 'Helados, malteadas y paletas' end,
  600, 3,
  'Configuración inicial del programa', now() - interval '90 days'
from public.campaigns c
where c.id in ('10000000-0000-4000-8000-0000000000c1', '20000000-0000-4000-8000-0000000000c1')
  and not exists (select 1 from public.campaign_versions v where v.campaign_id = c.id);

-- El propietario y el equipo se vinculan DESPUÉS de crear usuarios con Supabase Auth.
-- Nunca insertar directamente en auth.users ni inventar credenciales en este archivo.

commit;
