# Seguridad: modelo de amenazas, controles y auditoría

## Auditoría independiente (2026-10-28)

Un agente auditor revisó en modo de solo lectura las migraciones, el proxy, las Server Actions, la integración con Wallet y las cabeceras. También ejecutó pruebas propias contra PGlite. **No encontró hallazgos críticos ni altos.** Estos fueron los hallazgos y su estado:

| Id | Severidad | Hallazgo | Estado |
|---|---|---|---|
| M1 | Media | El personal podía acreditarse sellos en su propia tarjeta de cliente | ✅ `self_service_forbidden` al apartar, acreditar y canjear |
| M2 | Media | Tras eliminar la cuenta, el pase de Google Wallet seguía activo y con el nombre | ✅ La versión de la tarjeta se incrementa y el pase se sincroniza (inactivo, sin nombre) |
| M3 | Media | Abuso del envío de códigos (agotar el cupo de correos o SMS) | 🟡 CAPTCHA Turnstile listo en la app. **Falta activarlo en Supabase** (ver despliegue) |
| M4 | Media | Owner/admin solo con contraseña | ✅ MFA TOTP **obligatoria** (H-02, ADR-032, `20261218100000_mfa_obligatoria.sql`): owner/admin necesitan siempre sesión `aal2` con factor verificado para administrar, barra y caja. La app los lleva a inscribir o confirmar el código en `/cuenta/verificacion` |
| B1 | Baja | Usuarios ajenos llenaban la bitácora de la empresa | ✅ Rechazos ajenos se guardan sin empresa, con límite por usuario; IP tomada de la cabecera del proveedor |
| B2 | Baja | Carrera en "último owner" y "última sucursal activa" | ✅ Bloqueo de filas antes de contar |
| B3 | Baja | El tiempo de respuesta revelaba qué correos son del personal | ⚠️ Riesgo aceptado: con CAPTCHA activo, el código lo debe pedir el navegador (Supabase valida el token del visitante; reenviarlo desde el servidor daba `captcha_failed`). Quien inspeccione la red puede deducir si un correo es del personal; queda limitado a 5 consultas por correo y 20 por dispositivo por hora |
| B4 | Baja | Cambiar la regla emitía recompensas en masa | ✅ Como máximo una recompensa por evento |
| B5 | Baja | Datos demo mezclados, sucursal demo reactivable, `setseed` | ✅ Sucursal demo bloqueada y sin `setseed`. ℹ️ El panel incluye DEMO por defecto, con aviso y botón para ocultarlo (decisión para presentar) |
| B6 | Baja | Folio único por empresa y no por sucursal | ✅ El HMAC incluye la sucursal |
| B7 | Baja | CSP sin `script-src` | ✅ CSP con nonce por petición en `proxy.ts` (`strict-dynamic`). ℹ️ Las cookies de sesión de `@supabase/ssr` no son httpOnly por diseño de la librería |
| B8 | Baja | Revertir un descuento manual no emitía la recompensa | ✅ Se llama a `issue_rewards` |
| I1 | Info | Owner/admin pueden leer contacto completo por PostgREST | ℹ️ Por diseño: administración puede ver datos de clientes; la UI los muestra enmascarados |
| I2 | Info | Campañas legibles entre empresas | ✅ Solo personal o clientes de esa empresa |
| I3 | Info | Un gerente leía todas las tarjetas | ✅ Solo dueño de la tarjeta y administración |
| I4 | Info | `staff_lookup_card` obsoleta y sin validar apartados | ✅ Revocada y, desde ADR-042, eliminada |
| I5 | Info | Riesgo de funciones ejecutables por accidente | ✅ Prueba de inventario: `anon` no ejecuta nada y `authenticated` solo una lista permitida |
| I6 | Info | "Append-only incluido superusuario" exagerado | ✅ Corregido: un superusuario puede desactivar triggers; la protección es contra roles de la app |
| I7–I9 | Info | Reverso en cascada (FIFO), límites internos de admin, abuso de ajustes | ℹ️ Aceptados y auditados; pendiente agregar alertas en el panel |

