-- =====================================================================
-- H-02 (auditoría 2026-12): verificación en dos pasos OBLIGATORIA para
-- owner y admin. Ver ADR-032 en docs/decisiones.md.
--
-- Antes (20261028100000_audit_fixes.sql, M4): se exigía aal2 solo si el
-- usuario ya tenía un factor verificado; sin factor, una contraseña robada
-- bastaba para administrar.
-- Ahora: owner/admin necesitan SIEMPRE una sesión aal2 con un factor TOTP
-- verificado. Sin eso, la base los trata como si no tuvieran el rol:
--   * staff_role_in / has_role / is_admin devuelven nulo/falso, así que toda
--     RPC administrativa, política RLS de lectura y política de Storage que
--     dependa de ellas los rechaza (forbidden / not_found / sin filas).
--   * can_operate_branch también lo exige para owner/admin (barra y caja).
--     Manager y barista NO cambian: siguen operando con aal1 (ADR-018/N2).
-- La app lleva a owner/admin a inscribir su factor o a confirmar el código
-- (/cuenta/verificacion), así que nadie queda bloqueado.
-- =====================================================================

-- Sesión de segundo paso completa: aal2 en el JWT y un factor verificado.
-- (Supabase solo emite aal2 tras verificar un factor; exigir además el factor
-- cubre el caso de quitarlo con una sesión aal2 todavía vigente.)
create or replace function private.mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
     and exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
$$;

revoke execute on function private.mfa_satisfied() from public, anon, authenticated;

-- ¿Tiene owner/admin un factor ya inscrito? Solo informa a la UI si debe
-- pedir el código (con factor) o guiar la inscripción (sin factor).
create or replace function private.mfa_enrolled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
$$;

revoke execute on function private.mfa_enrolled() from public, anon, authenticated;

-- Barra y caja: owner/admin también necesitan aal2 (decisión de ADR-032;
-- sustituye a la excepción N2 solo para estos dos roles).
create or replace function private.can_operate_branch(p_branch_id uuid, p_roles public.staff_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.branches b
    join public.staff_members sm on sm.business_id = b.business_id and sm.user_id = auth.uid() and sm.active
    where b.id = p_branch_id
      and b.active
      and sm.role = any (p_roles)
      and (sm.role not in ('owner', 'admin') or private.mfa_satisfied())
      and (
        sm.role in ('owner', 'admin')
        or exists (select 1 from public.staff_branch_access a where a.staff_member_id = sm.id and a.branch_id = b.id)
      )
  )
$$;

-- Contexto del personal: agrega `mfa_enrolled` para que la UI sepa si debe
-- inscribir el factor o solo pedir el código. `mfa_pending` sigue igual de
-- nombre, pero ahora es verdadero para todo owner/admin sin sesión aal2.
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
