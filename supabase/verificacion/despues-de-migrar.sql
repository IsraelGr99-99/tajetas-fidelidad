-- =====================================================================
-- Verificación después de migrar o de restaurar un respaldo. SOLO LECTURA.
--
-- Pégalo completo en el SQL Editor de Supabase, o con psql:  psql "$URL" -f supabase/verificacion/despues-de-migrar.sql
-- Cada renglón dice ok, aviso o MAL. No sigas ni abras la app mientras haya un MAL.
-- No muestra datos personales: solo conteos y nombres de tablas, funciones o permisos.
--
-- Al agregar una migración o cambiar permisos, actualiza las listas de abajo:
-- `tests/db/verificacion.test.ts` falla si no coinciden con el repositorio.
-- =====================================================================
do $verificacion$
declare
  -- Debe coincidir con supabase/migrations.
  v_migraciones constant text[] := regexp_split_to_array(btrim('
    20261022180000 20261022180100 20261022180200 20261022200000 20261023120000 20261023180000 20261024120000
    20261025100000 20261025110000 20261026100000 20261027100000 20261028100000 20261028110000 20261028120000
    20261028130000 20261029100000 20261029110000 20261029120000 20261029130000 20261029140000 20261029150000
    20261029155000 20261029160000 20261029170000 20261029180000 20261030100000 20261030110000 20261030120000
    20261030130000 20261218100000 20261218110000 20261222110000 20261222120000 20261231100000 20261231110000
    20270101100000 20270101110000 20270102100000 20270103100000 20270103110000 20270104100000 20270105100000
    20270106100000 20270107100000 20270108100000 20270109100000 20270110100000 20270111100000
  ', E' \r\n\t'), '\s+');
  -- Única migración que puede quedar pendiente: borra datos y pide autorización (ADR-042).
  v_opcional constant text := '20270103110000';
  -- RPC que puede llamar una persona con sesión. Cada una decide por dentro quién puede.
  v_con_sesion constant text[] := regexp_split_to_array(btrim('
    accept_platform_terms add_stamp adjust_stamps admin_find_customers authorize_billing business_summary
    claim_staff_invitations delete_my_customer_data disable_my_customer_account enroll_customer
    enroll_customer_with_birthday get_billing_status get_my_account_status get_my_birthday_offer get_my_card
    get_my_signup_eligibility get_platform_context get_public_business get_signup_status get_staff_context
    invite_staff issue_scan_token list_birthday_customers list_ledger list_staff my_card_status
    platform_audit_log platform_authorize_billing_sync platform_authorize_mfa_reset platform_billing_overview
    platform_change_slug platform_clear_demo platform_create_business platform_get_business platform_home
    platform_list_business_access platform_list_businesses platform_reissue_owner_invitation
    platform_resolve_billing_notice platform_revoke_owner_invitation platform_search_businesses
    platform_service_status platform_set_enrollment platform_set_signups platform_set_subscription
    platform_trial_notices_status
    publish_campaign_version reactivate_my_customer_account redeem_reward reverse_ledger_event
    revoke_staff_invitation set_business_brand set_business_card_design set_business_card_theme
    set_business_privacy set_customer_enrollment set_my_birthday_offer signup_create_business staff_claim_card
    staff_release_hold update_staff_member upsert_branch
  ', E' \r\n\t'), '\s+');
  -- RPC que solo llama el servidor con la llave secreta. Confían en quien las llama.
  v_solo_servidor constant text[] := regexp_split_to_array(btrim('
    billing_add_notice billing_apply_sync billing_begin_checkout billing_begin_sync billing_check_remote
    billing_close_checkout billing_fail_sync billing_finish_event billing_finish_reconcile billing_receive_event
    billing_reconcile_batch billing_record_checkout billing_set_customer billing_sync_subscription
    mfa_reset_begin mfa_reset_finish request_signup_code request_staff_login_code
    trial_notice_begin trial_notice_finish trial_notices_due
    wallet_apple_forget wallet_apple_issue wallet_apple_pass wallet_apple_push_done wallet_apple_push_due
    wallet_apple_register wallet_apple_served wallet_apple_status wallet_apple_unregister wallet_apple_updates
    wallet_card_snapshot
    wallet_class_begin wallet_class_finish wallet_due wallet_mark_synced wallet_pass_begin wallet_pass_finish
    wallet_pass_status wallet_register_pass wallet_stale_passes
  ', E' \r\n\t'), '\s+');
  v_sin_sesion constant text[] := array['get_public_business', 'get_signup_status'];
  v_privadas constant text[] := regexp_split_to_array(btrim('
    active_customer_ids can_operate_branch customer_business_ids has_role operable_branch_ids owns_card
    staff_business_ids staff_role_in
  ', E' \r\n\t'), '\s+');
  v_inmutables constant text[] := array['audit_log_append_only', 'audit_log_no_truncate', 'campaign_versions_append_only',
    'ledger_events_append_only', 'ledger_events_no_truncate', 'purchase_items_append_only'];
  v_salida jsonb := '[]'::jsonb;
  v record;
  v_mal text;
  v_aviso text;
begin
  -- Si algo de aquí abajo intentara escribir, PostgreSQL lo rechaza.
  perform set_config('transaction_read_only', 'on', true);

  -- Cada consulta devuelve (mal, aviso): NULL en los dos significa ok.
  for v in select * from (values
    (1, 'Migraciones aplicadas', $q$
      select (select 'faltan: ' || string_agg(x, ', ' order by x) from unnest($1) x where x <> $2 and x not in (select version from supabase_migrations.schema_migrations)),
        concat_ws('; ',
          case when $2 not in (select version from supabase_migrations.schema_migrations) then 'pendiente la que elimina las tablas de venta (' || $2 || '): no uses db push' end,
          (select 'aplicadas que este archivo no conoce: ' || string_agg(version, ', ' order by version) from supabase_migrations.schema_migrations where version <> all ($1))) $q$),
    (2, 'Tablas de venta según su migración', $q$
      select case when (to_regclass('public.products') is null) <> ($2 in (select version from supabase_migrations.schema_migrations))
        then 'el historial no coincide con las tablas que existen' end, null $q$),
    (3, 'Funciones que usa la app', $q$
      select 'faltan: ' || string_agg(x, ', ' order by x), null from unnest($3 || $4) x
      where x not in (select proname from pg_proc where pronamespace = 'public'::regnamespace) $q$),
    (4, 'Funciones abiertas sin sesión', $q$
      select 'cualquiera puede ejecutar: ' || string_agg(proname, ', ' order by proname), null from pg_proc
      where pronamespace = 'public'::regnamespace and proname <> all ($5) and has_function_privilege('anon', oid, 'execute') $q$),
    (5, 'Funciones abiertas con sesión', $q$
      select 'de más: ' || string_agg(proname, ', ' order by proname), null from pg_proc
      where has_function_privilege('authenticated', oid, 'execute')
        and (pronamespace = 'public'::regnamespace and proname <> all ($3) or pronamespace = 'private'::regnamespace and proname <> all ($6)) $q$),
    (6, 'Permisos que necesita la app', $q$
      select 'sin permiso: ' || string_agg(quien || ' ' || x, ', ' order by quien, x), null from (
        select 'authenticated' as quien, x from unnest($3) x union all select 'service_role', x from unnest($4) x
        union all select 'anon', x from unnest($5) x) e
      where exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = x)
        and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = x and has_function_privilege(quien, oid, 'execute')) $q$),
    (7, 'Tablas sin escritura ni lectura de más', $q$
      select 'abiertas: ' || string_agg(distinct rol || ' ' || relname, ', '), null
      from pg_class c, (values ('anon', 'select, insert, update, delete, truncate, references, trigger'), ('authenticated', 'insert, update, delete, truncate, references, trigger')) as r (rol, permisos)
      where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'v', 'm', 'p') and has_table_privilege(rol, c.oid, permisos) $q$),
    (8, 'Lo que se cree después no nace abierto', $q$
      select 'los permisos por defecto de public abren ' || string_agg(distinct case d.defaclobjtype when 'r' then 'tablas' when 'f' then 'funciones' else 'secuencias' end, ', ')
        || ' a anon o authenticated (pasa al restaurar en un proyecto nuevo)', null
      from pg_default_acl d, aclexplode(d.defaclacl) a
      where d.defaclnamespace = 'public'::regnamespace and d.defaclrole = (select relowner from pg_class where oid = 'public.businesses'::regclass)
        and a.grantee in ('anon'::regrole, 'authenticated'::regrole) $q$),
    (9, 'RLS activa en todas las tablas', $q$
      select 'sin RLS: ' || string_agg(oid::regclass::text, ', '), null from pg_class
      where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind in ('r', 'p') and not relrowsecurity $q$),
    (10, 'Funciones con search_path fijo', $q$
      select 'sin fijar: ' || string_agg(proname, ', '), null from pg_proc
      where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and prosecdef and coalesce(array_to_string(proconfig, ','), '') not like '%search_path=%' $q$),
    (11, 'Historial inmutable y triggers activos', $q$
      select concat_ws('; ',
        (select 'faltan: ' || string_agg(x, ', ') from unnest($7) x where x not in (select tgname from pg_trigger)),
        (select 'desactivados: ' || string_agg(tgname, ', ') from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and t.tgenabled <> 'O')), null $q$),
    (12, 'Saldos iguales a su historial', $q$
      select nullif(count(*), 0) || ' tarjetas no cuadran', null from public.loyalty_cards l
      left join (select card_id, sum(stamps_delta) as s, sum(rewards_delta) as r from public.ledger_events group by card_id) e on e.card_id = l.id
      where l.stamps_balance <> coalesce(e.s, 0) or l.rewards_balance <> coalesce(e.r, 0) $q$),
    (13, 'Cada negocio con suscripción', $q$
      select nullif(count(*), 0) || ' negocios sin fila: la base los trata como cerrados', null from public.businesses b
      where not exists (select 1 from private.subscriptions s where s.business_id = b.id) $q$),
    (14, 'Limpieza programada (pg_cron)', $q$
      select case when not exists (select 1 from cron.job where jobname = 'fidelidad-limpieza-temporal' and active)
        then 'falta el trabajo fidelidad-limpieza-temporal o está apagado' end,
        (select count(*) || ' ejecuciones fallidas en 24 horas' from cron.job_run_details where status = 'failed' and start_time > now() - interval '24 hours' having count(*) > 0) $q$),
    (15, 'Buckets de Storage', $q$
      select case when not exists (select 1 from storage.buckets where id = 'business-logos' and public and file_size_limit = 2097152 and allowed_mime_types = array['image/png'])
        then 'business-logos falta o no es público, de 2 MB y solo PNG' end,
        (select 'product-photos ya no se usa: vacíalo y bórralo desde Storage' from storage.buckets where id = 'product-photos') $q$),
    (16, 'Imágenes: solo escribe el servidor', $q$
      select case when (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and permissive = 'RESTRICTIVE'
          and policyname in ('imagenes_solo_servidor_insert', 'imagenes_solo_servidor_update', 'imagenes_solo_servidor_delete')) <> 3
        then 'faltan políticas imagenes_solo_servidor_* en storage.objects' end, null $q$),
    (17, 'Logotipos con su archivo registrado', $q$
      select nullif(count(*), 0) || ' negocios apuntan a un logotipo que no está en Storage', null from public.businesses b
      where b.card_logo_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'business-logos' and o.name = b.card_logo_path) $q$),
    (18, 'Administrador de plataforma', $q$
      select null, case when not exists (select 1 from private.platform_admins p join auth.mfa_factors f on f.user_id = p.user_id and f.status = 'verified' where p.active)
        then 'nadie activo con verificación en dos pasos: nombra al primero (docs/seguridad.md)' end $q$),
    (19, 'Negocios con dueño', $q$
      select null, nullif(count(*), 0) || ' negocios sin dueño activo' from public.businesses b
      where not exists (select 1 from public.staff_members s where s.business_id = b.id and s.role = 'owner' and s.active) $q$),
    (20, 'Registro de negocios', $q$
      select null, case when signups_open then 'está ABIERTO al público' end from private.platform_settings $q$)
  ) as t (n, revision, consulta)
  loop
    begin
      v_mal := null; v_aviso := null;
      execute v.consulta into v_mal, v_aviso
        using v_migraciones, v_opcional, v_con_sesion, v_solo_servidor, v_sin_sesion, v_privadas, v_inmutables;
    exception when others then
      v_mal := 'no se pudo revisar: ' || sqlerrm;
    end;
    v_salida := v_salida || jsonb_build_object('n', v.n, 'revision', v.revision,
      'estado', case when nullif(v_mal, '') is not null then 'MAL' when nullif(v_aviso, '') is not null then 'aviso' else 'ok' end,
      'detalle', concat_ws('; ', nullif(v_mal, ''), nullif(v_aviso, '')));
  end loop;
  -- Un valor de la sesión, no una tabla: así el resultado sale en un solo renglón por revisión.
  perform set_config('loyalty.verificacion', v_salida::text, false);
end
$verificacion$;

select r.n, r.revision, r.estado, r.detalle
from jsonb_to_recordset(current_setting('loyalty.verificacion')::jsonb) as r (n integer, revision text, estado text, detalle text)
order by r.n;