Pruebas de regresión: `tests/db/audit-fixes.test.ts`.

### Segunda revisión de los parches

El auditor volvió a revisar los commits de corrección:

- **Cerrados:** M2, B1, B2, B3, B4, B6, B7, B8, I3 e I4.
- **Parciales:**
  - **M1:** un barista todavía podría sumarse sellos con una segunda cuenta de cliente. Mitigación pendiente: cruzar con el POS y alertar por barista.
  - **M3:** el CAPTCHA falta activarlo en Supabase.
  - **M4:** la MFA era opcional. Cerrado en ADR-032: ahora es obligatoria para owner/admin. Riesgo residual: quien robe la contraseña o el correo de un owner/admin que **todavía no** inscribió su factor puede inscribir el suyo en el primer ingreso. Por eso, antes de aplicar la migración en producción cada owner/admin real debe inscribir su TOTP (ver `docs/despliegue.md`).
  - **B5:** el panel incluye DEMO por defecto.
  - **I2:** los clientes ven `change_reason` de la campaña.
- **Nuevos hallazgos, corregidos:**
  - **N1 (media):** el proxy no reenviaba a la página las cookies de sesión renovadas. Ahora se copian a los encabezados de la petición.
  - **N2:** owner/admin con MFA y sesión aal1 no podían operar la barra. Ahora la barra no exige aal2 y la administración sí. *Revisado en ADR-032:* se mantiene para manager y barista; owner/admin vuelven a necesitar `aal2` también en barra y caja.
  - **N3:** los fallos de envío del código al personal se registran en la auditoría, sin el correo.
  - **N4:** el límite por dispositivo usa solo la cabecera de confianza del hosting (`TRUSTED_IP_HEADER`).
  - **B2:** los bloqueos se toman en orden de `id` para evitar interbloqueos.

## Endurecimiento de acceso (2026-12-18, ADR-033)

Hallazgos H-07 (parte técnica), H-19 y H-20 de la auditoría del 18/12/2026:

