# Despliegue en `loyalty.iautomexa.com`

Guía para publicar la demo en **Hostinger** con Next.js como servidor Node 22+. No basta un hosting de archivos estáticos porque la app tiene rutas y acciones de servidor. Esta fase es una **demo guiada con acceso por invitación**, no un SaaS de autoservicio. El Supabase de pruebas actual puede contener cuentas reales de prueba: no compartas credenciales de propietario ni abras la consola a visitantes anónimos.

## 1. Proyecto en el hosting
1. Confirma el plan: [Hostinger ofrece Node.js Web Apps en Business Web Hosting y Cloud](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/). En VPS el despliegue es manual. Si el plan no muestra **Web App**, no publiques esta aplicación como sitio estático.
2. En hPanel: **Websites → Create Website → Web App → Import Git Repository**. Usa este flujo de Node.js, no el menú Git para sitios PHP/HTML. Conecta `IsraelGr99-99/tajetas-fidelidad` y selecciona la rama validada de la demo (actualmente `feat/ui-landing`; `main` solo tras integrarla). [Guía oficial de Hostinger](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/).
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
| `SUPABASE_SECRET_KEY` | `sb_secret_…`. Sin ella no se pueden subir ni quitar logotipos y fotos (ADR-037) | **sí** |
| `PURCHASE_REFERENCE_PEPPER` | genera uno **nuevo** y no lo cambies después. Ya no se usa para sumar sellos (ADR-041), pero hace falta si vuelves a la versión anterior | **sí** |
| `GOOGLE_WALLET_ISSUER_ID` | el de tu emisor | no |
| `GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64` | solo si ya tienes una cuenta de servicio configurada; de lo contrario, deja Wallet como no configurado | **sí** |
| `GOOGLE_WALLET_MODE` | `demo` (hasta que Google apruebe la emisión pública) | no |
| `GOOGLE_WALLET_LOGO_URL` | logotipo de la plataforma, para negocios sin logotipo propio | no |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | ver paso 4 | no |
| `REQUIRE_CAPTCHA` | `true`. Con ella, el build y el arranque fallan si falta la Site Key de Turnstile (H-20). Debe estar definida **también al compilar** para que el error aparezca en el log del build. `next start` también lee `next.config.mjs`: deja `NEXT_PUBLIC_TURNSTILE_SITE_KEY` definida en el entorno de ejecución, no solo en el build | no |
| `TRUSTED_IP_HEADER` | la cabecera con la IP real que **reescribe** tu hosting (Vercel: `x-vercel-forwarded-for`; Cloudflare: `cf-connecting-ip`). Obligatoria: sin ella, o si la cabecera no llega, el personal no puede pedir códigos (H-19). En Hostinger está **sin verificar**: confírmala con soporte o inspeccionando una petición antes de publicar | no |

No definas `CI` ni `E2E` en el hosting: marcan el servidor como de pruebas y desactivan la exigencia de `TRUSTED_IP_HEADER`. `ENABLE_MULTI_BUSINESS_ENROLLMENT` ya no existe: el alta de clientes de cada negocio la decide `businesses.customer_enrollment_open` en la base (ADR-033).

Generar el pepper:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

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
- **MFA obligatoria (`20261218100000_mfa_obligatoria.sql`, ADR-032):** antes de aplicar esta migración en producción, **cada owner/admin real debe tener su TOTP inscrito** (en `/cuenta` → *Verificación en dos pasos*). Quien no lo tenga no queda bloqueado, pero en su siguiente ingreso será redirigido a `/cuenta/verificacion` para inscribirlo y no podrá usar la consola (ni barra ni caja) hasta terminar. Revisa en Authentication → Users que cada owner/admin tenga un factor verificado. La inscripción en el primer ingreso es el punto débil: si alguien ya tuviera la contraseña de una cuenta sin factor, podría inscribir el suyo. Manager y barista no cambian.
- **Imágenes solo desde el servidor (`20261231100000_storage_solo_servidor.sql`, ADR-037):** aquí el orden es **primero la app y después la migración**. La app nueva sube con `SUPABASE_SECRET_KEY` y funciona con las políticas anteriores; la app anterior sube con la sesión del usuario y dejaría de poder hacerlo.
- **Panel de plataforma (`20261231110000_panel_plataforma.sql`, ADR-038):** si se publica junto con la anterior, usa el mismo orden: app y después ambas migraciones. Sin la migración, el personal entra con normalidad y solo `/plataforma` da error (comprobado en Supabase local). Luego nombra al administrador (`docs/seguridad.md`).
  1. Confirma que `SUPABASE_SECRET_KEY` está definida y publica la app.
  2. Sube un logotipo y una foto de prueba. Esto también comprueba que `sharp` funciona en el hosting. Si aparece “El servidor no puede procesar imágenes”, falta su binario: instala con `npm ci` en el propio servidor, sin `--omit=optional`.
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
- **Authentication → Rate Limits:** con SMTP propio, sube "emails per hour" según tu plan de Resend. Mantén los demás límites.
- **Integrations → Cron:** confirma que existe el trabajo `fidelidad-limpieza-temporal`. Si no aparece, créalo con `select private.cleanup_ephemeral()` cada hora.
- **Datos de ejemplo:** `supabase/seed.sql` prepara un proyecto nuevo; `db push` no ejecuta el seed. Para el proyecto de pruebas actual, aplica `20261030120000_demo_catalog.sql` solo tras un respaldo nuevo de esquema y datos y la revisión del `dry-run` como indica [demo pública](demo-publica.md). No uses `db reset` remoto ni sustituyas datos existentes. El negocio debe seguir marcado `is_demo = true` mientras se muestren estos datos.
- **Reportes ficticios:** desde `/inicio`, el propietario puede generar 60 días de ventas importadas y gastos marcados DEMO. Se pueden borrar desde la misma sección. No se crean clientes, sellos ni ventas reales de caja.

