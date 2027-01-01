> Borrador para integrar. Parte 1 → `docs/decisiones.md`. Parte 2 → `docs/despliegue.md`, sección 4. Parte 3, correcciones a textos que ya existen.

## 2027-01-01 · ADR-049 Llegar a la versión actual en un proyecto de Supabase nuevo, con un camino de vuelta ensayado

**Decisión propuesta: ruta B, proyecto nuevo y limpio.** El proyecto actual se respalda, se deja intacto y se pausa; volver atrás es apuntar la app otra vez a él. La ruta A (actualizar el actual) también funciona y queda escrita por si Israel quiere conservar algo de la demo.

| | A. Actualizar el actual | B. Proyecto nuevo |
|---|---|---|
| Esquema final | el mismo | el mismo: 5332 líneas idénticas, permisos incluidos |
| Datos de la demo | se conservan | no pasan |
| Migración que borra datos | hay que apartarla o autorizarla | se aplica sobre tablas vacías: no borra nada |
| Migraciones en la nube | 16 o más sobre un punto de partida **sin confirmar** | las 46, desde cero |
| Volver atrás | restaurar un respaldo | cambiar variables y recompilar |
| Trabajo manual | respaldo, ensayo, ventana sin app | configurar Auth, correo, CAPTCHA y primer administrador |

A solo conviene si hay algo que conservar, y se sabe que no: lo de la nube es una demo. **Falta que Israel lo confirme viendo la lista de negocios y el número de clientes.** Cuando haya clientes reales B deja de ser opción, y cada cambio irá por A.

**Qué no se sabe de la nube.** El supuesto era que tiene hasta `20261030130000`. Ningún documento lo afirma: lo último que Israel informó son `20261030100000` y `20261030110000` (`respaldo-tarjetas-fotos.md`), y `multitenant-preview.md` dice que la `130000` **no** se aplicó. Además hay dos proyectos: el de pruebas y el de demostración (`demo-aislada.md`), que sí tiene ventas y gastos sintéticos. El primer paso es siempre `migration list`.

**Ensayo** (Supabase local propio, Postgres 17.12, CLI 3.8.0, datos sintéticos: 6 negocios, 3000 clientes, 53 846 movimientos, 43 060 compras, 3024 cuentas de Auth, 18 archivos).
- Las 16 migraciones no destructivas tardan unos 0.25 s en total, ninguna más de 40 ms. Todas las filas anteriores conservan conteo y hash; lo único que cambia son los formatos permitidos en dos buckets. 0 saldos descuadrados. Después se sella, se canjea una recompensa anterior, el dueño entra con contraseña y segundo paso, y los logotipos abren.
- **`supabase db push` se detiene en `20270103110000`** si hay filas, sin cambiar nada, y bloquea las seis siguientes. Con ese archivo apartado se aplican sin problema. Aplicarlo después, con la confirmación, deja exactamente el mismo esquema.
- La destructiva borra 13 tablas: `products`, `product_categories`, `product_recipes`, `stock_items`, `stock_balances`, `stock_movements`, `stock_unit_changes`, `pos_sales`, `pos_sale_lines`, `sales_imports`, `sales_lines`, `expenses` y `nfc_devices`; además, una vista y cuatro funciones internas. Compras, partidas, movimientos y saldos quedan igual.
- **Fallo a la mitad.** La CLI aplica cada archivo en una transacción: un archivo roto no dejó nada, ni su registro. Sin transacción, 14 de las 17 quedan a medias y no se pueden repetir: nunca se ejecutan por partes.
- **Dos veces.** Solo `20261218100000` y `20261222120000` se pueden repetir. Las demás fallan en la primera instrucción repetida y no cambian nada.
- **Candados.** `20270101100000` bloquea 26 tablas de la app y `storage.objects` a la vez; `20270102100000` recorre todo `ledger_events` con la tabla bloqueada. Son milisegundos, pero solo la destructiva tiene tiempo de espera máximo: si otra sesión tiene una transacción abierta, las demás esperan y hacen fila delante de la app. Por eso A se hace con la app detenida.

