# Llevar la base a la versión actual

Respaldar, estrenar un proyecto de Supabase (ruta B, la recomendada), actualizar el actual (ruta A) y restaurar. Por qué: ADR-049. Todo se ensayó en local; **nada se ha ejecutado en la nube**. El ensayo llegó hasta `20270109100000`; la siguiente, `20270110100000`, solo agrega una tabla y funciones y se probó aparte.

Todo en Git Bash, desde la raíz del repositorio y con Docker abierto. `psql` no está instalado en la PC; se usa el de la imagen de Supabase. La dirección es la de **Session pooler** (*Connect* en el panel). Se escribe sin que se vea y no se guarda:

```bash
read -rs URL; export URL          # pega la dirección completa y Enter
PSQL() { docker run --rm -i -e URL public.ecr.aws/supabase/postgres:17.12.0.012 sh -c 'psql "$URL" -v ON_ERROR_STOP=1 "$@"' sh "$@"; }
PSQL -At -c "select count(*) from public.businesses"   # ¿es el proyecto que crees?
```

## 0. Saber qué hay
1. `supabase migration list --remote="$URL"`. Anota la última aplicada.
2. Israel revisa si hay algo que conservar: `select slug, name, is_demo, (select count(*) from public.customers c where c.business_id = b.id) as clientes from public.businesses b order by created_at;`
3. Nada que conservar → ruta B. Algo → ruta A. Haz el respaldo en los dos casos.

## 1. Respaldo
Contiene datos personales: se queda en `.local-backups/`, que Git ignora, y se borra cuando deje de hacer falta.

```bash
D=.local-backups/$(date +%Y%m%d-%H%M); mkdir -p "$D"
supabase db dump --remote="$URL" --role-only -f "$D/roles.sql"
supabase db dump --remote="$URL" -f "$D/schema.sql"
supabase db dump --remote="$URL" --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes -f "$D/data.sql"
supabase db dump --remote="$URL" --schema supabase_migrations -f "$D/history_schema.sql"
supabase db dump --remote="$URL" --schema supabase_migrations --data-only --use-copy -f "$D/history_data.sql"
# Lo que el volcado omite
PSQL -q -At -c "set search_path=''" -c "select format('create policy %I on %I.%I as %s for %s to %s%s%s;', policyname, schemaname, tablename, permissive, cmd, array_to_string(roles, ','), ' using (' || qual || ')', ' with check (' || with_check || ')') from pg_policies where schemaname = 'storage'" > "$D/storage_policies.sql"
PSQL -q -At -c "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command) from cron.job" > "$D/cron.sql"
PSQL -q -At -c "select (select count(*) from public.loyalty_cards), (select sum(stamps_balance) from public.loyalty_cards), (select sum(rewards_balance) from public.loyalty_cards), (select count(*) from public.ledger_events), (select count(*) from auth.users)" | tee "$D/conteos.txt"
ls -la "$D"                       # ninguno vacío
```
Los archivos van aparte: descarga `business-logos` (y `product-photos` si aún interesa) desde Storage, conservando las carpetas. **Un respaldo que no se ha restaurado no cuenta**: haz el paso 4 en un proyecto de prueba, o en un Supabase local, antes de seguir con la ruta A.

## 2. Ruta B: proyecto nuevo
1. Crea el proyecto con Postgres 17, en la región más cercana a los clientes. Guarda la contraseña en tu gestor. El plan gratuito permite dos activos: quizá debas pausar el anterior.
2. Repite `read -rs URL` con la dirección **del nuevo**. `select count(*) from auth.users` debe dar 0.
3. `supabase db push --remote="$URL" --dry-run` debe listar las 47 migraciones, desde `20261022180000`. Después, sin `--dry-run`. La destructiva se aplica sin preguntar porque no hay nada que borrar. No ejecutes `seed.sql`.
4. Ejecuta `supabase/verificacion/despues-de-migrar.sql` en el SQL Editor. Esperado: ningún **MAL**, y dos avisos (`product-photos` y falta de administrador).
5. En Storage, borra el bucket `product-photos`: nace vacío y nadie lo usa.
6. Configura lo que no viaja en migraciones: direcciones de Auth, SMTP, plantillas con `{{ .Token }}`, CAPTCHA, TOTP, límites, contraseña mínima de 12 y avisos de seguridad. Está en `docs/despliegue.md`, sección 4.
7. En el hosting cambia `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` y `SUPABASE_SECRET_KEY`, guarda las anteriores en tu gestor y **vuelve a compilar**: las dos primeras quedan dentro del build.
8. Primer administrador: *Authentication → Users → Add user* con correo confirmado, nómbralo con la consulta de `docs/seguridad.md` (debe devolver una fila) y activa su segundo paso de inmediato en `/plataforma`.
9. Crea un negocio de prueba; entra como su dueño; da un sello, canjea y sube un logotipo. Repite el paso 4.
10. Programa la conciliación de cobro, la de Wallet y los avisos solo si están configurados.

