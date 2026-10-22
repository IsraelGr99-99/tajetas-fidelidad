-- Café Nómada / Fidelidad
-- Políticas mínimas para que el servidor pueda construir el contexto del usuario
-- usando el cliente Supabase autenticado y RLS.

create policy business_memberships_can_read_own
  on public.business_memberships
  for select
  using (user_id = auth.uid() and active);

create policy branch_memberships_can_read_own
  on public.branch_memberships
  for select
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.branches b
      join public.business_memberships bm
        on bm.business_id = b.business_id
       and bm.user_id = auth.uid()
       and bm.active
      where b.id = branch_memberships.branch_id
        and b.active
    )
  );

create or replace function public.is_branch_member(target_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.branch_memberships bm
    join public.business_memberships bu
      on bu.user_id = bm.user_id
     and bu.active
    join public.branches b
      on b.id = bm.branch_id
     and b.business_id = bu.business_id
     and b.active
    where bm.user_id = auth.uid()
      and bm.branch_id = target_branch_id
  );
$$;

-- La asignación a sucursal no concede acceso a otro negocio. Esta función es
-- consumible por políticas posteriores sin abrir tablas de membresía al cliente.
create or replace function public.has_business_role(
  target_business_id uuid,
  minimum_role public.membership_role
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.business_memberships
    where user_id = auth.uid()
      and business_id = target_business_id
      and active
      and case minimum_role
        when 'staff' then role in ('staff', 'manager', 'owner')
        when 'manager' then role in ('manager', 'owner')
        when 'owner' then role = 'owner'
      end
  );
$$;

revoke all on function public.has_business_role(uuid, public.membership_role) from public;
grant execute on function public.has_business_role(uuid, public.membership_role) to authenticated;

-- Evita que las funciones de autorización queden invocables por anon.
revoke all on function public.is_business_member(uuid) from anon;
revoke all on function public.is_branch_member(uuid) from anon;
grant execute on function public.is_business_member(uuid) to authenticated;
grant execute on function public.is_branch_member(uuid) to authenticated;
grant execute on function public.is_business_member(uuid) to anon;
grant execute on function public.is_branch_member(uuid) to anon;