- **H-07 · Alta de clientes por negocio.** La decide `businesses.customer_enrollment_open` (falso por defecto) dentro de las RPC `enroll_customer`, `enroll_customer_with_birthday` y `reactivate_my_customer_account`, que responden `enrollment_closed` si está cerrada. Llamarlas directo con la llave publicable ya no salta el cierre. Solo `service_role`, una migración o, desde ADR-038, el administrador de la plataforma pueden abrirla. La UI lo traduce como “Este negocio todavía no acepta registros de clientes”. Pendiente: aviso de privacidad versionado por negocio.
- **H-19 · IP de confianza.** En producción estricta (`NODE_ENV=production` sin `CI` ni `E2E`), si `TRUSTED_IP_HEADER` falta o la cabecera no llega, `checkStaffCodeAction` rechaza la solicitud con un mensaje genérico. Ya no agrupa a todos en el cubo `desconocido`. El nombre de la cabecera se valida con zod en `src/lib/env.ts`. **Nunca** definas `CI` ni `E2E` en el hosting: desactivan esta regla. Elige una cabecera que el proxy del hosting **reescriba** siempre; una que el navegador pueda enviar (`x-forwarded-for` sin proxy que la limpie) es falsificable.
- **H-20 · CAPTCHA obligatorio.** Con `REQUIRE_CAPTCHA=true`, `next build` y el arranque del servidor fallan si falta `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. El control real es el CAPTCHA activado en **Supabase Auth** (Attack Protection), que valida el token en cada petición de Auth. El filtro `checkStaffCodeAction` es **experiencia de uso, no una barrera**: con la llave publicable cualquiera puede llamar `signInWithOtp({shouldCreateUser:true})` directo, y solo el CAPTCHA de Supabase y sus límites lo frenan.

Pruebas: `tests/db/enrollment-closed.test.ts`, `src/lib/security/deployment.test.ts`, `src/actions/staff-login.test.ts`, `tests/deploy-config.test.ts`.

## Imágenes y Storage (2026-12-30, ADR-037)

**H-14 · Subida directa a Storage.** Owner/admin podía subir a `business-logos` y `product-photos` con su sesión, sin pasar por la validación de la app, y se guardaba el archivo original con sus metadatos. Ahora:

- La app rehace cada imagen con `sharp`: sale un PNG (logotipo) o WebP (foto) nuevo, sin EXIF, GPS ni datos añadidos. Rechaza SVG, animadas, archivos dañados, más de 2 MB y más de 25 megapíxeles.
- Solo `service_role` escribe en esos buckets, tras verificar rol, `aal2` y pertenencia con la sesión del usuario. Políticas restrictivas niegan la escritura a `anon` y `authenticated` aunque se agregue otra política permisiva.
- **El hueco se cierra al aplicar `20261231100000_storage_solo_servidor.sql`**, no solo con publicar la app.
- Las imágenes subidas antes conservan sus metadatos hasta que se vuelvan a subir.
- `sharp` es código nativo que procesa archivos no confiables: actualízalo cuando publique un aviso de seguridad.

Pruebas: `src/lib/images/sanitize.test.ts`, `src/actions/image-upload.test.ts`, `tests/db/storage.test.ts`.

- **Diseño de la tarjeta (ADR-046).** Logotipo ancho y portada siguen las mismas reglas: los rehace `sharp`, salen en PNG y los sube el servidor. La base solo acepta rutas `<negocio>/<UUID v4>.png` del propio negocio. El archivo sustituido se borra después de guardar; si la base no respondió no se borra nada: puede quedar un archivo suelto, nunca una tarjeta sin imagen. La bitácora anota qué campos cambiaron, no sus valores.

## Administrador de la plataforma (2026-12-31, ADR-038)

Quien opera Loyalty (iautomexa) da de alta negocios en `/plataforma`. No es el rol `admin` de un negocio ni pertenece a ninguno.

**Nombrar al primero.** La persona debe tener ya su cuenta en Supabase (Authentication → Users) con el correo confirmado. En el SQL Editor:

```sql
insert into private.platform_admins (user_id)
select id from auth.users
where lower(email) = lower('<correo>') and email_confirmed_at is not null
on conflict (user_id) do update set active = true
returning user_id;
```

Debe devolver **exactamente una fila**; si no devuelve ninguna, la cuenta no existe o no confirmó su correo. Después entra a `/plataforma`, que le pedirá activar la verificación en dos pasos: hazlo de inmediato, porque hasta entonces quien tenga acceso a ese correo podría inscribir su propio teléfono.

Para retirarlo (surte efecto en la siguiente petición):

```sql
update private.platform_admins set active = false where user_id = '<uuid>';
```

- La tabla vive en `private`, sin permisos para `anon`, `authenticated` ni `service_role`. El permiso no sale del correo ni de `user_metadata`. Altas, bajas y cambios quedan en `audit_log` (`platform.admin_change`).
- Cada RPC exige estar en la tabla, activo, con sesión `aal2` y factor verificado, y tiene límite de uso. La app lo comprueba otra vez en cada página y acción; `proxy.ts` solo redirige a quien no tiene sesión. Los demás reciben 404.
- **No ve datos de clientes.** Las RPC devuelven conteos y la configuración del negocio. Sí ve el correo de la invitación que él mismo creó y los datos de privacidad, que son públicos. Por RLS no lee clientes, tarjetas, movimientos ni personal.
- No puede invitarse a sí mismo como dueño (`owner_is_platform_admin`). Usa para esto una cuenta distinta de la de cualquier negocio.
- Este límite es de la app: quien además tenga acceso al SQL Editor de Supabase puede leer todo.
- Con el registro de clientes abierto no se pueden vaciar los datos de privacidad (`privacy_incomplete`, desde ADR-043).

**Consultas (ADR-047).** Inicio, lista, bitácora y servicio dejan una constancia cada 10 minutos por persona y tipo de consulta; abrir el detalle de un negocio, cada vez. El panel solo recibe conteos: nunca datos de los clientes de un negocio.

Pruebas: `tests/db/plataforma.test.ts`, `tests/db/panel-saas.test.ts`, `src/lib/platform/session.test.ts`, `tests/e2e/staff-auth.spec.ts`.

## Controles vigentes

| Amenaza | Control | Verificación |
|---|---|---|
| Acceso anónimo | `anon` no lee ninguna tabla y solo ejecuta `get_public_business`, un negocio por enlace exacto sin poder listar (ADR-039), y `get_signup_status`, que solo dice si el registro está abierto | `security.test.ts`, `audit-fixes.test.ts` (inventario), `rls-por-conjunto.test.ts` |
| Lectura entre negocios | Políticas RLS por conjunto en todas las tablas legibles; matriz de 19 tipos de persona y dos negocios | `rls-por-conjunto.test.ts` |
| IDOR/BOLA | Cada RPC deriva la empresa del objeto y valida rol y sucursal; lo ajeno responde `not_found` | `security.test.ts`, `admin.test.ts` |
| Repetición de QR | Token de 256 bits, solo hash en BD, TTL ≤ 5 min, un uso; el apartado queda ligado a barista y sucursal | `loyalty.test.ts`, `bar-flow.test.ts` |
| Funciones sin uso con permisos amplios | Las 29 RPC de catálogo, compra con folio, caja, inventario, gastos y NFC se eliminaron, y sus tablas no se leen por la API (ADR-042) | `retiro-ventas.test.ts`, `audit-fixes.test.ts` (inventario exacto) |
| Doble acreditación o canje | Idempotencia, apartado de un solo uso, espera mínima, máximo diario, `FOR UPDATE`, CHECK ≥ 0. Desde ADR-041 no se detecta un mismo ticket usado en dos tarjetas: riesgo aceptado por el dueño | `add-stamp.test.ts`, `loyalty.test.ts` |
| Fraude interno | Sin auto-acreditación; nadie da un sello sin escanear el QR del cliente; reversos y ajustes con motivo y actor | `audit-fixes.test.ts` |
| Robo de credenciales de administración | MFA TOTP obligatoria: owner/admin sin `aal2` + factor verificado no tienen rol en la base (RPC, RLS, Storage y barra) | `mfa.test.ts`, `audit-fixes.test.ts` |
| Abuso de envíos | Límites en la BD + Supabase; CAPTCHA Turnstile en Supabase Auth (activar), exigido en el build con `REQUIRE_CAPTCHA=true`; límite por dispositivo que falla cerrado sin IP de confianza | `staff-login.test.ts`, `src/actions/staff-login.test.ts`, `tests/deploy-config.test.ts` |
| Alta de clientes en negocios sin aviso propio | `customer_enrollment_open` verificada en las RPC de alta y reactivación; columna modificable solo por `service_role`, `platform_set_enrollment` o, por el owner con `aal2`, `set_customer_enrollment`; las dos últimas exigen datos de privacidad y confirmación legal auditada | `enrollment-closed.test.ts`, `plataforma.test.ts`, `registro.test.ts` |
| Usar el servicio sin suscripción | Cada RPC de escritura consulta el acceso en la base; la app solo lo muestra. `private.subscriptions` no se expone por la API y solo la cambian el administrador o `service_role` | `suscripciones.test.ts` |
| Abuso del registro de negocios | Interruptor cerrado por defecto; `aal2`, una prueba por persona y por correo, enlaces reservados y límites (sección siguiente) | `registro.test.ts`, `signup.spec.ts` |
| Abuso del panel de plataforma | Tabla privada, `aal2` + factor, 404 para los demás, solo conteos, límites y auditoría de cada cambio | `plataforma.test.ts`, `session.test.ts` |
| XSS | CSP con nonce y `strict-dynamic`; sin HTML de usuarios; el QR es SVG generado en el servidor | `landing.spec.ts` (sin violaciones de CSP) |
| Archivos maliciosos o con datos personales en imágenes | Imagen rehecha en el servidor; escritura en Storage solo con `service_role`; tipos permitidos por bucket | `sanitize.test.ts`, `image-upload.test.ts`, `storage.test.ts` |
| Clickjacking y sniffing | `frame-ancestors 'none'`, `nosniff`, HSTS | `landing.spec.ts` |
| Alteración del historial | Triggers append-only (ledger, auditoría, versiones de campaña) para los roles de la app | `security.test.ts` |
| Fuga de PII | El barista ve contacto enmascarado; la auditoría no guarda tokens ni búsquedas; Google no recibe contacto | `security.test.ts`, `wallet.test.ts` |
| Lectura entre negocios y abuso de rol, de punta a punta | Además de las pruebas de base, la CI inicia sesiones reales contra un Supabase local y comprueba que un dueño y el personal no ven ni cambian lo que no les toca | `tests/e2e/recorridos.spec.ts` |
| Datos temporales | `private.cleanup_ephemeral()` cada hora con pg_cron | `audit-fixes.test.ts` |

## Teléfono perdido (2026-12-31, ADR-045)

Quien administra puede registrar hasta 5 dispositivos y cualquiera sirve para entrar. Para quitar uno se pide un código de otro que se conserva; nunca se quita el último. Al quitarlo se cierran las demás sesiones.

Si perdió todos, un administrador de plataforma quita su segundo paso en `/plataforma` → negocio → «Accesos y teléfono perdido». Eso **no da acceso a nadie**: la persona entra después con el código de su correo e inscribe otro teléfono.

### Comprobar la identidad
Hazlo siempre, aunque haya prisa. Quien controla el correo de un dueño solo necesita convencerte a ti.

1. La solicitud llega desde el correo con que entra. Si dice que ya no tiene ese correo, no sigas por esta vía.
2. **Llama tú**, a un número que ya conocías o que el negocio publica en otro lado. No uses el que venga en la solicitud ni aceptes que te llamen.
3. Pide dos datos que no estén en su página pública: cuándo registró el negocio, sus sucursales, fecha e importe del último pago.
4. Si hay otro dueño o administrador, confírmalo también con él.
5. Mira el aviso de otros negocios: el cambio afecta a toda la cuenta de esa persona.
6. Escribe el motivo sin datos personales («Llamada al número del local, confirmó alta y último pago»).
7. Avísale por otro medio cuando termines. Pídele que inscriba su teléfono de inmediato y registre uno de respaldo.

Nunca pidas contraseñas ni códigos. Ante cualquier duda, espera: el personal puede seguir sellando sin el dueño.

### Qué hace el sistema
1. `platform_authorize_mfa_reset` decide: administrador de plataforma con `aal2`, motivo, casilla de identidad, y una persona que sea owner o admin activo de **ese** negocio. No aplica a uno mismo ni a otro administrador de plataforma. Límites: 10 por hora por administrador y 5 al día por persona.
2. El servidor canjea esa autorización, una sola vez y en 10 minutos. La base le dice a quién afecta; el navegador no.
3. Cierra **todas** sus sesiones y anula su contraseña; después borra sus dispositivos. Supabase no permite cerrar las sesiones de otra persona desde la API, pero cambiarle la contraseña sí las cierra. La nueva es aleatoria y no se guarda: en adelante entra con código por correo.
4. Anota el resultado. Si algo falla, el panel dice en qué paso y se puede repetir.

Un token robado antes deja de servir para administrar en ese momento: `private.mfa_satisfied()` exige que su sesión siga viva y en `aal2`. La bitácora de la plataforma guarda motivo y resultado; la del negocio, solo que ocurrió.

### Recuperar al administrador de plataforma
No se puede desde la app, a propósito. Requiere acceso al proyecto de Supabase. En el SQL Editor:

```sql
begin;
-- Debe devolver exactamente una fila. Si no, rollback;
select u.id, u.email from auth.users u join private.platform_admins a on a.user_id = u.id
where lower(u.email) = lower('<correo>') and a.active;