## 5. Google Wallet para tus amigos
- En modo `demo`, agrega cada cuenta de Google que vaya a probar en **Google Pay & Wallet Console → Google Wallet API → Test accounts**.
- El enlace del pase abrirá `https://loyalty.iautomexa.com/c/<slug>/tarjeta`.
- Para que cualquiera pueda guardarlo: *Request publishing access* y luego `GOOGLE_WALLET_MODE=public`.

## 6. Verificación después de publicar
- [ ] Solo hay acceso por invitación a la consola; ninguna contraseña de owner/admin se comparte con prospectos. La portada pública deja claro qué funciones aún no están integradas.
- [ ] Datos personales de pruebas revisados antes de dar acceso a cualquier tercero; si el entorno contiene datos no ficticios, no dar acceso a la consola hasta separarlos.
- [ ] `/inicio` muestra el recorrido y distingue los reportes DEMO; caja no presenta una venta de ejemplo como cobro real.
- [ ] `https://loyalty.iautomexa.com` carga la portada sin errores de CSP en la consola del navegador.
- [ ] `/` y `/en` tienen canonical al dominio final, `robots` permite indexarlas y `/sitemap.xml` solo enumera esas dos rutas. El panel, cuenta y tarjeta siguen `noindex`.
- [ ] Registro de cliente con código por correo; el QR aparece en `/c/<slug>/tarjeta`.
- [ ] Migración `20261218110000_alta_clientes_por_negocio.sql` aplicada tras un respaldo. No abre ningún negocio: ábrelo a mano cuando su aviso de privacidad esté aprobado ([personalizar un negocio](personalizar-negocio.md)).
- [ ] Migración `20261222110000_marca_por_negocio.sql` aplicada **antes** de publicar esta versión de la app: las páginas `/c/<slug>` leen sus columnas y sin ellas muestran un error.
- [ ] Migración `20261231100000_storage_solo_servidor.sql` aplicada **después** de publicar esta versión de la app, con un logotipo y una foto subidos antes y después.
- [ ] Migración `20270101100000_rls_por_conjunto.sql` aplicada **después** de publicar esta versión de la app. Sin sesión, `GET /rest/v1/businesses` con la llave publicable responde `permission denied`.
- [ ] Migración `20270102100000_sello_simple.sql` aplicada **antes** de publicar esta versión de la app, y un sello dado sin producto ni folio.
- [ ] Con `TRUSTED_IP_HEADER` definida, pedir un código del personal en `/entrar` funciona (si responde “No pudimos procesar la solicitud”, la cabecera no llega).
- [ ] Login del personal en `/entrar`, barra con cámara (HTTPS permite usar la cámara del celular) y un sello registrado.
- [ ] El cliente ve "¡Sello registrado!" sin recargar.
- [ ] "Agregar a Google Wallet" con una cuenta de prueba y el pase actualizado después de otro sello.
- [ ] `/negocio` solo es accesible para owner/admin; con MFA activada pide el código.
- [ ] Cabeceras: `curl -I https://loyalty.iautomexa.com` muestra `content-security-policy` con `nonce-` y `strict-transport-security`.

Despliega solo commits de `main` con la CI en verde. La protección de rama se describe en `docs/ci.md`.

## 7. Qué no está listo para producción
Revisa `docs/seguridad.md` → *Pendientes antes de producción* y `docs/hoja-de-ruta.md`. En resumen:
- Pruebas de concurrencia en el proyecto de la nube: las de sellos y canjes solo se hicieron en Supabase local.
- Alertas de fraude interno.
- Aviso de privacidad revisado legalmente.
- Catálogo y logotipo reales.
- Apple Wallet.
- Cobro integrado con tarjeta e impresión física: siguen **no configurados**; no afirmar que funcionan en una promoción.
