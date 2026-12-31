-- Consulta de solo lectura para el proyecto Supabase DEMO.
-- Después de seed.sql: por empresa, 2 sucursales, 1 programa vigente y 0 clientes.
select b.slug, b.name, b.is_demo,
  (select count(*) from public.branches br where br.business_id = b.id) as sucursales,
  (select count(*) from public.campaigns c where c.business_id = b.id and c.is_active) as programas,
  (select count(*) from public.customers c where c.business_id = b.id) as clientes
from public.businesses b
order by b.slug;
