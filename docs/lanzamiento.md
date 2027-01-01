# Lanzamiento, paso a paso

El orden importa. Cada paso dice quién lo hace y cómo saber que quedó. Nada de esto está hecho todavía en la nube. Las llaves y contraseñas las escribe siempre Israel, directo en cada servicio: nunca en un chat, un correo o el repositorio.

## 0. Decisiones de Israel (bloquean lo demás)
- [x] **Precio mensual** (ADR-052): **$249 MXN con IVA incluido** para los primeros 20 negocios (fundadores, lo conservan mientras sigan pagando) y **$349 MXN con IVA incluido** para los demás. El tope de 20 no es automático: al llegar, cambia el precio como dice `docs/cobros.md`, sección «Cambiar el precio».
- [ ] Confirmar con el contador el IVA, el ISR y las facturas antes de publicar el precio.
- [ ] **Base de datos:** estrenar un proyecto de Supabase (recomendado) o actualizar el actual. Antes, mirar qué negocios y clientes tiene el actual: `docs/migrar-supabase.md`, paso 0.
- [ ] **Abogado:** términos, privacidad de la plataforma y aviso que ven los clientes de cada negocio. Lista en la última sección.
- [ ] **Contador:** cómo se factura la mensualidad (CFDI). La app no emite facturas.

## 1. Seguridad pendiente
- [ ] Cambiar la contraseña de la línea 18 de `.env.local` y la llave de `service-account.json`, donde se crearon.
- [ ] GitHub: rama por defecto `main` y su protección (`docs/ci.md`).

## 2. Cuentas
| Servicio | Para qué | Nota |
|---|---|---|
| Supabase **Pro** | base, accesos e imágenes | el plan gratuito no tiene respaldos administrados y se pausa por poca actividad |
| Hostinger con **Node.js Web App** | la aplicación | un plan de archivos estáticos no sirve |
| Resend, con dominio verificado | códigos de acceso y avisos | sin esto nadie puede entrar. La capa gratuita da 100 correos al día: no alcanza para varios negocios |
| Cloudflare Turnstile | frenar robots en el acceso | gratuito |
| Stripe | cobrar la mensualidad | empieza en modo de prueba |
| Google Wallet | guardar la tarjeta en el teléfono | **opcional**; se puede lanzar sin esto |
| Apple Developer Program | lo mismo en iPhone (`docs/apple-wallet.md`) | **opcional**; licencia de pago anual |

## 3. Base de datos
- [ ] Respaldo del proyecto actual (`docs/migrar-supabase.md`, paso 1).
- [ ] Ruta B o A, completa.
- [ ] `supabase/verificacion/despues-de-migrar.sql` sin ningún **MAL**.
- [ ] Accesos, correo, plantillas, CAPTCHA y límites (`docs/despliegue.md`, sección 4).
- [ ] Prueba: pide un código a un Gmail y a un Outlook. Llegan a la bandeja principal en menos de un minuto.

## 4. Aplicación
- [ ] Variables (`docs/despliegue.md`, sección 2), sin Stripe, Wallet ni avisos todavía.
- [ ] Publicar `main` en el dominio temporal. Confirmar qué cabecera trae la IP real y ponerla en `TRUSTED_IP_HEADER`.
- [ ] Conectar el dominio y esperar el HTTPS.
- [ ] Primer administrador, con **dos** dispositivos de segundo paso.
- [ ] Revisión de `docs/despliegue.md`, sección 6.

El registro de negocios sigue **cerrado**.

## 5. Ensayo general con un negocio de Israel
- [ ] Alta desde `/plataforma`, diseño de la tarjeta, regla y una persona del equipo.
- [ ] En un iPhone y un Android reales: cartel → tarjeta → sello con la cámara → completar → canjear.
- [ ] Revertir un sello, dar de baja a un cliente, quitar el acceso a una persona.
- [ ] Simular la pérdida del teléfono y recuperar el acceso.
- [ ] Una semana de uso real sin incidentes antes de seguir.

## 6. Cobro
- [ ] Modo de prueba completo (`docs/cobros.md`, secciones 2 y 3) y conciliación diaria programada.
- [ ] Precio definitivo y cobro real (`docs/cobros.md`, sección 5), con una contratación propia y su reembolso.
- [ ] Después, y solo después, los avisos de la prueba (`docs/despliegue.md`, sección 5b). Con el cobro apagado no salen aunque estén configurados.

## 7. Primeros clientes
- [ ] De 3 a 5 negocios conocidos, dados de alta por Israel, durante dos semanas.
- [ ] Cada día: `/plataforma` (pendientes), Stripe y los errores del hosting. Cada semana: descargar las imágenes de Storage y un respaldo.
- [ ] Restaurar un respaldo una vez, de verdad, en un proyecto aparte.

## 8. Abrir el registro
Se abre en `/plataforma/servicio`. Antes, **todo** esto:
- [ ] Textos legales definitivos publicados y con su versión nueva (`src/domain/business/onboarding.ts`, `src/domain/customer/contact.ts`).
- [ ] CAPTCHA encendido y comprobado en `/plataforma/servicio`.
- [ ] Cobro real funcionando.
- [ ] Alguien responde el correo de soporte.

## Si algo sale mal
| Qué pasa | Qué hacer |
|---|---|
| La versión nueva falla | Publicar la anterior desde el hosting. Las migraciones se quedan, salvo lo que diga su nota en `docs/despliegue.md` |
| Se registran negocios falsos | Cerrar el registro en `/plataforma/servicio`. Los clientes actuales no lo notan |
| Un cobro está mal | Suspender el negocio en `/plataforma` pausa sus mensualidades nuevas; el reembolso se hace en Stripe |
| Se perdieron datos | Detener la app y restaurar en un proyecto **nuevo** (`docs/migrar-supabase.md`, paso 4) |
| Se filtró una llave | Cambiarla donde se creó, actualizar el hosting y recompilar. Después, buscar qué se usó |
| No llegan los códigos | Revisar cuota y dominio en Resend. Quien ya tiene sesión puede seguir trabajando |

## Para el abogado: correos a dueños
`/privacidad` y `/terminos` (borradores) **no mencionan** hoy que se envían correos sobre el servicio ni qué empresa los entrega. No se cambió ninguno. Antes de encender los avisos hay que decidir:
1. Agregar la finalidad. Propuesta: «Usamos el correo de las personas dueñas para avisarles de su servicio, por ejemplo cuándo termina su prueba». Confirmar que es una finalidad necesaria para la relación, no publicidad, y que por eso no requiere opción de baja.
2. Nombrar a los proveedores que tratan esos datos: Resend (recibe correo de la persona dueña, nombre del negocio y fechas) y Supabase. Precisar si es remisión a un encargado y si hay tratamiento fuera de México.
3. Si el cambio exige subir `PLATFORM_PRIVACY_VERSION` y pedir de nuevo la aceptación a quien ya se registró.
4. Que el texto del correo coincida con los términos definitivos: 7 días de gracia, 60 de solo canje y conservación de datos.
5. Identidad del remitente: el correo dice «Loyalty de iautomexa»; faltan razón social y domicilio.
6. Cuánto tiempo se conserva el registro de avisos. Hoy se borra con el negocio o con la cuenta.