delete from auth.sessions where user_id = '<uuid>';
delete from auth.mfa_factors where user_id = '<uuid>';
commit;
```

Entra enseguida a `/plataforma` con el código de tu correo, inscribe el teléfono nuevo y registra otro en «Mi acceso». Si sospechas de tu correo, primero retira el permiso (`active = false`) y recupera el correo.

La cuenta de Supabase es entonces la llave maestra: protégela con su propio segundo paso, registrado en dos dispositivos distintos.

### Abusos y riesgo que queda
| Abuso | Defensa | Lo que queda |
|---|---|---|
| Robar el correo del dueño y engañar al administrador | Llamada de vuelta, datos no públicos, casilla y motivo obligatorios, límites, bitácora y constancia para el negocio | **Depende de una persona.** Si se deja engañar, quien tenga el correo inscribe su teléfono y entra |
| Administrador de plataforma deshonesto o con la sesión robada | No puede dar acceso, solo quitar el segundo paso; límites y bitácora | Con el correo de la víctima además, podría entrar |
| Sesión `aal2` robada que registra un dispositivo | Cookies del sitio, cierre de sesiones al quitar un dispositivo, lista con nombre y fecha en «Mi cuenta», aviso por correo si se activa en Supabase | Supabase deja registrar otro a una sesión `aal2` **sin pedir un código nuevo**, y llamando directo a Auth también quitar uno. La app no puede impedirlo. Sin el aviso por correo, solo se nota al ver la lista |
| Usar una sesión o token anterior tras la recuperación | Se cierran todas y la base exige sesión viva | Las lecturas que no piden segundo paso aceptan el token hasta que vence (1 hora como máximo por omisión) |
| Fallo a la mitad | Primero sesiones, después dispositivos; se repite con otra autorización | Entre el fallo y la repetición la persona no puede entrar con contraseña |

Pruebas: `tests/db/reparaciones-qa.test.ts`, `tests/reparaciones-qa.test.ts`.

## Suscripciones y registro de negocios (2026-12-30, ADR-043)
- **El registro nace cerrado.** Solo lo abre el administrador en `/plataforma`, con motivo y bitácora. No lo abras sin los textos legales definitivos.
- **Qué lo limita.** Pedir código: 5 por hora por correo y 20 por IP, más Turnstile y los límites de Supabase. Crear el negocio: 20 intentos por hora por persona, correo verificado, segundo factor y una sola prueba. Lo decide la base dentro de la misma transacción.
- **Lo que no limita.** Con la llave publicable se puede pedir un código directo a Supabase Auth, sin pasar por el límite por correo e IP de la app. Ahí protegen el CAPTCHA y los *Rate Limits* de Supabase: deben estar activos antes de abrir. Quien use otro correo puede sacar otra prueba.
- **No revela cuentas.** Pedir código responde lo mismo exista o no el correo. El correo que llega sí puede variar según las plantillas de Supabase; solo lo ve su titular.
- **Permisos.** Registrarse solo agrega una membresía `owner` en el negocio nuevo; no toca las que la persona ya tenga. Un administrador de plataforma no puede registrar negocios con esa cuenta.
- **Quién ve qué.** El owner con segundo paso ve estado y fechas; el resto del personal, solo si el programa está en pausa. El cliente nunca ve asuntos de pago. La bitácora de suscripción no aparece en la del negocio y el motivo de una suspensión tampoco se le muestra.
- **Desactivar personal nunca depende del pago.** Tampoco que un cliente pause su cuenta o elimine sus datos.
- En solo canje y cerrado no se edita la marca, pero el dueño sí corrige sus datos de privacidad (ADR-044).

## Cobro con Stripe (2026-12-30, ADR-044)
| Abuso | Defensa |
|---|---|
| Aviso falso, alterado o repetido días después | Firma sobre el cuerpo crudo, tolerancia de 5 minutos y 256 KB como máximo. Sin firma válida no se toca la base |
| Aviso auténtico repetido, desordenado o tardío | Se registra una vez; el estado se consulta a Stripe y una respuesta vieja se descarta |
| Abrir la confirmación sin haber pagado | No activa nada |
| Pagar o administrar otro negocio | El negocio sale de la sesión; la base exige owner con `aal2` |
| Cambiar precio, regreso o cliente desde el navegador | Los fija el servidor; una suscripción con otro precio no se aplica |
| Dos suscripciones | Número de intento único, llave de idempotencia y cierre de páginas anteriores |
| Pagar con tarjeta de prueba en producción | Avisos del otro modo se rechazan; las llaves de prueba solo sirven a los negocios anotados |
| Activar el simulador en producción | Impide arrancar, aunque `CI` o `E2E` estén definidas |
| Llamar a la conciliación | Secreto propio de 32 caracteres o más, comparado en tiempo constante |
| Saturar Stripe desde la pantalla | Por negocio: 20 permisos por hora para pagar o abrir el portal, 60 consultas cada 10 minutos |

- **No se guarda** número de tarjeta, correo de cobro, montos ni el contenido de los avisos. Los registros llevan solo códigos e identificadores.
- **Llave restringida** en lugar de la secreta completa. Quien la obtenga podría cancelar suscripciones o crear páginas de pago, no ver tarjetas.
- **El secreto de la conciliación queda visible en hPanel.** Con él solo se puede pedir una revisión, no cambiar un estado.
- Pruebas: `cobro.test.ts`, `config.test.ts`.

## Lectura de negocios (2026-12-30, ADR-039)
- La tabla `businesses` y sus sucursales solo las leen el personal del negocio y sus clientes. Antes, cualquiera con la llave publicable podía descargar la lista completa.
- La página pública muestra a cualquiera que tenga el enlace el nombre, la marca y los datos de privacidad del negocio. Un enlace fácil de adivinar se puede abrir; la función no tiene límite de intentos propio.
- **El hueco se cierra al aplicar `20270101100000_rls_por_conjunto.sql`**, no con publicar la app.

## Retiro del camino de venta (2026-12-30, ADR-042)
- `20270103110000_elimina_tablas_de_venta.sql` borra datos. Se detiene si hay filas y no se confirmó en la misma sesión, pero **no comprueba que exista un respaldo**: eso depende de quien la aplica.
- Las fotos de producto siguen siendo públicas por su dirección hasta retirar el bucket `product-photos` a mano (`docs/despliegue.md`). Nadie puede listarlas ni escribir en él con su sesión.
- `purchases.reference_hash` conserva el HMAC del folio de compras anteriores. Sin el pepper no se puede relacionar con un ticket.

## Google Wallet (2026-12-31, ADR-048)
| Riesgo | Control | Prueba |
|---|---|---|
| Lectura o uso de Wallet desde el navegador | tablas y funciones solo para `service_role` | `wallet-negocio.test.ts` |
| Desvío de la firma de la cuenta de servicio | direcciones de Google fijas en el código | `src/domain/wallet/config.test.ts` |
| Simulador en producción | su sola presencia impide arrancar | `src/domain/wallet/config.test.ts` |
| Nombre visible después de una baja | pase inactivo y sin nombre, con reintentos y prioridad | `wallet-negocio.test.ts` |

## Apple Wallet (2027-01-01, ADR-053)
| Riesgo | Control | Prueba |
|---|---|---|
| Descargar o registrar el pase de otra persona | número de serie al azar de 128 bits y clave por pase calculada con HMAC; se compara en tiempo constante y antes de tocar la base | `wallet-apple.test.ts`, `tests/apple/pass.test.ts` |
| Robo de la base | no guarda la clave del pase ni el identificador del aparato, solo su huella. Sí guarda el token de avisos, que sin el certificado no sirve | `wallet-apple.test.ts` |
| Lectura o uso desde el navegador | tablas y funciones solo para `service_role`; la descarga toma la tarjeta de la sesión, nunca de la dirección | `wallet-apple.test.ts`, `tests/apple/download.test.ts` |
| Desvío de los avisos o de la llave | dirección de Apple fija; el simulador impide arrancar en producción | `tests/apple/pass.test.ts` |
| Pase copiado para sellar o canjear | sin código escaneable, igual que Google (ADR-017) | `tests/apple/pass.test.ts` |
| Abuso del servicio web, que es público | cuerpo de 16 KB como máximo, entradas validadas, límites por pase, aparato y registro; hasta 10 aparatos por tarjeta | `wallet-apple.test.ts` |
| Datos en los registros | los mensajes del iPhone se acortan y se les quitan correos, números de serie y tokens; los errores de APNs solo guardan número y motivo | `tests/apple/pass.test.ts` |
| Nombre visible después de una baja | pase sin nombre y no válido, con prioridad y reintentos; el aparato se olvida un día después de recibirlo o a los 90 días | `wallet-apple.test.ts` |

Riesgos residuales: quien tenga el archivo del pase puede leerlo y descargarlo actualizado, pero no sellar ni canjear; por eso se quita el botón de compartir. Los límites por minuto viven en la memoria de cada instancia. Una copia en un iPhone sin conexión conserva el nombre hasta que se conecte.

## Avisos por correo y respaldos (2027-01-01, ADR-049 y ADR-050)
- **Avisos por correo (ADR-050).** `POST /api/avisos/enviar` exige un secreto propio, comparado en tiempo constante; no usa sesión ni acepta parámetros. Las RPC `trial_notices_due`, `trial_notice_begin` y `trial_notice_finish` son solo de `service_role`; la tabla no se lee por la API con ningún rol.
- El correo de la persona sale de Supabase Auth en el momento de enviar y va solo al proveedor. No se guarda en la tabla, ni aparece en la respuesta, los registros o el panel. De un error se guarda un código corto, nunca el mensaje.
- La llave de Resend solo debe poder enviar, y desde un dominio. La dirección de su API es fija y no se siguen redirecciones.
- El nombre del negocio lo escribe un usuario: se escapa en HTML y se le quitan saltos y caracteres invisibles. Solo lo reciben las personas dueñas de ese negocio.
- Riesgo residual: quien tenga el secreto solo puede adelantar avisos que ya tocaban; no puede repetirlos, elegir a quién ni cambiar el texto.
- **Restaurar un respaldo puede abrir la base.** La guía oficial de Supabase deja las funciones internas ejecutables sin sesión en un proyecto nuevo. Sigue `docs/migrar-supabase.md`, paso 4, y no abras la app hasta que los renglones 4 y 8 de la verificación digan ok.

## Pendientes antes de producción
- Activar CAPTCHA en Supabase, definir `NEXT_PUBLIC_TURNSTILE_SITE_KEY` y `REQUIRE_CAPTCHA=true` en producción.
- Definir `TRUSTED_IP_HEADER` con la cabecera que el hosting reescribe y comprobarla en Hostinger (sin ella, el personal no puede pedir códigos en producción).
- ~~Hacer obligatoria la MFA para owner/admin~~ (hecho en ADR-032). Antes de aplicar `20261218100000_mfa_obligatoria.sql` en producción, cada owner/admin real debe inscribir su TOTP; sin eso quedará redirigido a inscribirlo en su siguiente ingreso.
- ~~Recuperación de MFA~~ (hecho en ADR-045, sección «Teléfono perdido»). Falta activar en Supabase los avisos por correo de cambios en el segundo paso (`docs/despliegue.md`) y que el administrador de plataforma registre dos dispositivos.
- Pruebas de concurrencia con varias conexiones contra Supabase. PGlite usa una sola, así que las carreras de bloqueo no se pudieron reproducir.
- Alertas: barista con proporción alta de sellos, ajustes grandes, reversos de canje.
- Confirmar en el proyecto en la nube la política de contraseñas, la confirmación de correo y los límites de Auth.