**Volver atrás:** restaura en el hosting las tres variables anteriores **y la versión anterior de la app**, y recompila. El proyecto viejo no se tocó. Lo que se haya registrado en el nuevo no pasa al viejo. Conserva el viejo pausado; en el plan gratuito hay un plazo para reactivarlo: confírmalo en el panel.

## 3. Ruta A: actualizar el proyecto actual
1. Respaldo del paso 1, ya restaurado en otra base y con los conteos iguales.
2. **Detén la app.** Unas migraciones piden publicar antes la app y otras después; todas juntas, solo sin nadie usándola.
3. Aparta la destructiva: `mv supabase/migrations/20270103110000_elimina_tablas_de_venta.sql ..`
4. `supabase db push --remote="$URL" --dry-run`. Con la nube en `20261030130000` lista **18**, de `20261218100000` a `20270111100000`. Si también aparecen `20261030120000` o `20261030130000`, es normal si no estaban. Si aparece la apartada o algo anterior, detente.
5. El mismo mandato sin `--dry-run`. Si una falla, esa no dejó nada y las anteriores quedaron registradas: corrige la causa y repite. Nunca pegues un archivo por partes.
6. Devuelve el archivo a su carpeta. Desde ahora `db push` pedirá `--include-all`: **no lo uses**, intentaría aplicar la destructiva.
7. Ejecuta el guion de verificación. Esperado: ningún MAL; aviso de destructiva pendiente. Compara `conteos.txt`.
8. Publica la app nueva, da un sello, canjea una recompensa anterior y revisa `/movimientos`.
9. La destructiva puede esperar. Con autorización escrita de Israel, sigue «Cómo aplicar la destructiva» (`docs/despliegue.md`), regístrala con `supabase migration repair --status applied 20270103110000 --remote="$URL"` y repite el paso 7.

**Volver atrás:** si solo falla la app nueva, no publiques la anterior sin leer las notas de cada migración: la versión de octubre necesita funciones que `20270103100000` retiró. Lo seguro es restaurar el respaldo en un proyecto nuevo (paso 4) y apuntar ahí la app anterior. Lo registrado después del respaldo se pierde.

## 4. Restaurar un respaldo
En un proyecto **nuevo y vacío**; nunca encima de otro. Con `URL` apuntando al nuevo:

```bash
{ echo 'begin;'
  # Imprescindible y ANTES del esquema: sin esto cualquiera puede ejecutar las funciones internas.
  for x in tables sequences functions; do echo "alter default privileges for role postgres in schema public revoke all on $x from anon, authenticated, service_role;"; done
  cat "$D/roles.sql" "$D/schema.sql"; echo 'set session_replication_role = replica;'; cat "$D/data.sql"; echo 'commit;'; } | PSQL -q
{ echo 'begin;'; cat "$D/history_schema.sql" "$D/history_data.sql"; echo 'commit;'; } | PSQL -q
{ echo 'begin;'; cat "$D/storage_policies.sql" "$D/cron.sql"; echo 'commit;'; } | PSQL -q
```
1. Si falla, no queda nada a medias. Causas conocidas según Supabase: renglones con `OWNER TO "supabase_admin"` en `schema.sql` o `GRANT "postgres" TO "cli_login_postgres"` en `roles.sql`. Coméntalos y repite.
2. Sube los archivos de Storage con las mismas rutas.
3. Compara `conteos.txt` y ejecuta el guion de verificación. Un respaldo de esta versión debe dar cero MAL. Uno de `20261030130000` marca MAL en 1, 3, 5, 7, 13, 15, 16, 18 y 20 porque le falta lo nuevo. **Los renglones 4 y 8 deben decir ok**, y el 7 solo puede nombrar `anon branches, anon businesses`: otra cosa significa que la base quedó abierta.
4. Repite los pasos 6 y 7 de la ruta B. Las sesiones abiertas se cierran y todos vuelven a entrar; contraseñas y cuentas se conservan. Comprueba un segundo paso real.
