# Pendiente de integrar: avisos por correo del fin de la prueba

Textos para `docs/decisiones.md`, `docs/despliegue.md` y `docs/seguridad.md`.

## Para `docs/decisiones.md`

## 2027-01-01 · ADR-050 Avisos por correo del fin de la prueba
Hallazgo QA-11: quien no abría la aplicación no se enteraba de que su prueba terminaba. **No hay cuenta ni llave de Resend para esto**: todo se probó contra `tests/email/simulator.ts`, no contra el servicio real.

**Cuatro avisos, uno a la vez.** La base calcula cuál toca según la hora; los demás no existen.

| Aviso | Desde | Hasta |
|---|---|---|
| Faltan 3 días | 72 h antes de terminar | 24 h antes |
| Falta 1 día | 24 h antes | que termine |
| Terminó la prueba | que termina (empieza la gracia) | 48 h antes de solo canje |
| Está por pasar a solo canje | 48 h antes de solo canje | solo canje |

Por eso, al encenderlo por primera vez o después de una caída larga, cada persona recibe a lo más el aviso vigente, nunca los anteriores. Pasado a solo canje ya no se escribe.

**A quién.** Personas dueñas activas con correo confirmado, cada una por separado, solo si el negocio sigue en `trial`. Quedan fuera cortesía, suspendidos, demostraciones y quien ya contrató, aunque su prueba siga corriendo (pasa a `active`). Los cobros fallidos, el primer cobro y las tarjetas por vencer los avisa Stripe (`docs/cobros.md`, sección 1): aquí no se repiten. Excepción deliberada: si un negocio canceló, recibió cortesía y luego una prueba nueva, sí recibe avisos, porque volverá a quedarse sin servicio.

**Una sola vez.** `private.trial_notices` tiene una fila por negocio, persona, aviso y fecha de término. Quien envía aparta la fila 60 segundos; otra tarea simultánea la encuentra ocupada. Si la prueba se extiende, la fecha cambia y los avisos nuevos sí aplican. Todo se vuelve a comprobar en la base justo antes de enviar.

**Cuando no se sabe si salió.** Si se corta la conexión, se repite con la misma llave de idempotencia y Resend no manda otro. [Recuerda la llave 24 horas](https://resend.com/docs/dashboard/emails/idempotency-keys), así que a las 23 sin confirmar se abandona: se prefiere un aviso de menos que uno repetido. Por eso el correo usa fechas y no «faltan 3 días»: el mismo aviso produce siempre el mismo texto, y un reintento tardío no miente.

**Fallos** ([errores de Resend](https://resend.com/docs/api-reference/errors)).

| Tipo | Ejemplos | Qué pasa |
|---|---|---|
| Pasajero | sin respuesta, 5xx, 429 por velocidad | se repite a los 15 min, 30 min, 1 h… hasta 8 intentos; tres seguidos detienen esa ejecución |
| Definitivo | dirección rechazada | no se repite |
| Del servicio | llave, dominio sin verificar, cuota agotada | se detiene al primero y no gasta intentos; sigue solo al corregirse |

**Proveedor.** Resend, que ya se usaba para los códigos, con `fetch` y sin dependencia nueva, detrás de `EmailSender` (`src/lib/notices/email.ts`). Cambiar de proveedor es escribir otra función.

**El correo.** Texto y HTML, sin imágenes, rastreadores ni precio, con un solo botón a `/negocio/suscripcion`. No promete que se pueda pagar: dice «tus opciones para continuar». Explica qué pasa con las tarjetas y por qué se recibe. El nombre del negocio se escapa y se limpia.

**Configuración.** Sin variables queda apagado. Un dato mal escrito lo apaga y se avisa en el registro; el simulador en producción o un secreto de tarea corto o repetido impiden arrancar. Sin una dirección pública con https no se envía nada real. `NOTICES_TEST_BUSINESSES` limita los avisos a unos negocios para probar.

**Panel.** `/plataforma/servicio` dice si están configurados, cuántos fallaron en 7 días y cuándo salió el último. Nunca a quién.

**Límites conocidos.** Entre la última comprobación y la entrega pasan milisegundos: quien contrate justo ahí recibe el aviso, que dice «Si ya contrataste, no tienes que hacer nada». Si Stripe tarda en confirmar el pago, igual. Que Resend acepte un correo no significa que llegó: los rebotes se ven en su panel, no aquí. Si la tarea deja de correr, el panel solo muestra la fecha del último envío.

Orden de despliegue: primero `20270110100000_avisos_prueba.sql` y después la app. Pruebas: `tests/db/avisos-prueba.test.ts`, `src/domain/notices/notices.test.ts`, `tests/platform-screens.test.ts`.

## Para `docs/despliegue.md`

### Avisos del fin de la prueba (`20270110100000_avisos_prueba.sql`, ADR-050)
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

## Para `docs/seguridad.md`
- **Avisos por correo (ADR-050).** `POST /api/avisos/enviar` exige un secreto propio, comparado en tiempo constante; no usa sesión ni acepta parámetros. Las RPC `trial_notices_due`, `trial_notice_begin` y `trial_notice_finish` son solo de `service_role`; la tabla no se lee por la API con ningún rol.
- El correo de la persona sale de Supabase Auth en el momento de enviar y va solo al proveedor. No se guarda en la tabla, ni aparece en la respuesta, los registros o el panel. De un error se guarda un código corto, nunca el mensaje.
- La llave de Resend solo debe poder enviar, y desde un dominio. La dirección de su API es fija y no se siguen redirecciones.
- El nombre del negocio lo escribe un usuario: se escapa en HTML y se le quitan saltos y caracteres invisibles. Solo lo reciben las personas dueñas de ese negocio.
- Riesgo residual: quien tenga el secreto solo puede adelantar avisos que ya tocaban; no puede repetirlos, elegir a quién ni cambiar el texto.

## Para validar con el abogado
`/privacidad` y `/terminos` (borradores) **no mencionan** hoy que se envían correos sobre el servicio ni qué empresa los entrega. No se cambió ninguno. Antes de encender los avisos hay que decidir:
1. Agregar la finalidad. Propuesta: «Usamos el correo de las personas dueñas para avisarles de su servicio, por ejemplo cuándo termina su prueba». Confirmar que es una finalidad necesaria para la relación, no publicidad, y que por eso no requiere opción de baja.
2. Nombrar a los proveedores que tratan esos datos: Resend (recibe correo de la persona dueña, nombre del negocio y fechas) y Supabase. Precisar si es remisión a un encargado y si hay tratamiento fuera de México.
3. Si el cambio exige subir `PLATFORM_PRIVACY_VERSION` y pedir de nuevo la aceptación a quien ya se registró.
4. Que el texto del correo coincida con los términos definitivos: 7 días de gracia, 60 de solo canje y conservación de datos.
5. Identidad del remitente: el correo dice «Loyalty de iautomexa»; faltan razón social y domicilio.
6. Cuánto tiempo se conserva el registro de avisos. Hoy se borra con el negocio o con la cuenta.