**Hallazgo: el procedimiento oficial de restauración abre la base.** En un proyecto nuevo, Supabase concede por defecto a `anon` y `authenticated` todo lo que se crea en `public`, y el volcado solo anota concesiones, no lo que se había quitado. Tras restaurar la versión actual siguiendo la [guía oficial](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore), un visitante sin sesión podía ejecutar **las 89 funciones** de `public` en lugar de 2, entre ellas `billing_apply_sync` y `mfa_reset_finish`; se comprobó por la API con `wallet_stale_passes`, que devolvió identificadores de tarjetas. RLS siguió protegiendo las tablas. Se evita quitando esos permisos por defecto **antes** de cargar el esquema; con eso, esquema y permisos quedan idénticos al original. Las migraciones desde cero no tienen el problema. Supabase [anunció](https://supabase.com/docs/guides/api/securing-your-api) que dejará de conceder por defecto: el paso vale en los dos casos, y las migraciones no dependen de esas concesiones (probado en PGlite).

**Qué más no trae el volcado oficial** (comprobado): el trabajo de `pg_cron`, las políticas propias sobre `storage.objects`, el historial de migraciones y los archivos de Storage (18 de 18 faltaban). Sí trae cuentas, contraseñas, factores TOTP y los registros de los archivos. La restauración completa tardó entre 8 y 11 segundos con un respaldo de 50 MB. Los mandatos de la parte 2 para respaldar, restaurar y actualizar se ejecutaron tal cual contra el ensayo.

**Respaldos por plan** ([documentación](https://supabase.com/docs/guides/platform/backups), 1/1/2027). Gratuito: ninguno administrado, solo lo que se exporte a mano; se pausa tras una semana con poca actividad y admite dos proyectos activos. Pro: diario, 7 días. Team: 14. Enterprise: hasta 30. PITR es un complemento de pago (cerca de 100 USD al mes por 7 días) y sustituye a los diarios. **Ninguno incluye los archivos de Storage.** Restaurar en el mismo proyecto lo deja fuera de servicio mientras tanto; restaurar en uno nuevo exige plan de pago y copia también los trabajos de `pg_cron`, que empiezan a correr solos. **Antes del primer cliente real hace falta Pro**, más una copia propia de los archivos.

**Verificación.** `supabase/verificacion/despues-de-migrar.sql` hace 20 revisiones de solo lectura y no muestra datos personales. Sobre la restauración sin corregir marcó 8 en MAL, incluidos los permisos abiertos. `tests/db/verificacion.test.ts` obliga a mantener sus listas al día.

**Sin verificar.** Nada se ejecutó en la nube: ni el estado real, ni los tiempos, ni `--remote`. Tampoco la copia de archivos con `supabase storage cp` (el ensayo usó la API) ni la restauración dentro de un proyecto que ya tiene datos. En la nube, los factores TOTP podrían no servir en otro proyecto: hay que probar uno antes de contar con ello.

---

## Parte 2 · Procedimiento para `docs/despliegue.md`

Todo en Git Bash, desde la raíz del repositorio y con Docker abierto. `psql` no está instalado en la PC; se usa el de la imagen de Supabase. La dirección es la de **Session pooler** (*Connect* en el panel). Se escribe sin que se vea y no se guarda:

```bash
read -rs URL; export URL          # pega la dirección completa y Enter
PSQL() { docker run --rm -i -e URL public.ecr.aws/supabase/postgres:17.12.0.012 sh -c 'psql "$URL" -v ON_ERROR_STOP=1 "$@"' sh "$@"; }
PSQL -At -c "select count(*) from public.businesses"   # ¿es el proyecto que crees?
```

### 0. Saber qué hay
1. `supabase migration list --remote="$URL"`. Anota la última aplicada.
2. Israel revisa si hay algo que conservar: `select slug, name, is_demo, (select count(*) from public.customers c where c.business_id = b.id) as clientes from public.businesses b order by created_at;`
3. Nada que conservar → ruta B. Algo → ruta A. Haz el respaldo en los dos casos.

### 1. Respaldo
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

### 2. Ruta B: proyecto nuevo
1. Crea el proyecto con Postgres 17, en la región más cercana a los clientes. Guarda la contraseña en tu gestor. El plan gratuito permite dos activos: quizá debas pausar el anterior.
2. Repite `read -rs URL` con la dirección **del nuevo**. `select count(*) from auth.users` debe dar 0.
3. `supabase db push --remote="$URL" --dry-run` debe listar las 46 migraciones, desde `20261022180000`. Después, sin `--dry-run`. La destructiva se aplica sin preguntar porque no hay nada que borrar. No ejecutes `seed.sql`.
4. Ejecuta `supabase/verificacion/despues-de-migrar.sql` en el SQL Editor. Esperado: ningún **MAL**, y dos avisos (`product-photos` y falta de administrador).
5. En Storage, borra el bucket `product-photos`: nace vacío y nadie lo usa.
6. Configura lo que no viaja en migraciones: direcciones de Auth, SMTP, plantillas con `{{ .Token }}`, CAPTCHA, TOTP, límites, contraseña mínima de 12 y avisos de seguridad. Está en esta misma sección.
7. En el hosting cambia `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` y `SUPABASE_SECRET_KEY`, guarda las anteriores en tu gestor y **vuelve a compilar**: las dos primeras quedan dentro del build.
8. Primer administrador: *Authentication → Users → Add user* con correo confirmado, nómbralo con la consulta de `docs/seguridad.md` (debe devolver una fila) y activa su segundo paso de inmediato en `/plataforma`.
9. Crea un negocio de prueba; entra como su dueño; da un sello, canjea y sube un logotipo. Repite el paso 4.
10. Programa la conciliación de cobro y la de Wallet solo si están configuradas.

**Volver atrás:** restaura en el hosting las tres variables anteriores **y la versión anterior de la app**, y recompila. El proyecto viejo no se tocó. Lo que se haya registrado en el nuevo no pasa al viejo. Conserva el viejo pausado; en el plan gratuito hay un plazo para reactivarlo: confírmalo en el panel.

### 3. Ruta A: actualizar el proyecto actual
1. Respaldo del paso 1, ya restaurado en otra base y con los conteos iguales.
2. **Detén la app.** Unas migraciones piden publicar antes la app y otras después; todas juntas, solo sin nadie usándola.
3. Aparta la destructiva: `mv supabase/migrations/20270103110000_elimina_tablas_de_venta.sql ..`
4. `supabase db push --remote="$URL" --dry-run`. Con la nube en `20261030130000` lista **16**, de `20261218100000` a `20270109100000`. Si también aparecen `20261030120000` o `20261030130000`, es normal si no estaban. Si aparece la apartada o algo anterior, detente.
5. El mismo mandato sin `--dry-run`. Si una falla, esa no dejó nada y las anteriores quedaron registradas: corrige la causa y repite. Nunca pegues un archivo por partes.
6. Devuelve el archivo a su carpeta. Desde ahora `db push` pedirá `--include-all`: **no lo uses**, intentaría aplicar la destructiva.
7. Ejecuta el guion de verificación. Esperado: ningún MAL; aviso de destructiva pendiente. Compara `conteos.txt`.
8. Publica la app nueva, da un sello, canjea una recompensa anterior y revisa `/movimientos`.
9. La destructiva puede esperar. Con autorización escrita de Israel, sigue «Cómo aplicar la destructiva», regístrala con `supabase migration repair --status applied 20270103110000 --remote="$URL"` y repite el paso 7.

**Volver atrás:** si solo falla la app nueva, no publiques la anterior sin leer las notas de cada migración: la versión de octubre necesita funciones que `20270103100000` retiró. Lo seguro es restaurar el respaldo en un proyecto nuevo (paso 4) y apuntar ahí la app anterior. Lo registrado después del respaldo se pierde.

### 4. Restaurar un respaldo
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

---

## Parte 3 · Correcciones a textos actuales
- `despliegue.md`, «Cómo aplicar la destructiva», paso 2: los dos volcados no bastan para restaurar; remitir al paso 1 de arriba.
- `respaldo-tarjetas-fotos.md` y `despliegue.md` usan `--linked`: la CLI 3.8 avisa que lo retirará en la versión 4; usar `--remote`.
- `despliegue.md`, «Integrations → Cron»: el guion ya lo revisa. Si falta: `select cron.schedule('fidelidad-limpieza-temporal', '17 * * * *', 'select private.cleanup_ephemeral()');`
- **Ninguna migración necesita arreglo.** Para las futuras que bloqueen tablas con la app en uso, empezar con `set local lock_timeout = '5s';`, como ya hace la destructiva.
