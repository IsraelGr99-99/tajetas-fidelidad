# Despliegue en `loyalty.iautomexa.com`

Referencia técnica para publicar en **Hostinger** con Next.js como servidor Node 22+. No basta un hosting de archivos estáticos porque la app tiene rutas y acciones de servidor.

**Empieza por `docs/lanzamiento.md`**: dice en qué orden se hace cada cosa. Para la base, `docs/migrar-supabase.md`.

## 1. Proyecto en el hosting
1. Confirma el plan: [Hostinger ofrece Node.js Web Apps en Business Web Hosting y Cloud](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/). En VPS el despliegue es manual. Si el plan no muestra **Web App**, no publiques esta aplicación como sitio estático.
2. En hPanel: **Websites → Create Website → Web App → Import Git Repository**. Usa este flujo de Node.js, no el menú Git para sitios PHP/HTML. Conecta `IsraelGr99-99/tajetas-fidelidad` y selecciona la rama `main`. [Guía oficial de Hostinger](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/).
3. Confirma Next.js como framework; usa `npm run build` (este proyecto compila con Webpack) y `npm run start` si Hostinger solicita comandos. Selecciona Node 22.x. [Hostinger indica usar Webpack para Next.js 16.3.3+ por GLIBC](https://www.hostinger.com/support/how-to-fix-next-js-16-turbopack-build-errors-on-hostinger/). Revisa el log de despliegue antes de conectar el dominio.

## 2. Variables de entorno (Production)
Configúralas en **Website Dashboard → Environment variables** de la Node.js Web App; no subas `.env.local` ni pegues secretos en el repositorio. Los valores `NEXT_PUBLIC_*` se incorporan al build: si cambian, vuelve a desplegar. Las variables de servidor requieren reiniciar la app tras cambiarlas. [Guía oficial de variables de Hostinger](https://www.hostinger.com/support/how-to-edit-or-add-environment-variables-after-deployment/).

| Variable | Valor en producción | Secreta |
|---|---|---|
| `NEXT_PUBLIC_APP_URL` | `https://loyalty.iautomexa.com` | no |
| `NEXT_PUBLIC_BUSINESS_URL` | `https://iautomexa.com` | no |
| `NEXT_PUBLIC_PHONE_AUTH_ENABLED` | `false` | no |
| `NEXT_PUBLIC_SUPABASE_URL` | la de tu proyecto | no |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | no |
| `SUPABASE_SECRET_KEY` | `sb_secret_…`. Sin ella no se pueden subir ni quitar logotipos (ADR-037) | **sí** |
| `GOOGLE_WALLET_ISSUER_ID` | el de tu emisor | no |
| `GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64` | solo si ya tienes una cuenta de servicio configurada; de lo contrario, deja Wallet como no configurado | **sí** |
| `GOOGLE_WALLET_MODE` | `demo` (hasta que Google apruebe la emisión pública) | no |
| `GOOGLE_WALLET_LOGO_URL` | logotipo de la plataforma, para negocios sin logotipo propio | no |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | ver paso 4 | no |
| `REQUIRE_CAPTCHA` | `true`. Con ella, el build y el arranque fallan si falta la Site Key de Turnstile (H-20). Debe estar definida **también al compilar** para que el error aparezca en el log del build. `next start` también lee `next.config.mjs`: deja `NEXT_PUBLIC_TURNSTILE_SITE_KEY` definida en el entorno de ejecución, no solo en el build | no |
| `STRIPE_MODE`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID`, `STRIPE_ACCEPTED_PRICE_IDS`, `STRIPE_LIVE_AUTHORIZED`, `STRIPE_TEST_BUSINESSES`, `BILLING_CRON_SECRET` | ver `docs/cobros.md`. Vacías: el cobro queda apagado. Llaves de prueba y reales mezcladas impiden arrancar | la llave, el secreto del webhook y el de la conciliación, **sí** |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `NOTICES_CRON_SECRET`, `NOTICES_TEST_BUSINESSES` | avisos del fin de la prueba, sección 5b. Vacías: apagados | la llave y el secreto de la tarea, **sí** |
| `WALLET_CRON_SECRET`, `GOOGLE_WALLET_TEST_BUSINESSES` | ver `docs/google-wallet.md` | el secreto, **sí** |
| `APPLE_TEAM_ID`, `APPLE_PASS_TYPE_ID`, `APPLE_PASS_CERT_BASE64`, `APPLE_PASS_KEY_BASE64`, `APPLE_PASS_KEY_PASSPHRASE`, `APPLE_WWDR_CERT_BASE64`, `APPLE_WALLET_TOKEN_SECRET`, `APPLE_WALLET_TEST_BUSINESSES` | ver `docs/apple-wallet.md`. Vacías: apagado. `APPLE_APNS_SIMULATOR_URL` impide arrancar | la llave, su contraseña y el secreto, **sí** |
| `TRUSTED_IP_HEADER` | la cabecera con la IP real que **reescribe** tu hosting (Vercel: `x-vercel-forwarded-for`; Cloudflare: `cf-connecting-ip`). Obligatoria: sin ella, o si la cabecera no llega, el personal no puede pedir códigos (H-19). En Hostinger está **sin verificar**: confírmala con soporte o inspeccionando una petición antes de publicar | no |

No definas `CI` ni `E2E` en el hosting: marcan el servidor como de pruebas y desactivan la exigencia de `TRUSTED_IP_HEADER`. `ENABLE_MULTI_BUSINESS_ENROLLMENT` ya no existe: el alta de clientes de cada negocio la decide `businesses.customer_enrollment_open` en la base (ADR-033).

`PURCHASE_REFERENCE_PEPPER` ya no se usa (ADR-042). Si el hosting la tiene, consérvala hasta descartar la vuelta a la versión anterior de la app y luego bórrala.

## 3. Dominio
1. Primero publica en el dominio temporal de la Node.js Web App y verifica que `/` y `/entrar` cargan. Después, en el dashboard de la aplicación, usa **Connect domain** para `loyalty.iautomexa.com`.
2. Sigue los registros DNS que muestre Hostinger; si `iautomexa.com` usa nameservers externos, actualízalos en el proveedor DNS correspondiente. No copies un destino de otro hosting.
3. Espera a que el certificado HTTPS esté activo antes de probar cámara, registro o redirecciones de Auth. [Conectar dominio en Hostinger](https://www.hostinger.com/support/how-to-connect-a-custom-domain-to-a-node-js-application/).

## 4. Supabase (proyecto en la nube)
- **Authentication → URL Configuration:**
  - Site URL: `https://loyalty.iautomexa.com`.
  - Redirect URLs: agrega `https://loyalty.iautomexa.com/**`.
- **Attack Protection → CAPTCHA:**
  1. Crea un widget Turnstile gratuito en Cloudflare, con el dominio de la demo y `localhost`.
  2. Pon su **Secret Key** en Supabase y activa CAPTCHA.
  3. Define `NEXT_PUBLIC_TURNSTILE_SITE_KEY` con la **Site Key**.
  4. Activa los dos lados juntos: si solo lo activas en Supabase, las altas fallan. Define `REQUIRE_CAPTCHA=true` para que un build sin Site Key no se publique sin CAPTCHA en silencio. El control real es el CAPTCHA de Supabase; el filtro de correos del personal en `/entrar` es solo experiencia de uso.
  5. En **Hostname Management** del widget agrega `loyalty.iautomexa.com` y, mientras desarrollas, `localhost`. Si falta el dominio, el widget muestra "No es posible conectarse al sitio web" (error **110200**). Quita `localhost` antes de producción.
  6. Las direcciones IP (por ejemplo `192.168.100.25`) no se pueden autorizar. Para probar desde el celular en la red local, usa el dominio publicado.
  7. Pruebas automáticas (Playwright): Cloudflare recomienda sus llaves de prueba (`1x00000000000000000000AA` y el secreto `1x0000000000000000000000000000000AA`) en un proyecto de Supabase de pruebas, no en el de producción.
- **Authentication → Multi-Factor:** confirma que TOTP está habilitado. Después, en `/cuenta`, activa tu verificación en dos pasos como propietario.
- **MFA obligatoria (`20261218100000_mfa_obligatoria.sql`, ADR-032):** antes de aplicar esta migración en producción, **cada owner/admin real debe tener su TOTP inscrito** (en `/cuenta` → *Verificación en dos pasos*). Quien no lo tenga no queda bloqueado, pero en su siguiente ingreso será redirigido a `/cuenta/verificacion` para inscribirlo y no podrá usar la consola (ni la barra) hasta terminar. Revisa en Authentication → Users que cada owner/admin tenga un factor verificado. La inscripción en el primer ingreso es el punto débil: si alguien ya tuviera la contraseña de una cuenta sin factor, podría inscribir el suyo. Manager y barista no cambian.
- **Imágenes solo desde el servidor (`20261231100000_storage_solo_servidor.sql`, ADR-037):** aquí el orden es **primero la app y después la migración**. La app nueva sube con `SUPABASE_SECRET_KEY` y funciona con las políticas anteriores; la app anterior sube con la sesión del usuario y dejaría de poder hacerlo.
- **Panel de plataforma (`20261231110000_panel_plataforma.sql`, ADR-038):** si se publica junto con la anterior, usa el mismo orden: app y después ambas migraciones. Sin la migración, el personal entra con normalidad y solo `/plataforma` da error (comprobado en Supabase local). Luego nombra al administrador (`docs/seguridad.md`).
  1. Confirma que `SUPABASE_SECRET_KEY` está definida y publica la app.
  2. Sube un logotipo de prueba. Esto también comprueba que `sharp` funciona en el hosting. Si aparece “El servidor no puede procesar imágenes”, falta su binario: instala con `npm ci` en el propio servidor, sin `--omit=optional`.
  3. Aplica la migración tras un respaldo y repite la prueba. No la dejes pendiente: hasta aplicarla, un owner/admin todavía puede subir directo a Storage.
  4. Para volver a la versión anterior de la app, revierte antes la migración (pasos en su encabezado).
- **Lectura por conjunto (`20270101100000_rls_por_conjunto.sql`, ADR-039):** orden **primero la app y después la migración**.
  1. Publica la app y abre `/c/<slug>`. Funciona sin la migración porque, si `get_public_business` no existe, lee la tabla como antes.
  2. Respalda y aplica la migración en un momento de poco uso: bloquea por un instante las tablas mientras cambia políticas y crea tres índices (0.9 s en local con 100 000 tarjetas).
  3. Abre `/c/<slug>` sin sesión, un enlace que no exista (debe dar 404), `/negocio/clientes` y `/plataforma`. Si la página pública falla justo después de aplicar, recarga el esquema de la API: `notify pgrst, 'reload schema';`.
  4. No la dejes pendiente: hasta aplicarla, la lista de negocios sigue siendo pública. Al revés, con la app anterior y la migración aplicada, las páginas `/c/<slug>` muestran un error.
  5. **Para volver a la versión anterior de la app**, aplica antes una migración nueva con lo siguiente. Reabre la lista pública; los permisos rápidos y los índices pueden quedarse:
     ```sql
     grant select on public.businesses, public.branches to anon;
     create policy businesses_public_read on public.businesses for select to anon, authenticated using (true);
     create policy branches_public_read on public.branches for select to anon, authenticated using (active);
     ```
     Para deshacer también las políticas por conjunto, sigue el encabezado de la migración.
- **Recompensas y sellos visibles (`20270101110000_recompensas_y_sellos_visibles.sql`, ADR-040):** se aplica junto con la anterior, después de publicar la app. Sin ella, la app nueva da sellos y canjes con normalidad, pero no anuncia cantidades ni lista las recompensas ganadas (comprobado en Supabase local).
- **Sello simple (`20270102100000_sello_simple.sql`, ADR-041):** orden **primero la migración y después la app**, al revés que las dos anteriores. Necesita que `20270101110000` ya esté aplicada.
  1. **Publica por separado de la etapa anterior.** Primero la app de ADR-039 y ADR-040 con sus dos migraciones; con eso funcionando, esta migración y luego esta app. Si se publica todo junto hay una interrupción: entre la app y la migración la barra no puede sumar ni la pantalla Programa abrir.
  2. Respalda y aplica la migración con poco uso. Cambia una restricción de `ledger_events`, así que lo recorre completo y lo bloquea mientras tanto. No modifica filas. La app anterior sigue sumando con productos y folio.
  3. Publica la app. Pide al personal recargar la barra: una pestaña abierta con la versión anterior dará error al confirmar.
  4. Da un sello de prueba y completa **Programa** en cada negocio. Sin «Qué compras suman sello» la barra funciona, pero avisa que falta.
  5. **Para volver a la versión anterior de la app** basta publicarla; la migración se queda. Necesita productos activos para sumar, y su pantalla Programa pide elegir un tope en dinero al publicar otra regla. No restaures la restricción anterior: los sellos ya dados sin compra no la cumplen.

  Comprobado en Supabase local con la app anterior compilada: registro, sello con producto y folio, canje, movimientos y cambio de regla sobre la base migrada, también con una regla sin tope y con sellos ya dados por `add_stamp`.
- **Retiro del camino de venta (ADR-042):** dos migraciones con reglas distintas. Orden completo: `20270102100000` → esta app → `20270103100000` → respaldo y autorización → `20270103110000`.
  1. Publica la app. Funciona sin ninguna de las dos migraciones.
  2. **`20270103100000_retira_funciones_de_venta.sql`** no toca filas. Aplícala con la app ya publicada: la anterior seguiría dando sellos y canjes, pero su pantalla Catálogo fallaría. Después comprueba un sello, un canje, un reverso y `/movimientos`.
  3. **`20270103110000_elimina_tablas_de_venta.sql` BORRA DATOS Y NO TIENE REVERSIÓN.** No es urgente: las tablas ya no se leen ni se escriben. Sigue el apartado de abajo.
  4. **Para volver a la versión anterior de la app** después del paso 2 hace falta una migración nueva que vuelva a crear las funciones, los permisos y las políticas desde las migraciones anteriores, y `PURCHASE_REFERENCE_PEPPER`. Después del paso 3 ya no es posible sin restaurar el respaldo.

  **`supabase db push` aplica todas las migraciones pendientes juntas.** Si las tablas tienen filas, la primera queda aplicada y la destructiva se detiene sin cambiar nada; mientras siga pendiente, detendrá también cualquier migración posterior. Si las tablas están **vacías, la destructiva se aplica sin preguntar**. Para hacer solo el paso 2, aplica ese archivo por separado y regístralo con `supabase migration repair --status applied 20270103100000`.

  **Cómo aplicar la destructiva**
  1. Revisa qué se perdería y enséñaselo al dueño. Pide su autorización por escrito:
     ```sql
     select 'products' as tabla, count(*) from public.products
     union all select 'product_categories', count(*) from public.product_categories
     union all select 'product_recipes', count(*) from public.product_recipes
     union all select 'stock_items', count(*) from public.stock_items
     union all select 'stock_balances', count(*) from public.stock_balances
     union all select 'stock_movements', count(*) from public.stock_movements
     union all select 'stock_unit_changes', count(*) from public.stock_unit_changes
     union all select 'pos_sales', count(*) from public.pos_sales
     union all select 'pos_sale_lines', count(*) from public.pos_sale_lines
     union all select 'sales_imports', count(*) from public.sales_imports
     union all select 'sales_lines', count(*) from public.sales_lines
     union all select 'expenses', count(*) from public.expenses
     union all select 'nfc_devices', count(*) from public.nfc_devices;
     ```
  2. Respalda como dice `docs/migrar-supabase.md`, paso 1: el esquema y los datos solos no bastan para restaurar. **Restaura el respaldo en una base aparte y compara los conteos**: un archivo que no se ha restaurado no cuenta como respaldo.
  3. Con poco uso, aplica el archivo en una sola sesión, con la confirmación antes. En el SQL Editor: pega primero esta línea y debajo el archivo completo, y ejecuta todo junto. Con `psql`:
     ```bash
     psql "$URL_DE_LA_BASE" -1 -v ON_ERROR_STOP=1 \
       -c "set loyalty.eliminar_datos_de_venta = 'si, tengo respaldo'" \
       -f supabase/migrations/20270103110000_elimina_tablas_de_venta.sql
     ```
     Si otra sesión usa las tablas, falla a los 5 segundos sin cambiar nada; repítelo.
  4. Regístrala: `supabase migration repair --status applied 20270103110000`.
  5. Comprueba `/movimientos` con una compra antigua (importe visible), un canje de una recompensa con «Valor máximo» y un sello nuevo.

  **Fotos de producto.** Las migraciones no borran archivos. El bucket `product-photos` es público: hasta retirarlo, quien conserve la dirección de una foto puede abrirla. Descarga las que quieras guardar; luego, en Storage → `product-photos`, usa *Empty bucket* y *Delete bucket* (o `emptyBucket` y `deleteBucket` de la API con la llave secreta). No borres filas de `storage.objects` con SQL: los archivos quedarían ocupando espacio sin forma de encontrarlos. No toques `business-logos`.
- **Suscripciones y registro (`20270104100000_suscripciones.sql`, ADR-043):** orden **primero la migración y después la app**. Necesita `20270103100000` aplicada; no necesita `20270103110000`, la que borra las tablas de venta.
  1. Si `20270103110000` sigue pendiente, no uses `supabase db push`: aplicaría también esa. Aplica solo este archivo y regístralo con `supabase migration repair --status applied 20270104100000`.
  2. Respalda y aplícala con poco uso. No cambia filas de negocios, tarjetas ni movimientos: **todos los negocios existentes quedan en cortesía**, sin vencimiento. Si alguna función no tiene la forma esperada, se detiene sin cambiar nada.
  3. Comprueba: `select status, count(*) from private.subscriptions group by 1;` muestra solo `courtesy`, con el total de negocios, y `select signups_open from private.platform_settings;` devuelve `f`.
  4. Publica la app. Con la app anterior solo deja de funcionar `/negocio/nuevo`, que ya no existe en la nueva.
  5. El registro sigue cerrado. Antes de abrirlo en `/plataforma/servicio`: textos legales definitivos en `/terminos` y `/privacidad` (y sus versiones en `src/domain/business/onboarding.ts`), CAPTCHA activo, `TRUSTED_IP_HEADER` y límites de correo suficientes. Las plantillas *Confirm sign up* y *Magic link* de Supabase deben incluir `{{ .Token }}`: la primera llega a quien se registra por primera vez.
  6. **Los negocios que des de alta desde el panel empiezan con 14 días de prueba**, contados desde que los creas. Mientras no haya cobro, da cortesía a los que ya acordaste.

  Se comprobó en Supabase local, con el mismo recorrido de sellos, canje y reverso: la app nueva sin la migración funciona y muestra el registro cerrado, y la app anterior con la migración aplicada también funciona.

  **Para volver atrás:** publica la app anterior; la migración se queda. Si ya hay negocios vencidos o suspendidos, la app anterior no conoce esos rechazos y mostrará un error genérico. Para que nadie quede limitado, en el SQL Editor:

  ```sql
  update private.platform_settings set signups_open = false;
  update private.subscriptions set status = 'courtesy', trial_ends_at = null, suspended_at = null, version = version + 1
  where external_subscription_id is null;
  ```

  Esto quita las fechas de prueba: guarda antes una copia de la tabla. No borres `private.business_signups`: es la constancia de aceptación de los términos.
- **Cobro (`20270105100000_cobro.sql`, ADR-044):** orden **primero la migración y después la app**. Necesita `20270104100000`.
  1. Respalda y aplica solo este archivo, en una transacción; regístralo con `supabase migration repair --status applied 20270105100000`. No cambia el estado de ningún negocio.
  2. Comprueba: `select count(*) from private.billing_accounts;` devuelve 0.
  3. Publica la app **sin** variables de Stripe. `/negocio/suscripcion` dice «Aún no disponible» y `/plataforma/servicio`, «Cobro: sin configurar».
  4. Conecta Stripe según `docs/cobros.md`, primero en un entorno de prueba aparte.
  5. Programa la conciliación (`docs/cobros.md`, sección 4).

  Los términos y el aviso cambiaron de versión: los dueños los aceptan de nuevo antes de pagar, no para usar el servicio.

  Se comprobó en Supabase local. La app anterior con la migración aplicada pasa los recorridos de registro, panel y sellos. La app nueva sin la migración pasa el del panel; en el registro, quien ya usó su prueba ve el formulario y se le rechaza al enviarlo.

  **Para volver atrás:** publica la app anterior; la migración se queda. **Si ya hay suscripciones reales, evítalo:** Stripe seguiría cobrando y la app anterior no recibe avisos ni ofrece el portal. Stripe reintenta los avisos hasta tres días; al volver a la app nueva, la conciliación corrige el resto. Para dejar de vender sin afectar a quien paga, archiva el precio en Stripe. No borres `private.legal_acceptances`.
- **Reparaciones de QA (`20270106100000_reparaciones_qa.sql`, ADR-045):** orden **primero la migración y después la app**. Necesita `20270105100000`. No borra ni cambia datos.
  1. Confirma que `SUPABASE_SECRET_KEY` está definida en la app: sin ella no se puede quitar el segundo paso desde el panel.
  2. Respalda y aplica solo este archivo, en una transacción; regístralo con `supabase migration repair --status applied 20270106100000`. Si una función no tiene la forma esperada, se detiene sin cambiar nada.
  3. Sucursales activas que ya estén repetidas se quedan. Para verlas: `select business_id, private.branch_name_key(name), count(*) from public.branches where active group by 1, 2 having count(*) > 1;`
  4. Publica la app.
  5. En **Authentication → Emails**, activa los avisos de seguridad de segundo paso agregado, segundo paso quitado y contraseña cambiada, con textos en español. Es lo que alerta a un dueño si alguien toca su cuenta. Al recuperar una cuenta también llega el de contraseña.
  6. Entra a `/plataforma/mi-acceso` y registra tu segundo dispositivo.

  La app anterior funciona con la migración aplicada, con dos diferencias: un token cuya sesión ya se cerró deja de administrar de inmediato, y repetir el nombre de una sucursal se rechaza. **La app nueva sin la migración falla** al guardar un cumpleaños, porque la base no conoce el texto nuevo, y no abre los accesos del negocio ni el filtro de cumpleaños.

  El aviso de privacidad cambió de versión. Los cumpleaños ya guardados no se muestran al personal hasta que cada cliente acepte el texto nuevo en su tarjeta.

  **Para volver atrás:** publica la app anterior; la migración se queda. No borres `private.mfa_resets`: es la constancia de cada recuperación. No restaures la versión anterior de `private.mfa_satisfied()`: volvería a aceptar sesiones cerradas.
- **Etapa 4 (ADR-046, 047 y 048):** `20270107100000_diseno_tarjeta.sql`, `20270108100000_panel_saas.sql` y `20270109100000_wallet_negocio.sql`, en ese orden. **Primero las migraciones y después la app**: la app nueva no funciona sin las columnas de diseño.
  1. Necesitan `20270106100000`. No borran nada ni cambian datos. `supabase db push` aplica **todas** las pendientes, incluida la destructiva `20270103110000`: mientras no esté autorizada, aplica cada archivo por separado, en una transacción, y regístralo con `supabase migration repair --status applied <versión>`.
  2. La app anterior sigue funcionando con las tres aplicadas.
  3. Google Wallet no aparece hasta configurarlo (`docs/google-wallet.md`). Si ya usabas `GOOGLE_WALLET_MODE=demo`, anota en `GOOGLE_WALLET_TEST_BUSINESSES` los negocios que lo prueban, o deja de ofrecerse.
  4. El resumen de cobro y el interruptor de registro ahora están en `/plataforma/servicio`.
  - **Para volver atrás:** publica la app anterior; las migraciones se quedan.
- **Avisos del fin de la prueba (`20270110100000_avisos_prueba.sql`, ADR-050):** primero la migración y después la app. Los pasos para encenderlos están en la sección 5b.
- **Apple Wallet (`20270111100000_apple_wallet.sql`, ADR-053):** primero la migración y después la app. Necesita `20270109100000`. Solo agrega columnas, dos tablas y funciones; la app anterior sigue funcionando. Aplica solo este archivo, en una transacción, y regístralo con `supabase migration repair --status applied 20270111100000`. Sin variables, queda apagado. **Para volver atrás:** vacía las variables `APPLE_*` o publica la app anterior; la migración se queda.
- **Authentication → Rate Limits:** con SMTP propio, sube "emails per hour" según tu plan de Resend. Mantén los demás límites.
- **Integrations → Cron:** confirma que existe el trabajo `fidelidad-limpieza-temporal`. `supabase/verificacion/despues-de-migrar.sql` lo revisa. Si falta: `select cron.schedule('fidelidad-limpieza-temporal', '17 * * * *', 'select private.cleanup_ephemeral()');`
- **Datos de ejemplo:** `supabase/seed.sql` prepara un proyecto nuevo con un negocio neutro y su programa; `db push` no ejecuta el seed. No uses `db reset` remoto ni sustituyas datos existentes.

## 5. Google Wallet
Los pasos completos están en `docs/google-wallet.md`: cuenta de emisor, llave, cuentas de prueba, publicación y la tarea programada que llama a `/api/wallet/sincronizar` cada 10 minutos.

**Apple Wallet** tiene su guía en `docs/apple-wallet.md`: licencia, certificados, variables, prueba en iPhone y renovación. Usa la misma tarea programada. Su certificado vence: `/plataforma/servicio` avisa 45 días antes. El proxy del hosting debe dejar pasar `GET`, `POST` y `DELETE` en `/api/wallet/apple/v1/` con su cabecera `Authorization`, y el servidor debe poder salir por HTTP/2 a `api.push.apple.com:443`; en Hostinger está **sin verificar**.

## 5b. Avisos del fin de la prueba (`20270110100000_avisos_prueba.sql`, ADR-050)
Orden: **primero la migración y después la app**. Necesita `20270109100000`. Solo agrega una tabla y funciones; la app anterior sigue funcionando. Aplica solo este archivo, en una transacción, y regístralo con `supabase migration repair --status applied 20270110100000`. Sin variables, los avisos quedan apagados.

**Salen solo con el cobro encendido.** Mientras `/negocio/suscripcion` diga «Aún no disponible» no se manda ninguno, aunque estén configurados: la tarea responde 503 y el panel dice «Esperando al cobro». Con Stripe en modo de prueba solo los reciben los negocios de `STRIPE_TEST_BUSINESSES`.

1. **Dominio.** Usa en Resend un subdominio verificado (SPF y DKIM; conviene DMARC). Puede ser el de los códigos de acceso. Uno aparte, por ejemplo `avisos.tu-dominio.com`, evita que una queja sobre los avisos afecte la llegada de los códigos. Deja **apagados** *open tracking* y *click tracking*: así vienen de fábrica y se configuran por dominio.
2. **Llave.** Crea una con permiso **Sending access** limitada a ese dominio, distinta de la que usa Supabase, para poder retirarla sin dejar a nadie sin códigos.
3. **Cuota.** La capa gratuita permite [100 correos al día y 3,000 al mes](https://resend.com/docs/knowledge-base/account-quotas-and-limits). Resend no aclara si SMTP y API comparten cuota; **suponlo así**: demasiados avisos podrían dejar sin códigos de acceso a los clientes. Antes de tener muchas pruebas a la vez, contrata un plan o usa otra cuenta.
4. **Variables** en el hosting:

| Variable | Valor |
|---|---|
| `RESEND_API_KEY` | la llave del paso 2 |
| `EMAIL_FROM` | `Loyalty <avisos@tu-subdominio>` |
| `EMAIL_REPLY_TO` | opcional: un correo que sí lees |
| `NOTICES_CRON_SECRET` | 32 caracteres o más, en hexadecimal (`openssl rand -hex 24`), distinto de los otros dos |
| `NOTICES_TEST_BUSINESSES` | al principio, el enlace de un negocio tuyo; vacía para todos |

   `NEXT_PUBLIC_APP_URL` debe ser la dirección pública con https. No definas `EMAIL_SIMULATOR_URL`.
5. **Tarea.** Cada hora, `0 15-23,0-1 * * *`. Hostinger usa hora UTC: equivale a cada hora entre las 9 a. m. y las 7 p. m. del centro de México. Usa el mismo comando de la conciliación (`docs/cobros.md`, sección 4), con este secreto y la dirección `/api/avisos/enviar`.
   - **Por qué cada hora y no una vez al día:** cada aviso vale entre 1 y 5 días, así que una vez al día casi siempre bastaría, pero una ejecución perdida dejaría a alguien sin su aviso y no habría reintentos el mismo día. De noche no se escribe a nadie.
   - Cada llamada manda hasta 50 correos en un minuto como máximo; `remaining` dice cuántos faltan.
   - Respuestas: 200 correcto; 401 secreto equivocado; 503 sin configurar; 500 algo falló y se reintenta. Solo lleva conteos.
6. **Prueba.** Con `NOTICES_TEST_BUSINESSES` puesto y un negocio tuyo al que le falten menos de 3 días, ejecuta la tarea. Revisa que llegue a la bandeja principal en Gmail y Outlook, y que `/plataforma/servicio` lo muestre. Después vacía la variable.

**Para apagarlos:** quita `RESEND_API_KEY` y `EMAIL_FROM`, o detén la tarea. **Para volver atrás:** publica la app anterior; la migración se queda. No borres `private.trial_notices`: se volverían a mandar los avisos vigentes.

## 6. Verificación después de publicar
- [ ] `supabase/verificacion/despues-de-migrar.sql` sin ningún **MAL**.
- [ ] Solo hay acceso por invitación a la consola; ninguna contraseña de owner/admin se comparte con prospectos. La portada pública deja claro qué funciones aún no están integradas.
- [ ] Datos personales de pruebas revisados antes de dar acceso a cualquier tercero; si el entorno contiene datos no ficticios, no dar acceso a la consola hasta separarlos.
- [ ] Un negocio marcado `is_demo` muestra el aviso de demostración en su consola.
- [ ] `https://loyalty.iautomexa.com` carga la portada sin errores de CSP en la consola del navegador.
- [ ] `/` y `/en` tienen canonical al dominio final, `robots` permite indexarlas y `/sitemap.xml` solo enumera esas dos rutas. El panel, cuenta y tarjeta siguen `noindex`.
- [ ] Registro de cliente con código por correo; el QR aparece en `/c/<slug>/tarjeta`.
- [ ] Migración `20261218110000_alta_clientes_por_negocio.sql` aplicada tras un respaldo. No abre ningún negocio: ábrelo a mano cuando su aviso de privacidad esté aprobado ([personalizar un negocio](personalizar-negocio.md)).
- [ ] Migración `20261222110000_marca_por_negocio.sql` aplicada **antes** de publicar esta versión de la app: las páginas `/c/<slug>` leen sus columnas y sin ellas muestran un error.
- [ ] Migración `20261231100000_storage_solo_servidor.sql` aplicada **después** de publicar esta versión de la app, con un logotipo subido antes y después.
- [ ] Migración `20270101100000_rls_por_conjunto.sql` aplicada **después** de publicar esta versión de la app. Sin sesión, `GET /rest/v1/businesses` con la llave publicable responde `permission denied`.
- [ ] Migración `20270102100000_sello_simple.sql` aplicada **antes** de publicar esta versión de la app, y un sello dado sin producto ni folio.
- [ ] Migración `20270103100000_retira_funciones_de_venta.sql` aplicada **después** de publicar esta versión de la app. Sellos, canjes, reversos y movimientos anteriores funcionan.
- [ ] Migración `20270103110000_elimina_tablas_de_venta.sql`: **solo** con autorización del dueño y un respaldo ya restaurado aparte. Puede quedar pendiente.
- [ ] Migración `20270104100000_suscripciones.sql` aplicada **antes** de publicar esta versión de la app: todos los negocios en cortesía y `/registro` responde que todavía no está abierto.
- [ ] Migración `20270105100000_cobro.sql` aplicada **antes** de publicar esta versión de la app; sin variables de Stripe, Suscripción dice «Aún no disponible».
- [ ] Migración `20270106100000_reparaciones_qa.sql` aplicada **antes** de publicar esta versión de la app; dos dispositivos registrados para el administrador de plataforma y avisos de seguridad por correo activos.
- [ ] `curl -s -o /dev/null -w "%{http_code}" -X POST https://loyalty.iautomexa.com/api/stripe/webhook` responde 503 sin configurar o 400 configurado, nunca una redirección.
- [ ] Con `TRUSTED_IP_HEADER` definida, pedir un código del personal en `/entrar` funciona (si responde “No pudimos procesar la solicitud”, la cabecera no llega).
- [ ] Login del personal en `/entrar`, barra con cámara (HTTPS permite usar la cámara del celular) y un sello registrado.
- [ ] El cliente ve "¡Sello registrado!" sin recargar.
- [ ] "Agregar a Google Wallet" con una cuenta de prueba y el pase actualizado después de otro sello.
- [ ] Apple Wallet, si se configuró: la prueba en iPhone de `docs/apple-wallet.md`, sección 6.
- [ ] `/negocio` solo es accesible para owner/admin; con MFA activada pide el código.
- [ ] Cabeceras: `curl -I https://loyalty.iautomexa.com` muestra `content-security-policy` con `nonce-` y `strict-transport-security`.

Despliega solo commits de `main` con la CI en verde. Antes de aplicar migraciones en producción, el check `Recorridos con Supabase local` del commit debe estar en verde: prueba que todas aplican desde cero. No prueba que apliquen sobre los datos que ya existen en producción. La protección de rama se describe en `docs/ci.md`.

## 7. Qué no está listo para producción
Revisa `docs/seguridad.md` → *Pendientes antes de producción* y `docs/hoja-de-ruta.md`. En resumen:
- Cuenta de Stripe, precio y textos legales definitivos (`docs/cobros.md`); el registro de negocios sigue cerrado hasta tenerlos.
- Pruebas de concurrencia en el proyecto de la nube: las de sellos y canjes solo se hicieron en Supabase local.
- Alertas de fraude interno.
- Aviso de privacidad revisado legalmente.
- Logotipo y programa reales de cada negocio.
- Apple Wallet: falta la licencia, los certificados, la insignia oficial y la prueba en un iPhone (`docs/apple-wallet.md`).
