# Pendiente de integrar: panel del dueño del SaaS

Texto para `docs/decisiones.md` y ajustes a otros documentos. Al integrarlo, este archivo se borra.

## 2026-12-31 · ADR-047 Panel del dueño del SaaS
Israel pidió abrir `/plataforma` y saber en segundos cómo va el negocio y a quién atender hoy.

**Páginas.** Inicio (`/plataforma`), Negocios, Bitácora y Servicio. La lista se mudó a `/plataforma/negocios`; los enlaces anteriores con búsqueda redirigen. «Agregar negocio» pasó del menú a un botón.

**Qué cuenta cada número.** La base hace las cuentas y la lista filtrada usa las mismas funciones, así que siempre coinciden. Los días son del centro de México; en la base todo es UTC.

| Número | Definición |
| --- | --- |
| Negocios por estado | Un solo estado por negocio, el de `private.subscription_state`. Sin suscripción cuenta como cerrado. La suma es el total e incluye las demostraciones |
| Altas en 7 y 30 días | Creados hoy o en los 6 o 29 días anteriores |
| Pruebas que contrataron | Tuvieron prueba y Stripe confirmó una suscripción, aunque después cancelaran. Se compara con las ya definidas: contrataron o se les acabó el tiempo |
| Sellos y canjes en 30 días | Hoy y los 29 días anteriores, sin lo anulado |
| Última actividad | Último movimiento registrado, incluidos ajustes y anulaciones |

**Pendientes, por urgencia.** Pago vencido; contracargo; reembolso u otro aviso de cobro; cobro sin sincronizar o aviso de Stripe fallido (30 días); prueba terminada en gracia; prueba que termina en 7 días o menos; dueño sin acceso (de inmediato si no hay dueño ni invitación, a los 3 días si no aceptó o no activó su segundo paso); sin programa publicado a los 3 días; sin clientes a los 7. Los tres últimos no aplican a demostraciones ni a negocios que ya no operan. «Sin programa» significa que sigue la versión 1 del alta sin decir qué compras suman, la misma regla que ya usa la consola del dueño.

**Sin dinero.** El precio no está definido, así que no hay ingresos ni estimaciones.

**Privacidad.** Solo conteos y fechas. La bitácora muestra el correo de administradores y de las personas del negocio a las que se recuperó el acceso; el de una cuenta que no administra la plataforma no se muestra.

**Permisos.** Todas las funciones pasan por `private.platform_guard` (administrador con segundo paso vigente y límite de frecuencia). Consultar deja una constancia por persona y tipo de consulta cada 10 minutos, para no llenar la bitácora con cada recarga. Los rechazos se registran como antes.

**Estado del servicio.** Solo sí o no, nunca un valor. El correo lo envía Supabase y la app no puede comprobarlo: se dice así. Tampoco puede comprobar si el CAPTCHA está activo en Supabase.

**Funciones nuevas en vez de cambiar las que había.** `platform_list_businesses` sigue para la app anterior; agregarle parámetros habría creado dos versiones que la API no sabe distinguir.

**Rendimiento.** Medido en PGlite con 1,001 negocios, 216,000 movimientos y 220,001 renglones de auditoría (mediana de 5): inicio 104 ms, lista 16 ms, orden por sellos 160 ms, filtro de pendientes 69 ms, bitácora 5 ms, bitácora de un negocio 204 ms. Si crece diez veces, lo primero que habrá que guardar ya calculado son los sellos de 30 días.

**Límite conocido.** Un aviso de Stripe fallido sigue como pendiente hasta que Stripe lo reintenta con éxito o pasan 30 días: no hay botón para descartarlo.

Orden de despliegue: primero `20270108100000_panel_saas.sql` y después la app. La app anterior sigue funcionando con la migración aplicada. Pruebas: `tests/db/panel-saas.test.ts`, `tests/platform-screens.test.ts`.

## Ajustes a otros documentos
- `docs/despliegue.md`: agregar la migración `20270108100000_panel_saas.sql` antes de publicar la app. Reversión: volver a la app anterior basta; la migración no cambia datos.
- `docs/seguridad.md`: en la auditoría de plataforma, las consultas de inicio, lista, bitácora y servicio dejan una constancia cada 10 minutos por persona.
- Donde se diga que el resumen de cobro o el registro de negocios están en `/plataforma`, ahora están en `/plataforma/servicio`.
