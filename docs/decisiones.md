# Registro de decisiones (ADR breve)

## 2026-10-22 · ADR-001 Stack
Next.js 16.4 (App Router) + React 19 + TypeScript estricto + Tailwind CSS 4, Supabase (PostgreSQL, Auth, Storage). Se actualizó de Next 15.5 a 16 porque el proyecto aún no tenía código significativo y 16 es la versión con soporte vigente.

## 2026-10-22 · ADR-002 Reglas de fidelidad en PostgreSQL
Acreditar y canjear requiere atomicidad (bloqueo de tarjeta + ledger + saldo + auditoría). `supabase-js` no ofrece transacciones, así que las reglas viven en funciones `security definer` con `search_path = ''`. El TypeScript solo valida forma de entrada, calcula hashes y presenta resultados. Alternativa descartada: lógica en Node con la llave secreta (más superficie de ataque, sin RLS como defensa en profundidad).

## 2026-10-22 · ADR-003 Ledger con tipo `reward_issued`
Además de `earn`, `redeem`, `reverse` y `manual_adjustment`, se agregó `reward_issued` (origen `system`): convierte N sellos en 1 recompensa y congela su **tope de valor** en ese momento. Así el saldo de sellos y el de recompensas son sumas simples del ledger y el tope queda auditado.

## 2026-10-22 · ADR-004 Doble canje
Se evita con bloqueo `FOR UPDATE` de la tarjeta, `rewards_balance >= 0` (CHECK) e idempotencia. No hay índice único “un canje por recompensa” porque un canje revertido debe permitir canjear de nuevo esa recompensa (detectado por prueba).

## 2026-10-22 · ADR-005 Códigos QR
El QR contiene solo un token aleatorio; la base guarda su SHA-256 con propósito (`identify`/`redeem`), caducidad ≤10 min y consumo atómico de un solo uso. El canje exige un QR `redeem` generado por el cliente: esa es su confirmación.

## 2026-10-22 · ADR-006 Rate limiting en base de datos
Ventana fija en `private.rate_limit_hits`, sin Redis ni servicios externos. Suficiente para el piloto; revisar si crece el tráfico (limpieza periódica de ventanas viejas pendiente).

## 2026-10-22 · ADR-007 Tope de recompensa
`min_eligible_item_in_completing_ticket`: precio de la bebida elegible más barata del ticket que completó el ciclo (con tope máximo opcional). Si el ciclo lo completa un ajuste manual (sin ticket), se usa la bebida elegible activa más económica del catálogo. Alternativa configurable: `fixed`.

## 2026-10-22 · ADR-008 Dependencias de desarrollo
- `vitest`: pruebas unitarias y de integración.
- `@electric-sql/pglite`: PostgreSQL real en WASM para probar migraciones, RLS y RPC sin Docker ni credenciales. Limitación: una sola conexión, así que no prueba carreras reales entre conexiones; eso se verificará contra Supabase en la etapa 8.
- `@playwright/test`: e2e en móvil y escritorio.
- `zod`: validación tipada en servidor (dependencia de producción).
- `npm audit` reporta `braces` (alta) solo dentro de la cadena de `eslint-config-next`; es herramienta de desarrollo y no se distribuye. Revisar al actualizar.

## 2026-10-22 · ADR-009 Verificación de contacto gratuita para el demo
Correo: Supabase Auth con OTP numérico y SMTP propio de capa gratuita (Resend o Brevo). El SMTP integrado de Supabase no sirve para clientes reales (solo envía a miembros del equipo y con límite muy bajo). Teléfono: no existe SMS gratuito real; para el demo se usan números de prueba (`auth.sms.test_otp`) o el crédito de prueba de Twilio (solo números verificados). En la UI el canal teléfono se muestra como “no disponible” mientras no haya proveedor configurado.

## 2026-10-25 · ADR-015 Rediseño de navegación y flujo de barra
- Rutas cortas: `/barra`, `/movimientos`, `/negocio/*`, `/cuenta`, `/entrar`. Las rutas `/personal/*` redirigen de forma temporal (307) a las nuevas.
- Menú fijo según el rol: lateral en computadora, inferior en celular. La sucursal se cambia desde el encabezado.
- `/barra` es una sola pantalla y el QR decide el flujo (visita o canje). Al escanear, `staff_claim_card` consume el QR del cliente y **aparta** la tarjeta 5 min para ese barista y sucursal: un código interno de un uso, que no sirve a otro barista ni en otra sucursal. Así se escanea primero sin que el QR de 2 min caduque mientras se captura el ticket.
- Productos más vendidos como botones (`staff_catalog`, últimos 30 días). La confirmación queda fija en pantalla antes de sumar.
- Cliente: el QR aparece solo; `my_card_status` se consulta cada 3 s mientras la pantalla está visible para mostrar “Código escaneado” y “¡Sello registrado!” sin recargar.
- Seguridad (ADR-011 corregido): el código por correo del personal ya no se envía a cualquiera. `request_staff_login_code` (solo `service_role`) verifica que el correo sea de personal activo o esté invitado, limita intentos por correo y dispositivo y responde igual en ambos casos. Limitación: la API pública de Supabase Auth sigue permitiendo altas (las necesita el registro de clientes); esas cuentas no obtienen acceso a la consola. Para endurecerlo, agregar CAPTCHA (Turnstile) en la etapa 8.

## 2026-10-28 · ADR-018 Endurecimiento tras la auditoría
- CSP con nonce por petición en `proxy.ts` y render dinámico de todas las páginas (`connection()` en el layout). Para estilos se permite `unsafe-inline` porque React usa atributos `style`.
- MFA TOTP de Supabase. Se exige `aal2` para administrar solo si el usuario ya tiene un factor verificado, así nadie queda bloqueado al activarla. Volverla obligatoria es un pendiente explícito. *(Sustituido por ADR-032.)*
- CAPTCHA con Cloudflare Turnstile (gratuito), activado solo si existe la llave pública. Supabase valida el token en el servidor.
- Código del personal: el servidor solo verifica que el correo esté autorizado (`checkStaffCodeAction`) y el **navegador** pide el código con su token de CAPTCHA. Reenviar el token desde el servidor hacía que Supabase lo rechazara (`captcha_failed`). Se acepta el riesgo bajo de enumeración (ver B3 en `docs/seguridad.md`).
- Retención: `private.cleanup_ephemeral()` programada con pg_cron. Si pg_cron no está disponible, la migración no falla y se avisa.
- El folio del ticket se identifica por sucursal (HMAC con empresa + sucursal + folio).

## 2026-10-27 · ADR-017 Google Wallet (Apple Wallet pospuesto a producción)
- Adaptador propio (`src/lib/wallet/google.ts`): token OAuth con la cuenta de servicio firmado con `node:crypto` (RS256), API REST de Wallet Objects y enlace "Agregar a Google Wallet" firmado. No se agregó la librería de Google.
- Una `LoyaltyClass` por negocio (`<issuer>.<slug>-fidelidad`) y un `LoyaltyObject` por tarjeta (`<issuer>.tarjeta-<public_serial>`). Datos enviados a Google: número corto de tarjeta, nombre opcional, sellos y recompensas. Nunca correo ni teléfono.
- **Sin código escaneable en el pase**: un código fijo permitiría repetirlo. El pase enlaza a `/tarjeta`, donde vive el QR de un solo uso. Mejora futura: `rotatingBarcode` con TOTP validado en el servidor.
- Sincronización: después de cada sello, canje, reverso o ajuste (`after()`, sin hacer esperar a la barra). Si falla, queda el error en `wallet_passes` y se reintenta al abrir `/tarjeta` o con `syncStalePasses`.
- La UI no afirma que el pase se guardó; Google lo confirma en su pantalla. En modo `demo` solo funciona con cuentas de prueba del emisor.
- Logotipo público en Supabase Storage (bucket `marca`, solo imágenes de marca).
- Apple Wallet: queda como "próximamente" hasta tener una cuenta de Apple Developer para producción.

## 2026-10-26 · ADR-016 Finanzas, importaciones y datos DEMO
- Dos fuentes separadas y rotuladas: **ventas POS** (reporte importado por sucursal) y **ventas con tarjeta** (compras registradas en barra). El panel no las suma: muestra el total POS y qué porcentaje pasó por la tarjeta.
- Ganancia bruta = ventas POS − costo de lo vendido (`products.cost_cents`, empatado por nombre). El panel muestra qué parte de las ventas tiene costo conocido. Utilidad neta = ganancia bruta − gastos.
- El costo es interno: se revocó la lectura de `products.cost_cents` para el rol `authenticated` (privilegio por columna) y solo administración lo lee vía `admin_catalog`.
- Importación de Excel/CSV en el navegador con `read-excel-file` (nueva dependencia; solo lee `.xlsx`, sin macros ni fórmulas) y un lector CSV propio. Solo viajan los renglones interpretados; el servidor revalida con zod y la base todo o nada. El catálogo se actualiza por nombre; un reporte idéntico (sucursal, periodo, renglones y total) se rechaza como duplicado.
- Datos DEMO: `generate_demo_finance` crea 60 días de ventas y gastos con el catálogo real y una sucursal ficticia inactiva “Angelópolis (DEMO)”, todo con `is_demo`. El panel los rotula y permite ocultarlos; `clear_demo_finance` los borra sin tocar datos reales.
- Gráficas sin librería: una serie por gráfica, sin doble eje, valores en tinta de texto, tooltip con cursor o teclado y tabla alternativa.

## 2026-10-24 · ADR-014 Gerencia y administración
- Alta de personal por **invitación**: owner/admin registra correo, nombre, rol y sucursales. La persona entra con “código por correo”, y `claim_staff_invitations` crea su membresía solo si el correo está verificado. No se comparten contraseñas ni se usa la llave secreta para dar de alta.
- Jerarquía: owner gestiona todo; admin solo gerentes y baristas; nadie cambia su propio rol o estado; siempre queda al menos un owner activo; no se puede desactivar la última sucursal activa.
- Bitácora (`list_ledger`): el gerente ve solo su sucursal; admin ve todas. El contacto del cliente sale enmascarado y se muestra el actor de cada movimiento.
- Clientes: owner/admin ven un padrón paginado de tarjetas activas de su negocio (nombre o referencia de tarjeta, alta y saldos), sin correo ni teléfono en el listado. La base aplica RLS a clientes y tarjetas. Para consultar contacto enmascarado y ajustar sellos, la búsqueda sigue siendo exacta por correo, teléfono o serial; va por POST (no queda en la URL) y se audita el tipo de búsqueda, nunca el dato.
- Baja de cuenta: `delete_my_customer_data` anonimiza al cliente y borra sus QR; después la app borra el usuario de Auth con la llave secreta (`src/lib/supabase/admin.ts`, único uso), excepto si esa cuenta también es de personal.
- El resumen de administración se calcula en vivo desde la bitácora; no hay métricas inventadas.

## 2026-10-23 · ADR-013 Operación en barra (visita y canje)
- Orden del flujo de visita: ticket (folio + productos) → QR del cliente → confirmación. El QR se escanea al final para que sus 120 s no se agoten mientras se captura.
- El folio es obligatorio (los tickets de Café Nómada lo traen impreso). Se convierte en HMAC en el servidor con `PURCHASE_REFERENCE_PEPPER`; la base nunca ve el folio en claro. **El pepper no debe cambiar una vez en producción**: si cambia, un ticket ya usado tendría otro hash y podría volver a sumar.
- La llave de idempotencia se crea al llegar a “Confirmar” y se reutiliza en cada reintento: un corte de red no duplica sellos ni canjes.
- Lector QR: `BarcodeDetector` nativo cuando existe; si no, `jsqr` (nueva dependencia, sin dependencias propias, se carga solo en ese caso). También acepta lectores USB tipo teclado. Lo leído se trata como entrada no confiable.
- El canje solo acepta QR con propósito `redeem`, que el cliente genera tras confirmar en su teléfono.
- Pruebas e2e: `tests/e2e/global-setup.ts` calienta Chromium. En Windows, sus primeras navegaciones tardaban más de 15 s aunque el servidor respondía en milisegundos.

## 2026-10-23 · ADR-012 Registro de clientes y QR
- Acceso del cliente sin contraseña: OTP de 8 dígitos (la UI acepta de 6 a 10 para no depender del ajuste del proyecto) (correo vía Resend; teléfono cuando haya SMS, controlado por `NEXT_PUBLIC_PHONE_AUTH_ENABLED`). Mismo flujo para crear la tarjeta y para volver a entrar. Corre en el navegador por la misma razón que el login del personal (ADR-011).
- `enroll_customer` exige la versión del aviso de privacidad (`PRIVACY_VERSION`) y guarda fecha de aceptación. El contacto lo lee la base desde `auth.users` ya verificado; el navegador nunca lo envía.
- QR: `CN1.<32 bytes base64url>` generado en el servidor; la base guarda solo SHA-256, TTL 120 s, un uso. No requiere secreto de firma porque la validación es contra la base (se retiró `SCAN_TOKEN_SECRET`). Se renueva solo mientras la pantalla está visible y hasta 4 veces seguidas, para no agotar el límite de 30 códigos cada 10 min.
- Nueva dependencia `qrcode`: genera el SVG del QR en el servidor (sin JS extra en el navegador). Implementar un codificador QR propio no se justifica.
- Folios de ticket: `hashPurchaseReference` (HMAC-SHA256 con pepper, separado por empresa), listo para la etapa 5.

## 2026-10-23 · ADR-011 Sesión del personal
- `@supabase/ssr` + `@supabase/supabase-js`: librerías oficiales para guardar la sesión en cookies y leerla en Server Components, Server Actions y `proxy.ts`.
- El login (`signInWithPassword`) ocurre en el navegador: así los límites por IP de Supabase Auth aplican a cada dispositivo. Si fuera en el servidor, todos los intentos saldrían de la misma IP.
- El servidor confía solo en `getClaims()` (JWT verificado), nunca en `getSession()`.
- `proxy.ts` refresca la sesión y redirige a login a quien no tiene sesión en `/personal/*`. Es una primera barrera: cada página y Server Action vuelve a verificar, y la base valida otra vez.
- La sucursal elegida vive en la cookie `cn_sucursal` (httpOnly, `path=/personal`, 12 h). No es credencial: se valida contra `get_staff_context()` en cada petición.
- `?siguiente=` solo acepta rutas internas de `/personal` (anti open-redirect).
- Piloto: una empresa por persona en la UI (el backend ya soporta varias).

## 2026-10-22 · ADR-010 Identidad visual
Fraunces (serif de remates suaves, eje SOFT) para títulos, Figtree para texto y Courier Prime con moderación para etiquetas tipo bitácora. Las fuentes se sirven desde el propio dominio vía `next/font`. Paleta de marca con variante `arcilla-texto` (#8A4935) para cumplir contraste AA. El logotipo es un placeholder vectorial reemplazable (`src/components/brand/Logo.tsx`, `public/brand/logo.svg`).

## 2026-10-23 · ADR-019 Portada de iautomexa Loyalty
- `/` deja de ser la página de clientes de Café Nómada y pasa a vender el producto (iautomexa Loyalty) a otros negocios. La página del piloto se mueve a `/c/cafe-nomada`. Los enlaces de regreso de `/tarjeta`, `/privacidad` y `/entrar` apuntan ahí.
- Identidad de la portada tomada de iautomexa.com: Plus Jakarta Sans (vía `next/font`, sin dependencia nueva), noche `#04070f`, eléctrico `#2e5cff` y cian `#22d3ee`, con contraste AA documentado en `globals.css`. Los estilos viven bajo `.lx`. Las pantallas del cliente y del personal conservan la identidad de Café Nómada (ADR-010).
- La portada solo anuncia funciones que existen. Apple Wallet, puntos, niveles, cupones y avisos van como “Próximamente”. El teléfono y el panel son ilustraciones rotuladas como ejemplo o DEMO. No hay cifras ni testimonios inventados.

## 2026-10-25 · ADR-020 Landing bilingüe y superficie clara
- La portada de Loyalty usa una superficie clara con color azul, cian, coral y amarillo para hacer más evidente la propuesta de valor y separar la marca de la experiencia Café Nómada.
- Español (`/`) e inglés (`/en`) comparten el componente `LoyaltyLanding`; solo cambia el diccionario de contenido. Cada ruta declara `canonical` y `hreflang` alternos.
- La primera capa de interacción usa `IntersectionObserver`, CSS, SVG y `prefers-reduced-motion`. GSAP/ScrollTrigger no se añadió porque la instalación quedó bloqueada por el registro de npm y no se debe declarar una dependencia no verificada.
- Las métricas de la maqueta siguen rotuladas como DEMO; no representan datos de producción.

## 2026-10-25 · ADR-021 Caja e inventario inicial del piloto
- Inventario separado por sucursal: `stock_items`, `stock_balances`, `product_recipes` y `stock_movements`. Cada venta de caja ejecuta `record_pos_sale` en una sola transacción; precios y disponibilidad se leen de PostgreSQL y se descuenta la receta completa. RLS solo permite lectura administrativa; no hay políticas de escritura. Los movimientos, ventas y renglones son append-only. La migración ya se aplicó al Supabase de pruebas; falta validar la operación autenticada y el hardware en sitio.
- Excel/CSV de inventario representa un conteo **absoluto**, no una suma. `import_stock_count` valida hasta 500 filas y registra como movimiento solo la diferencia; repetir el conteo sin cambios no duplica stock. El navegador muestra vista previa y el servidor vuelve a validar.
- La caja registra cobros confirmados manualmente (efectivo, terminal o transferencia externa). **No procesa pagos** ni integra devoluciones/cortes de caja. Las ventas de caja se reportan por separado de archivos POS importados y de compras de fidelidad para evitar dobles sumas. La acreditación de sellos sigue siendo un flujo independiente; falta conciliar el folio de caja con la visita.
- `buildEscPosTicket` crea bytes ESC/POS ASCII básicos para papel 58/80 mm. No hay transporte USB/red/Bluetooth, perfil de modelo, acentos/codepage ni prueba física. La UI muestra el estado pendiente y no afirma imprimir.
- La calculadora de catálogo estima precio desde costo de ingredientes, merma, mano de obra, empaque, indirectos, margen e impuesto configurable; no cambia precios ni sustituye asesoría fiscal. No se añadieron dependencias.

## 2026-10-26 · ADR-022 Variantes, operación y cumpleaños opcional
- Cada tamaño/medida se representa como producto vendible independiente: precio, costo y receta propios. `base_name` agrupa variantes sin crear una tabla adicional; el nombre visible conserva compatibilidad con caja y ventas. Categorías e insumos se comparan con clave de texto canónica (espacios y mayúsculas); las categorías se administran por RPC y no se duplican. El conteo Excel reutiliza insumos por esa clave.
- `operations_dashboard` agrega en PostgreSQL ventas de caja de la semana por sucursal, insumos al mínimo, productos sin receta y eventos recientes; la interfaz no calcula cifras comerciales desde datos parciales. Las listas de catálogo, recetas e inventario se filtran/paginan en la interfaz. Para catálogos grandes hará falta paginación del servidor.
- La búsqueda administrativa permite nombre parcial, correo exacto, teléfono y prefijo de serial; se audita solo el tipo de consulta, no el término. El listado general continúa enmascarado.
- Cumpleaños guarda únicamente día y mes, con consentimiento promocional separado del necesario para crear la tarjeta. Rechazarlo no impide usar fidelidad; retirarlo elimina día/mes y marca de consentimiento. No se generan descuentos ni se envían mensajes todavía: faltan canal, reglas comerciales y revisión legal del aviso de privacidad. La versión de consentimiento se incrementó para el nuevo texto.
- Las migraciones se crean con timestamp posterior a la última aplicada; los respaldos de esquema y datos del entorno de pruebas se guardan fuera de Git en `.local-backups/`. El volcado de datos advierte sobre una referencia circular del ledger; la restauración completa requiere procedimiento probado antes de uso productivo. Sin dependencias nuevas.

## 2026-10-26 · ADR-023 Fotos del catálogo y disponibilidad explicable
- La foto es opcional, vive en un bucket público `product-photos` con límite de 2 MB y tipos JPEG/PNG/WebP. Solo owner/admin puede subir o retirar objetos en la ruta empresa/producto mediante RLS de Storage; la ruta activa se cambia por RPC con verificación de empresa. Se sirven miniaturas sin proxy de optimización; la CSP permite únicamente el origen Supabase configurado. No se usa una URL arbitraria ni se agregan dependencias.

## 2026-10-27 · ADR-024 Unidad corregible y cuenta suspendida por el cliente
- El cambio de unidad de un insumo es explícito: conversión compatible de cantidades y recetas o corrección de etiqueta sin recálculo. La RPC bloquea sucursales y recetas para serializar con caja y registra `stock_unit_changes` append-only. No se reescriben movimientos previos. `caja` es una unidad canónica adicional.
- Los movimientos nuevos tienen `unit_at_event`; los anteriores se interpretan mediante el primer cambio de unidad. La migración final está probada en PGlite y su aplicación en Supabase de pruebas se confirmó el 27 de octubre de 2026. El recorrido autenticado de un cambio real sigue pendiente de prueba manual.
- La desactivación la inicia el cliente, bloquea su tarjeta y conserva el saldo. Owner/admin ve el motivo libre, sin incluirlo en auditoría; se borra al reactivar o eliminar. Reactivar exige acceso verificado y nueva aceptación de privacidad. Eliminar anonimiza contacto, nombre y motivo libre y desvincula Auth; conserva solo la categoría del motivo y el ledger sin PII. Ningún empleado puede reactivar la tarjeta en nombre del cliente.
- La política de fotos usa `private.has_role` en Storage porque `private.is_admin` no está concedida al rol `authenticated`; no se amplían grants ni políticas sobre otros buckets. Aplicada en el Supabase de pruebas, pendiente prueba de subida con owner real.
- Una prueba de Storage con owner/AAL2 detectó que la subconsulta de la política resolvía `name` como `products.name`, no como la ruta de `storage.objects`. Una migración nueva corrige las tres políticas a `storage.foldername(storage.objects.name)`. La migración de diseño de tarjeta recibió la misma corrección para los logos. El alta de producto acepta foto opcional y distingue guardado parcial de producto/foto; no se elimina ni duplica el producto ante un fallo de Storage. El propietario informó que aplicó ambas migraciones al Supabase de pruebas el 27 de octubre de 2026; la subida real de logo y foto sigue pendiente de comprobación.
- `pos_catalog` devuelve la disponibilidad calculada en PostgreSQL y los nombres/cantidades de ingredientes faltantes. La interfaz nunca decide si una venta es válida; `record_pos_sale` vuelve a validarla atómicamente. Productos sin receta quedan claramente diferenciados.
- El límite global de Server Actions sube a 3 MB para aceptar fotos de 2 MB más el sobrecosto del formulario. El servidor verifica tamaño, MIME y firma de archivo; se rechazan SVG y otros formatos activos. Las fotos son contenido público y no deben contener PII.

## 2026-10-27 · ADR-025 Diseño de tarjeta y cobro presencial
- La identidad de tarjeta se guarda una vez por empresa; las tarjetas existentes la leen en cada visita sin cambiar saldos ni historial. Colores y ruta de logo se actualizan solo por RPC owner/admin con MFA. El logo se almacena en bucket público separado, limitado a 2 MB y JPG/PNG/WebP, con permisos de Storage por empresa. El formulario valida contraste mínimo de texto de 4.5:1. No se añadieron dependencias.
- El pago con tarjeta registrado manualmente en caja sigue significando cobro realizado en una terminal externa; no implica captura ni confirmación automática. Stripe Terminal se solicitó para el piloto de Puebla, pero México no figura en sus países compatibles. No se añadirá un flujo que aparente cobrar con ese proveedor. La integración presencial queda supeditada a elegir un proveedor compatible, sus credenciales, terminal y webhooks; una venta nunca se debe confirmar desde un retorno de navegador sin verificación del proveedor.

## 2026-10-27 · ADR-026 Landing pública, demostración y animación por giro
- `integration` se adelantó por fast-forward desde `feat/ui-landing` y el rediseño vive en `feat/loyalty-site-redesign`; `main` queda intacta hasta validar. La URL pública de marketing es `loyalty.iautomexa.com`.
- La portada y `/en` sobrescriben el `noindex` raíz con metadatos indexables, canonical absoluto, hreflang y sitemap limitado a esas dos páginas. La consola, la tarjeta del cliente y el piloto conservan `noindex`. JSON-LD describe a iautomexa, el software y la página sin inventar precios, testimonios ni resultados de uso; GEO se apoya en contenido claro y verificable, no en trucos de marcado.
- La demo pública es una simulación en memoria del navegador: no requiere cuenta, no escribe en Supabase y no registra cobros. Sus datos se rotulan como ficticios. El CTA comercial sigue llevando al contacto de iautomexa.
- Se añadió `gsap` con ScrollTrigger para la secuencia de tarjetas por giro solicitada. Su carga es diferida; el contenido está en HTML desde el servidor, y si falla JavaScript, en móvil o con movimiento reducido, las tarjetas permanecen navegables mediante desplazamiento horizontal. La animación se desmonta al salir del componente para evitar triggers duplicados.

## 2026-10-27 · ADR-027 Experiencia web premium de Loyalty
- La web comercial `/` y `/en` conserva azul Loyalty, tipografía Plus Jakarta Sans y marca iautomexa, pero usa una composición editorial con la tarjeta como exhibición horizontal en el flujo del documento. No se modifica el tema independiente del piloto Café Nómada ni la lógica de autenticación, caja o fidelidad.
- Se agregó `@gsap/react` para usar `useGSAP()` con scope y limpieza automática en islas cliente de movimiento y galería. El contenido comercial pasa a un Server Component y permanece visible en HTML sin JavaScript. GSAP es mejora progresiva; el movimiento reducido desactiva entradas y efectos de scroll. La galería mantiene desplazamiento horizontal sin animación en móvil y reduce la distancia del pin en escritorio.
- El acceso público del personal, 404 y error genérico usan la misma dirección de arte sin tocar autenticación. Se quitó de la portada comercial el enlace al borrador de privacidad de Café Nómada: no representa un aviso de privacidad B2B de iautomexa; debe prepararse el aviso comercial correspondiente antes de enlazarlo.

## 2026-10-30 · ADR-028 Primer corte multiempresa
- La selección del negocio del personal se guarda en `loyalty_business` y se contrasta en cada petición con `get_staff_context()`. Si hay varias membresías no se escoge silenciosamente la primera; al cambiar se borra la preferencia de sucursal. La sucursal sigue validándose contra la membresía activa. El nombre heredado `cn_sucursal` se conserva para no romper sesiones existentes.
- El propietario puede crear hasta tres negocios **DEMO** propios, con correo verificado y TOTP confirmado en sesión `aal2`. Una RPC transaccional crea empresa, sucursal, owner, campaña/versionado y producto ficticio; no hay políticas RLS de escritura directa. La operación está limitada por usuario y serializada para no saltar el máximo con solicitudes simultáneas. No equivale al alta pública ni a facturación SaaS.
- La tarjeta del cliente se resuelve por `/c/[slug]`; `/tarjeta` y `/tarjeta/acceso` siguen siendo alias del piloto. Las acciones reciben el slug validado y la base vuelve a comprobar la pertenencia. El borrado de una tarjeta no elimina el usuario de Auth cuando conserva tarjetas activas de otras empresas.
- Se cerró la lectura RLS de productos activos a otras empresas. Se agregaron pruebas de dos negocios para membresías, catálogo y dos tarjetas de una misma persona. Ninguna migración se aplica automáticamente al proyecto compartido.
- El alta pública de clientes para los nuevos negocios está cerrada por defecto porque solo existe un borrador de aviso de privacidad para Café Nómada. `ENABLE_MULTI_BUSINESS_ENROLLMENT=true` es una opción de prueba controlada, no un ajuste para producción; antes de activarla hacen falta avisos y consentimiento por negocio y revisión legal. No hay nuevas dependencias. *(Sustituido por ADR-033: la variable ya no existe; el alta la decide `businesses.customer_enrollment_open` en la base.)*

## 2026-12-18 · ADR-030 Actualización de seguridad de Next 16.5.3
- `next` y `eslint-config-next` pasan de 16.4.2 a 16.5.3, con versión fija (H-01). 16.5.2 corrige los avisos del 15/12/2026: altos GHSA-4f2j-f7g9-g3gf (credenciales vía cadenas de redirección de Server Actions), GHSA-rq6j-fh97-5944 (`distDir` inseguro expone llaves de cifrado de Server Actions), GHSA-88fg-wmqf-r2vf (DoS en HEAD de Route Handlers con streaming), GHSA-8887-pcm3-cj28 y GHSA-7v27-pfr2-q832 (DoS en optimización de imágenes); moderados GHSA-v7pf-f7p7-pj9g (XSS por prefetch entre orígenes), GHSA-v3w4-h9c5-whmh (evasión de autorización en proxy con parámetros duplicados) y GHSA-ccxq-p9j9-rxm5 (Turbopack, no aplica con `--webpack`). También quedan corregidos los 7 moderados que reportaba `npm audit` para `next` 16.0.0–16.4.4 (caché `use cache`, SVG en optimización de imágenes, cookie HttpOnly en Edge, inyección de respuesta entre clientes).
- Next 16.5.3 agrega como dependencia directa `@next/safe-image-optimization` (paquete oficial del alcance `@next`, binarios opcionales por plataforma). No es una dependencia nuestra; no se activa `experimental.imgOptSafeMode`. Las notas de versión de 16.5.0–16.5.3 y el anuncio de 16.5 no listan cambios incompatibles para `proxy.ts`, Server Actions, `images` ni el build con webpack; sí cambia que `next build` falla de inmediato con `NODE_ENV=development`.
- Aviso a futuro: Next.js anunció que la versión 17 quitará el soporte de webpack (16 tendrá soporte extendido). El build usa `next build --webpack`; migrar a Turbopack queda como tarea aparte.
- `npm audit fix` sin `--force` (H-24) actualizó dentro de sus rangos declarados: `vite` 8.3.5→8.4.4 (crítica, RCE del servidor de desarrollo expuesto), `cross-spawn` 7.0.6→7.1.2 (crítica), `typescript-eslint` 8.72.0→8.76.0, `minimatch` 10.2.6→11.0.18 (el que exige `@typescript-eslint/typescript-estree` 8.76), `semver` 6.3.1→6.3.2 y 7.8.5→7.8.6. Paquetes nuevos en el lockfile, todos transitivos y explicados por sus padres: `@isaacs/nonrecursive-glob-match` (minimatch 11), `napi-windows-process-start-time` (opcional de vite en Windows) y `@rolldown/binding-wasm32-wasi` (binario opcional de rolldown). No se agregaron dependencias directas.
- Resultado: `npm audit` pasó de 11 vulnerabilidades (2 críticas, 9 moderadas) a 0. Persiste el aviso de `npm ci` sobre el script de instalación no aprobado de `unrs-resolver` (transitivo de `eslint-config-next`); no se aprobó.
- Verificación: `npm run check` y `npm run build --webpack` en verde con 16.5.3; en `main` (16.4.2) el build termina con `SecurityFatalError` y código 1. Las e2e sin Supabase configurado fallan en 14 casos porque `/tarjeta/acceso` y `/entrar` no muestran formularios en ese estado y esas pruebas no se omiten; es igual en cualquier versión. Con valores ficticios no vacíos hacia `127.0.0.1:9` solo fallan las pruebas que necesitan Supabase real y `customer-access.spec.ts:25`, que es inestable por carrera de hidratación: falló en 6 de 10 corridas en `main` y en 5 de 10 con 16.5.3. `landing.spec.ts:60` falló 1 de 20 veces con 16.5.3 y 0 de 10 en `main`; la diferencia no es concluyente. Corregir esas pruebas queda pendiente.

## 2026-12-18 · ADR-031 Integración continua en GitHub Actions
- `.github/workflows/ci.yml` corre en cada PR y en cada push a `main`, con tres jobs independientes: check + build + e2e (Node 22, `CI=true`), `npm audit --audit-level=high` y gitleaks sobre todo el historial. Cada job tiene su propio tiempo límite. Detalle y protección de rama en `docs/ci.md` (resuelve H-10 y la parte de `.gitignore` de H-30).
- La CI no usa secretos ni se conecta a ningún Supabase, porque los datos de Café Nómada son reales. Las e2e que requieren Supabase se omiten por falta de variables. Para cubrirlas hará falta Supabase local (H-23), nunca el proyecto real. Las e2e daban por hecho que existía `.env.local`, y sin él fallaban 14. Ahora `tests/e2e/env.ts` distingue los dos casos: sin Supabase se prueba el estado "no configurado" y se omiten las tres pruebas de validación del formulario. Además se corrigió un localizador ambiguo de `landing.spec.ts`, que también encontraba el anunciador de rutas de Next.
- `npm audit` bloquea a propósito, incluso por dependencias de desarrollo, y puede quedar en rojo hasta fusionar la actualización de Next (H-01, H-24). No se baja el umbral para que pase.
- Las Actions se fijan por SHA completo de commit (una etiqueta se puede mover y un SHA no): `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0 y `actions/upload-artifact` v7.0.2. Las tres son oficiales de GitHub, así que no se usa ninguna Action de terceros. Permisos `contents: read` y `persist-credentials: false`.
- Para gitleaks no se usa `gitleaks/gitleaks-action`, que es de terceros y pide licencia en cuentas de organización. Se descarga el binario oficial 8.30.1 desde su release y se verifica su SHA-256 antes de ejecutarlo; versión y checksum quedan fijos en el workflow. No es una dependencia de npm. Se sube de versión a mano actualizando ambos valores.
- `.gitignore` ahora excluye `*.zip`, `*.sql.gz`, `*.dump` y `*-data.sql` (salvo los de `supabase/`), para evitar subir por accidente archivos comprimidos o volcados con PII.
- La protección de rama de `main` no se configura desde el repositorio: la aplica Israel en GitHub siguiendo `docs/ci.md`.

## 2026-12-18 · ADR-032 Verificación en dos pasos obligatoria para owner y admin
- **Aprobado por Israel el 18/12/2026:** owner y admin necesitan `aal2` también para operar barra y caja. Manager y barista siguen operando sin segundo factor (N2).
- Cierra H-02 de la auditoría de diciembre (y la parte de texto de H-31). Sustituye la regla de ADR-018: `private.mfa_satisfied()` ahora exige **siempre** una sesión `aal2` **y** un factor TOTP verificado (`20261218100000_mfa_obligatoria.sql`). Mismo nombre, firma, `security definer`, `search_path = ''` y sin `execute` para los roles de la app.
- Alcance en la base: `staff_role_in` (y por ello `has_role`, `is_admin`) trata a owner/admin sin segundo paso como si no tuvieran rol. Eso cubre todas las RPC administrativas, las políticas RLS de lectura de administración, las de Storage (fotos y logotipos) y la lectura del catálogo. `create_demo_business` ya pedía `aal2` + factor y no cambia.
- Barra y caja: se mantiene N2 para **manager y barista** (operan con `aal1`, sin factor). Para **owner y admin** se decide exigir `aal2` también en `can_operate_branch` (barra, caja, catálogo de caja). Motivos: su contraseña abre todas las sucursales; con la inscripción obligatoria todos tendrán factor, así que el costo es un código por inicio de sesión; y evita un estado a medias en el que la barra funcionaba pero el catálogo de barra (`staff_catalog`, vía `staff_role_in`) no.
- `get_staff_context()` agrega `mfa_enrolled` para que la UI distinga entre inscribir el factor o solo confirmar el código; `mfa_pending` ahora es verdadero para todo owner/admin sin `aal2`.
- App: `requireStaff()` redirige a owner/admin con `mfa_pending` a `/cuenta/verificacion?siguiente=<ruta>` (la ruta la fija `proxy.ts` en `x-ruta-actual` y se valida con `safeNextPath`). Sin factor se reutiliza `MfaSetup` para inscribirlo (al confirmar, Supabase deja la sesión en `aal2`); con factor se pide el código con `MfaChallenge`. Solo `/cuenta` y la propia verificación se pueden abrir sin el segundo paso, para cambiar de negocio o cerrar sesión. Nadie queda bloqueado.
- Riesgo aceptado: la inscripción en el primer ingreso permite que quien ya tenga la contraseña de una cuenta sin factor inscriba el suyo. Mitigación operativa: inscribir el TOTP de cada owner/admin real antes de aplicar la migración (`docs/despliegue.md`). Pendiente: procedimiento auditado de recuperación si se pierde el teléfono.
- Pruebas: `tests/db/mfa.test.ts`. El arnés crea owner/admin con factor verificado y sesión `aal2` por omisión (el estado normal tras este cambio); `createStaff(role, { mfa: false })` crea uno sin factor. No hay dependencias nuevas.

## 2026-12-18 · ADR-033 Alta de clientes por negocio en la base, IP de confianza y CAPTCHA obligatorios en producción
Atiende los hallazgos H-07 (parte técnica), H-19 y H-20 de la auditoría del 18/12/2026.

- **Alta por negocio (H-07).** El cierre del registro vivía solo en la app (una excepción por slug o `ENABLE_MULTI_BUSINESS_ENROLLMENT`), y las RPC de alta se podían llamar directo con la llave publicable. Ahora lo decide `businesses.customer_enrollment_open boolean not null default false` (migración `20261218110000_alta_clientes_por_negocio.sql`). `enroll_customer` (y por tanto `enroll_customer_with_birthday`, que la llama) y `reactivate_my_customer_account` responden `{ok:false, code:'enrollment_closed'}` si está cerrado. El rechazo no se audita para que nadie pueda llenar `audit_log` llamando a un negocio cerrado.
  - La migración no abre ningún negocio: los existentes y los nuevos quedan con el alta cerrada (ajustado en ADR-036, antes de aplicarla). Ninguna otra columna cambia.
  - Abrir el alta de otro negocio es una decisión legal (aviso de privacidad propio), no un ajuste de la consola: solo `service_role` o una migración pueden cambiar la columna. `anon` y `authenticated` no tienen `insert/update/delete` sobre `businesses` (se revoca otra vez de forma explícita).
  - `ENABLE_MULTI_BUSINESS_ENROLLMENT` se eliminó. `getCustomerBusiness` lee la columna solo para mostrar el formulario o el aviso de registro cerrado; no hay excepciones por slug y la RPC sigue decidiendo.
  - Pendiente (H-07, parte legal): aprobar el aviso de cada negocio. Su página existe desde ADR-036 como borrador.
- **IP de confianza (H-19).** `TRUSTED_IP_HEADER` se valida con zod (`src/lib/env.ts`, nombre de cabecera en minúsculas, dígitos y guiones). En **producción estricta** (`NODE_ENV=production` sin `CI` ni `E2E`), `checkStaffCodeAction` rechaza la solicitud con un mensaje genérico si la variable no está definida o la cabecera no llega o no parece una IP. Ya no usa el cubo compartido `desconocido`, que convertía el límite por dispositivo en uno global. En desarrollo, CI y e2e (Playwright arranca el servidor con `E2E=true`) se conserva el comportamiento anterior. Se eligió fallar por solicitud y no impedir el arranque: un error de configuración no tumba la tarjeta de los clientes, solo el envío de códigos al personal.
- **CAPTCHA obligatorio (H-20).** `REQUIRE_CAPTCHA=true` es una variable explícita del despliegue de producción. Con ella, `next build` (en `next.config.mjs`) y el arranque del servidor (`src/instrumentation.ts`) fallan si el build no trae `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. Se comprueba en los dos momentos porque la Site Key se incrusta al compilar y `REQUIRE_CAPTCHA` puede definirse solo en tiempo de ejecución. Un valor distinto de `true`/`false` también falla, para que un error de escritura no desactive la exigencia en silencio. Se prefirió una variable explícita a deducirlo de `NODE_ENV` porque e2e y CI compilan en modo producción sin CAPTCHA real.
  - El control real es el CAPTCHA configurado en **Supabase Auth**: valida el token en cada `signInWithOtp`/`signInWithPassword`. `checkStaffCodeAction` es experiencia de uso (evita mandar códigos a quien no es del personal), no una barrera: con la llave publicable se puede llamar a Supabase Auth directo.
- Pruebas: `tests/db/enrollment-closed.test.ts` (RPC directas con negocio cerrado y abierto, columna inmodificable, y aplicación de la migración sobre filas existentes), `src/lib/security/deployment.test.ts`, `src/actions/staff-login.test.ts` y `tests/deploy-config.test.ts`. No hay dependencias nuevas.

## 2026-12-22 · ADR-035 El producto es solo lealtad: se retiran caja, inventario y finanzas
- **Decidido por Israel el 22/12/2026:** Loyalty queda como software de lealtad genérico para cualquier negocio. Caja, ventas, inventario, recetas, gastos, ventas importadas y calculadora de precios nacieron para la cafetería de demostración y se eliminan del código de la app. Sustituye a ADR-016 y ADR-021, y las partes de caja e inventario de ADR-022, ADR-023 y ADR-024. `docs/caja-inventario.md` queda solo como referencia histórica.
- Se eliminan las rutas `/caja`, `/negocio/ventas`, `/negocio/inventario` y `/negocio/finanzas` (responden 404 a quien tiene sesión), con sus acciones, dominio y pruebas, el generador ESC/POS y las gráficas, que solo usaban esas pantallas. También la precarga del ticket en `/barra`: solo la escribía la caja. El folio y los productos se capturan a mano, como ya se podía.
- Se conservan sellos, canjes, programa, clientes, movimientos, equipo, Wallet, MFA y el catálogo (nombre, medida, categoría, foto, precio y si suma sello), incluida su importación desde Excel; por eso sigue `read-excel-file`.
- `/inicio` y `/negocio` muestran solo lealtad con `business_summary`, `list_ledger` y las tarjetas activas. Desaparece el selector de periodo: `business_summary` cuenta hoy y los últimos 7 días.
- **Costo del catálogo:** ya no se captura ni se muestra, pero `upsert_product_variant` y `bulk_upsert_product_variants` reemplazan `cost_cents` en cada guardado. Las acciones leen el costo vigente con `admin_catalog` y lo reenvían (`src/domain/imports/catalog-costs.ts`); si no pueden leerlo, no guardan. Así editar un producto no borra un dato existente.
- **Base de datos:** `20261222120000_retirar_modulos_cafeteria.sql` solo revoca `execute` de 19 RPC a `public`, `anon` y `authenticated`. No borra tablas, columnas, funciones ni datos. Ninguna RPC de lealtad ni de catálogo las llama. Borrar el esquema sería otra decisión, con respaldo previo.
- **Orden de despliegue:** respaldo; migraciones hasta `20261222110000` (la app lee sus columnas); app; y al final `20261222120000`. Al revés, la versión anterior de la app fallaría en caja, inventario, finanzas y el resumen. Para revertir basta una migración nueva que devuelva el `grant` a `authenticated`.
- Pruebas: `tests/db/modulos-retirados.test.ts` comprueba que cada RPC retirada niega el permiso a un owner con `aal2` y a `anon`, y que sello, canje, catálogo y resumen siguen funcionando. No hay dependencias nuevas.

## 2026-12-22 · ADR-036 La marca de cada negocio sale de la base; se retira el sitio de demostración
- **Decisión de Israel (22/12/2026):** Café Nómada era solo un demo. El producto debe quedar listo para cada cliente cambiando nombre, colores y textos, sin tocar código.
- **Rutas.** Todos los negocios usan `/c/[slug]`, `/c/[slug]/tarjeta`, `/c/[slug]/tarjeta/acceso` y `/c/[slug]/privacidad`. Se eliminan `src/app/c/cafe-nomada`, `PILOT_BUSINESS_SLUG`, `NEXT_PUBLIC_BUSINESS_SLUG` y toda excepción por slug. Slug inválido o inexistente: 404. Un fallo de la base **no** es un 404: se muestra la página de error. Sin Supabase configurado, la página enseña un tema neutro y dice “Integración no configurada”.
- **`/tarjeta` sin negocio** se conserva para enlaces y pases anteriores: con sesión lleva a la única tarjeta o lista las que haya (lee `customers` propios por RLS, filtrado por `auth_user_id`); sin sesión pide abrir el enlace o QR del negocio. `/tarjeta/acceso` redirige ahí.
- **Columnas nuevas** en `businesses` (`20261222110000_marca_por_negocio.sql`): título, descripción, botón, condiciones y responsable, domicilio y correo de privacidad. Texto plano con límites y sin `<`, `>` ni caracteres de control; `NULL` = sin configurar. Colores y logotipo ya existían y no se duplican. Se guardan solo con `set_business_brand` (owner/admin con `aal2` vía `private.staff_role_in`); la auditoría registra qué campos cambiaron, no su contenido. Se editan en `/negocio/marca`, con la misma vista que la página pública.
- **Contraste.** La base ya exige 4.5:1 entre texto y fondo; por eso el texto de la tarjeta dejó de atenuarse con opacidad. Sobre el color de acento (que solo garantiza 3:1 con el fondo) se usa blanco o negro, lo que más contraste: siempre ≥ 4.5:1.
- **Wallet.** `wallet_card_snapshot` agrega programa, color y logotipo; la clase de Google se vuelve a enviar cuando cambia su contenido y el enlace abre la tarjeta del negocio.
- **Privacidad.** `/privacidad` es la página general de la plataforma. El aviso del negocio muestra sus datos y dice cuáles faltan. Ambos siguen marcados como borrador pendiente de abogado. `PRIVACY_VERSION` pasa a `2026-12-22`.
- **Seed** neutro (`negocio-ejemplo`). El catálogo ficticio que usan las pruebas pasó a `tests/db/fixtures/catalogo.sql`.
- **Tema visual.** La paleta base deja de ser café y es la misma de la consola. Los nombres de los tokens (`tabaco`, `crema`…) se conservan para no reescribir todas las pantallas. Se retiran la tipografía Fraunces y el logotipo del demo.
- **Vocabulario.** El rol `barista` se muestra como “Personal”; en la base no se renombra.
- La portada vende solo tarjetas de sellos, para cualquier giro. No hay dependencias nuevas. Qué falta: `docs/personalizar-negocio.md`.

## 2026-12-30 · ADR-037 Las imágenes se rehacen en el servidor y solo el servidor escribe en Storage
Atiende el hallazgo H-14. Sustituye la parte de subida de ADR-023 y ADR-025: owner/admin ya no escribe en Storage con su sesión.

- **Problema.** La app validaba los bytes, pero las políticas RLS de `storage.objects` dejaban que un owner/admin subiera directo a Storage y se saltara esa validación. Además se guardaba el archivo original, con sus metadatos (EXIF, GPS) y cualquier dato añadido.
- **Imagen rehecha** (`src/lib/images/sanitize.ts`). Se comprueban 2 MB, la firma real (lista cerrada: JPEG, PNG y WebP), que el tipo declarado coincida, que no sea animada y un máximo de 25 megapíxeles. Después se decodifica, se aplica la orientación EXIF y se codifica un archivo nuevo sin metadatos. El original no se guarda.
  - Logotipo: PNG de 660×660 px, contenido y con transparencia, el tamaño mínimo y la proporción 1:1 que pide Google Wallet. Un logotipo menor se amplía. No se agrega margen: Google lo recorta en círculo, así que uno que llegue a las esquinas puede perderlas.
  - Foto: WebP, máximo 1200 px por lado, calidad 82, sin ampliar.
  - `failOn: "warning"` es el nivel que la documentación de sharp recomienda para entrada no confiable. `limitInputPixels` baja de 268 a 25 megapíxeles: cabe una foto de 24 MP. sharp lee un solo cuadro por omisión; los WebP animados se detectan por `pages` y los PNG animados por su bloque `acTL`, que sharp no informa. Hay un tiempo límite de 15 s por imagen.
  - Un JPEG de celular con imágenes secundarias (retrato, HDR) se acepta y conserva solo la principal.
- **Dependencia `sharp`** (`^0.35.6`, la versión que ya estaba en el lockfile). Next la instala como dependencia opcional; se declara porque ahora la app la usa y no debe depender de lo que Next decida. No entra ningún paquete nuevo. Licencia Apache-2.0; los binarios incluyen libvips, LGPL-3.0-or-later, enlazada de forma dinámica. Mantenimiento: un responsable principal (Lovell Fuller), versión 0.35.6 vigente en npm el 30/12/2026. Alternativas descartadas: decodificar en JavaScript puro (más lento y varios paquetes) y limpiar metadatos sin recodificar (no elimina políglotas). Riesgo: es código nativo que procesa datos no confiables, así que hay que atender sus avisos de seguridad.
  - Se importa al usarse. Si el hosting no tiene un binario compatible, solo fallan las subidas, con un mensaje claro.
- **Escritura en Storage** (`src/lib/images/storage.ts`). Sube y borra con `service_role`, después de verificar con la sesión del usuario el rol, el segundo paso (`mfa_pending`) y que el producto sea del negocio. El servidor genera la ruta y solo borra dentro de ese negocio o producto. Sin `SUPABASE_SECRET_KEY` responde un error; no existe vía alterna con la sesión. Las rutas se siguen guardando por RPC con la sesión del usuario, que vuelve a validar permisos. Si la RPC falla se borra el objeto nuevo; el anterior se borra solo después de guardar.
- **Base** (`20261231100000_storage_solo_servidor.sql`). Quita las políticas de escritura de `business-logos` y `product-photos` y agrega tres políticas **restrictivas** para `anon` y `authenticated`: el cierre se mantiene aunque alguien cree después una política amplia. Se conservan las políticas de lectura y los buckets públicos. `allowed_mime_types` queda en PNG para logotipos y WebP para fotos; solo se revisa al subir, así que los objetos anteriores se siguen sirviendo.
  - Las RPC exigen para una ruta nueva el negocio (y producto) correcto, UUID v4 y la extensión de salida. La ruta ya guardada se acepta aunque sea `.jpg`, porque cambiar los colores la reenvía.
- **`npm audit`:** `main` ya traía un aviso moderado nuevo de `minimatch` 11.0.18 (GHSA-p9q2-3w37-w9wr), que solo usa el linter. `npm audit fix` sin `--force` lo subió a 11.0.31, junto con su dependencia `@isaacs/nonrecursive-glob-match` 1.1.9→1.1.14. Resultado: 0.
- **Orden de despliegue:** primero la app y luego la migración. La app nueva funciona con las políticas anteriores; la app anterior no puede subir ni borrar con las nuevas. El hueco queda cerrado al aplicar la migración, no al publicar la app.
- **Límite conocido:** las imágenes subidas antes no se rehacen. Para quitar sus metadatos hay que volver a subirlas.
- Pruebas: `src/lib/images/sanitize.test.ts`, `src/actions/image-upload.test.ts` y `tests/db/storage.test.ts`.

## 2026-12-31 · ADR-038 Panel de plataforma para poner en marcha negocios sin SQL
- **Problema.** Crear un negocio real, invitar a su dueño, abrir su registro o cambiar su enlace exigía SQL. Israel (iautomexa) necesita hacerlo desde la app sin entrar a los datos de cada negocio.
- **Identidad.** `private.platform_admins` (`20261231110000_panel_plataforma.sql`), sin permisos para ningún rol de la app; se llena solo por SQL. Se descartó un rol en `staff_members` (lo volvería miembro y RLS le abriría los clientes) y un dato en `user_metadata` (lo edita el usuario) o el correo (cambia de dueño). `private.is_platform_admin()` reutiliza `private.mfa_satisfied()`: `aal2` y factor verificado.
- **Alcance.** Nueve RPC `security definer` con `search_path = ''`, solo para `authenticated`, con límite de uso y auditoría. Devuelven conteos, nunca clientes, tarjetas, movimientos ni personal. No se cambió ninguna política RLS.
- **Dueño.** Se reutilizan `staff_invitations` y `claim_staff_invitations`. `invite_staff` no cambia: el admin de un negocio sigue sin poder invitar owners. El panel solo gestiona la invitación mientras no hay dueño activo, y no permite invitar a un administrador de plataforma. «Reenviar» es revocar y crear otra: la app no manda el correo, y la pantalla lo dice.
- **Registro.** Sustituye la parte de ADR-033 que lo dejaba solo en SQL. Abrir exige responsable, domicilio y correo de privacidad, y una confirmación explícita de revisión por un abogado, que queda en `audit_log`. Cerrar no pide nada más.
- **Enlace.** Cambia solo sin tarjetas (de cualquier estado). No hay redirección desde el enlace anterior.
- **App.** `requirePlatformAdmin()` protege el layout, cada página y cada acción: sin sesión, al acceso; quien no administra, 404; sin segundo paso, a `/plataforma/verificacion`, que reutiliza `MfaSetup` y `MfaChallenge`. Esa ruta existe porque `/cuenta/verificacion` exige ser personal. `/entrar`, `/sin-acceso` y `requireStaff()` llevan al panel a un administrador sin membresía. Si `get_platform_context` falla, el personal entra igual y el panel muestra un error.
- **Invitaciones a quien ya es personal.** Antes solo se reclamaban sin ninguna membresía; `get_staff_context()` avisa ahora si hay una pendiente.
- **QR.** `qrcode` (ya instalado) genera en el servidor SVG y PNG de 1200 px con corrección Q y margen de 4 módulos, en negro sobre blanco. Contiene solo el enlace público. Lo comparten el panel y `/negocio/marca`, con un cartel para imprimir.
- **Orden de despliegue:** primero la migración y después la app; luego nombrar al administrador (`docs/seguridad.md`). La versión anterior de la app funciona con la migración aplicada.
- No hay cobros ni planes, y el panel no los menciona. No hay dependencias nuevas.

## 2026-12-30 · ADR-039 Permisos de lectura por conjunto y fin de la lista pública de negocios
Atiende los hallazgos B2, A4 y M1 de la auditoría del 30/12/2026.

- **Problema.** Las políticas RLS llamaban `private.has_role(business_id, …)` u `owns_card(id)` en cada fila: abrir `/negocio/clientes` con 10 000 tarjetas tardaba 11 s y `/negocio` mostraba un error. Además `businesses` tenía una política `using (true)`: cualquiera podía descargar la cartera completa de clientes de la plataforma.
- **Políticas por conjunto** (`20270101100000_rls_por_conjunto.sql`). Se compara la columna con un arreglo que PostgreSQL calcula una vez por consulta: `business_id = any (array(select private.staff_business_ids(…)))`. Es el patrón que recomienda Supabase. Se eligió `any (array(…))` y no `in (select …)` porque, dentro de un `or`, solo el primero puede usar índices.
  - Cuatro funciones en `private` devuelven solo identificadores de quien consulta y no aceptan a otra persona como argumento: `staff_business_ids(roles)`, `operable_branch_ids(roles)`, `customer_business_ids(solo_activos)` y `active_customer_ids()`. Copian las reglas de `staff_role_in`, `can_operate_branch` y `owns_card`: **si cambia una regla, hay que cambiar ambas**. Las funciones por fila siguen porque las usan las RPC.
  - Son `security definer`: leen `staff_members` y `customers` sin pasar por su RLS, así que las políticas de esas tablas pueden usarlas sin recursión.
  - `purchase_items` no tiene columna de negocio; sigue consultando su compra por llave primaria, ya sin funciones por fila.
- **Permisos iguales, salvo dos tablas.** `businesses` y `branches` ahora solo las lee el personal del negocio y sus clientes. Un owner/admin sin segundo paso tampoco las lee: la base lo trata como si no tuviera rol (ADR-032); su nombre de negocio le llega por `get_staff_context`.
- **Página pública.** `get_public_business(slug)` devuelve un negocio por enlace exacto con las 13 columnas que muestra la página, sin identificador ni fecha de alta. Es la **única** función que ejecuta `anon`, y `anon` ya no lee ninguna tabla. Quien adivine un enlace puede abrirlo: es público por diseño; lo que se impide es listar.
- **Lista de plataforma.** `platform_list_businesses` elige primero la página y luego cuenta. Misma respuesta.
- **Índices**, solo los que usó `EXPLAIN` y mejoraron una consulta de la app: `loyalty_cards(business_id)`, `customers(business_id, status)` y `customers(auth_user_id)`. Descartados: con `created_at` (el plan no lo aprovecha y ocupa seis veces más), `staff_members(user_id)` (no se usó con 300 negocios) y `purchases(branch_id)` (la app no lee esa tabla directamente).
- **Medidas** en Supabase local (PostgreSQL 17) con 300 negocios, 100 000 tarjetas y 280 000 movimientos; el negocio medido tiene 10 000 tarjetas y 100 000 movimientos:

| Consulta | Antes | Después |
|---|---:|---:|
| Dueño: contar tarjetas | 1 474 ms | 1.5 ms |
| Dueño: contar clientes | 1 193 ms | 1.3 ms |
| Dueño: contar movimientos | 12 979 ms | 14 ms |
| Cliente: tarjetas sin filtro | 6 668 ms | 0.4 ms |
| Cliente: movimientos sin filtro | 23 842 ms | 0.7 ms |
| Plataforma: última página | 2 794 ms | 10 ms |
| Página `/negocio` | 8.1 s, con error | 0.5 s |
| Página `/negocio/clientes` | 11.6 s | 0.5 s |

- **Orden de despliegue:** app y después migración (`docs/despliegue.md`). La app nueva lee la tabla como antes si la función todavía no existe; ese puente se quita cuando la migración esté en todos los entornos.
- Pruebas: `tests/db/rls-por-conjunto.test.ts` compara fila por fila lo que ven 19 tipos de persona antes y después en todas las tablas legibles, fija la matriz esperada y revisa con `EXPLAIN` que ninguna política vuelva a llamar funciones por fila. También `src/lib/customer/business.test.ts`. No hay dependencias nuevas.

## 2026-12-30 · ADR-040 Sellos reales, recompensas ganadas y sondeo moderado
Atiende los hallazgos A1, A2 y A3 de la auditoría SaaS. Sustituye el sondeo descrito en el flujo de barra (cada 3 s sin espaciar).

- **Problemas.** Con el QR en pantalla, la tarjeta hacía 60 peticiones por minuto. La barra anunciaba siempre un sello, fuera cual fuera la regla. Si el negocio cambiaba la recompensa, cliente, personal y Wallet veían la nueva aunque la tarjeta tuviera otra ya ganada.
- **Sondeo** (`src/domain/customer/card-polling.ts`). Cada 3 s; si pasan 30 s sin cambios, cada 5 s. Tras el escaneo se mantiene en 3 s, porque el resultado es inminente, hasta que vence el apartado (5 min). Cero con la pestaña oculta o el QR vencido. Al volver hace una consulta inmediata, incluso con el QR vencido, para no perder un sello dado con el teléfono bloqueado. Nunca hay dos a la vez; el tope de 20 en cualquier ventana de 60 s se comparte entre pantallas y sobrevive a la renovación del QR. Ante errores espera 6, 12, 24 y 30 s, y una consulta colgada se corta a los 10 s.
- **Ruta ligera** (`POST /api/tarjeta/estado`) en lugar de una Server Action: no pasa por React ni hace cola con las demás acciones. Queda fuera del proxy, que repetía la verificación de sesión, así que cuesta una sola RPC. La autorización no cambia: `my_card_status` exige el JWT del dueño, y una tarjeta ajena responde igual que una inexistente. Es POST para no dejar la tarjeta ni el hash del código en los registros de URL. Se descartó Supabase Realtime: abriría el ledger o la tarjeta a suscripciones y agregaría conexiones permanentes.
- **Base** (`20270101110000_recompensas_y_sellos_visibles.sql`). Solo agrega campos; no cambia firmas, permisos, ledger ni idempotencia, y no toca `record_earn`, `redeem_reward` ni `issue_rewards`.
  - `private.pending_rewards()` contiene la consulta que ya usaba `next_available_reward()`, que ahora toma de ahí la primera. Lo que se lista y lo que se canjea salen de la misma definición y orden: la más antigua primero.
  - `staff_claim_card` agrega `pending_rewards`, `earn_preview` (resultado para 1, 2… productos elegibles) y `earn_limit`. En un canje, `reward_description` pasa a ser la recompensa que se va a descontar.
  - `get_my_card` agrega `pending_rewards`, la versión de la tarjeta y los datos de sellos por compra y máximo diario. `my_card_status` agrega `last_change`, `next_reward_description` y `stamps_required`, y su `last_event` ya no depende del azar cuando el sello y su recompensa comparten fecha. `wallet_card_snapshot` agrega `pending_rewards`.
- **La vista previa es informativa.** `earn_preview` repite la cuenta de `record_earn` e `issue_rewards`; decide `record_earn`. Una prueba compara lo anunciado con lo registrado para que no se separen. Si la regla cambia o la espera termina con la tarjeta apartada, vale el resultado. Por eso un límite alcanzado se avisa, pero no bloquea el botón.
- **Textos** en `src/domain/loyalty/stamps.ts` y `src/domain/customer/card-status.ts`. Una corrección o ajuste ya no se celebra como “¡Sello registrado!”. Se listan hasta 20 recompensas; si hay más, se dice cuántas.
- **Wallet** tenía el mismo error. El pase separa “Por canjear” (hasta tres, en orden) de “Tu próxima recompensa”. Los pases existentes se corrigen con su siguiente movimiento: publicar una regla no cambia la versión de la tarjeta y, por lo tanto, no dispara un envío.
- **Orden de despliegue:** primero la migración y después la app. La app anterior funciona con la migración aplicada. La app nueva sin la migración también abre, pero sin cantidades ni lista de recompensas.
- No hay dependencias nuevas. Productos y folio no cambian; se revisan en la etapa siguiente.

## 2026-12-30 · ADR-041 Sumar sellos sin catálogo, precios ni folio
El producto es solo sellos. Pedir folio y productos en cada visita era lo más lento de la barra y obligaba a cada negocio a mantener un catálogo.

- **Decisión del dueño.** El personal escanea, ve al cliente y cuántos sellos se sumarán, y confirma. **Se acepta perder la detección de un mismo ticket usado en dos tarjetas** (`duplicate_purchase`): la app ya no conoce el ticket. Quedan contra el abuso el código de un solo uso, la espera mínima, el máximo diario, el límite de uso por persona, la prohibición de sellarse a sí mismo y el actor de cada movimiento en la auditoría.
- **`add_stamp`** (`20270102100000_sello_simple.sql`) recibe sucursal, apartado, cantidad y llave. Conserva las garantías de `record_earn` salvo producto, precio y folio. La cantidad va de 1 a `stamps_per_purchase` de la regla vigente, y la base la valida. Diferencias a propósito:
  - Solo acepta el apartado del escaneo, ligado a la persona y la sucursal; no el código directo del cliente ni una tarjeta sin escanear.
  - El apartado se gasta solo si el sello se registra. Tras `too_soon` sirve el mismo mientras no venza (5 min).
  - Una llave repetida responde exactamente lo mismo, con los saldos de entonces. Con otra persona, sucursal, apartado o cantidad da `idempotency_conflict`. La huella guardada en `validation` es un SHA-256; no contiene el código.
  - La regla se lee una vez, con la tarjeta bloqueada: límites, recompensa y respuesta salen de la misma versión.
- **Candados.** Orden único: cliente, tarjeta, código. Las pruebas simultáneas mostraron un interbloqueo entre un sello o un canje y la baja de la cuenta; Postgres cancelaba una de las dos operaciones, sin dañar saldos. `add_stamp` y `redeem_reward` ya toman primero al cliente.
- **Historial.** `ledger_events_check` acepta un `earn` con compra, o con versión de la regla y persona que lo dio; y una `reward_issued` con tope en dinero, o con versión de la regla. No se modificó ninguna fila. No hay tablas nuevas.
- **Textos versionados.** `campaign_versions` agrega `stamp_conditions` («Qué compras suman sello») y `reward_conditions` («Condiciones de la recompensa»): texto plano de 3 a 280 caracteres. Van con la regla porque son parte de lo prometido: la recompensa ganada conserva las de su versión.
- **Tope en dinero.** Las reglas nuevas no lo piden. Las recompensas que ya lo tenían lo conservan y lo muestran como «Valor máximo».
- **Vista previa.** La barra anuncia el resultado; decide `add_stamp`. Si la regla cambió con la tarjeta apartada, `invalid_quantity` pide volver a escanear.
- **Red.** Ante una falla o 15 s sin respuesta, la barra conserva llave y cantidad y solo permite repetir la misma solicitud.
- **Programa completo** = recompensa propia y qué compras suman. Sustituye al paso «Productos» en `/inicio` y en `/plataforma`. El nombre visible es «Programa»; las tablas y RPC siguen diciendo `campaign`.
- **Compatibilidad.** Ninguna RPC cambia de firma. `publish_campaign_version` acepta reglas sin `rewardCap` y, si no recibe los textos, conserva los de la versión anterior. `get_my_card` sigue enviando `reward_cap_kind` porque la app anterior no admite que falte.
- **Orden de despliegue:** primero la migración y después la app. Ver `docs/despliegue.md`.
- **Falta** retirar catálogo, importación, `record_earn` y el folio: es la etapa siguiente. El cumpleaños se queda.
- Pruebas: `tests/db/add-stamp.test.ts`, `src/actions/bar.test.ts`, `src/domain/loyalty/campaign.test.ts` y `tests/loyalty-screens.test.ts`.

## 2026-12-30 · ADR-042 Retiro del catálogo, las ventas y el NFC
Completa ADR-041 y ADR-035: el producto es solo sellos, y lo que quedaba del camino de venta era código, permisos y datos que nadie usa. Sustituye a ADR-013 (folio con HMAC) para lo nuevo.

- **Decisión del dueño.** Se retiran catálogo, precios, folio, importación de Excel, ventas y caja, inventario, gastos y NFC. **Cumpleaños se queda**, aunque la auditoría del 30/12/2026 propuso quitarlo.
- **App.** Se van `/negocio/catalogo`, la importación y `read-excel-file`, las fotos de producto, `PURCHASE_REFERENCE_PEPPER` y el permiso de sumar sin QR. `/movimientos` sigue mostrando el importe y el estado de las compras anteriores.
- **Base, en dos migraciones** para que lo reversible no espere a lo irreversible:
  - `20270103100000_retira_funciones_de_venta.sql` no toca filas. Elimina 29 RPC, deja `issue_rewards`, `create_demo_business` y `platform_get_business` sin leer productos, y cierra la lectura de las tablas sin uso.
  - `20270103110000_elimina_tablas_de_venta.sql` **borra datos y no tiene reversión**. Elimina 13 tablas, una vista y cuatro funciones internas. Si alguna tabla tiene filas, falla sin cambiar nada, salvo que en la misma sesión se haya puesto `loyalty.eliminar_datos_de_venta = 'si, tengo respaldo'`. Va en un solo bloque para que sea todo o nada con cualquier herramienta. Exige respaldo probado y autorización del dueño.
- **Se conserva** `purchases`, `purchase_items`, `ledger_events` (con `purchase_id` y `nfc_device_id`) y los topes de `campaign_versions`. Sostienen historial, reversos y recompensas anteriores. Solo se quitan las llaves foráneas hacia lo eliminado: `purchase_items` ya copiaba nombre, precio y cantidad de cada línea, así que no hubo que copiar nada. Tampoco queda ningún tipo huérfano: `staff_nfc` es un origen del historial.
- **Reglas anteriores con tope por producto** (`min_eligible_item_in_completing_ticket`). Lo ya ganado conserva su tope guardado. En las recompensas nuevas de una regla así, el tope es el máximo que la regla tenga escrito; si no tiene, no hay tope en dinero y valen el texto y las condiciones de su versión. Nunca queda en $0. Se descartó cambiar esas reglas: las versiones son inmutables, y al publicar otra desde Programa ya no se pide tope.
- **Fotos.** El bucket `product-photos` no se toca con SQL; se retira a mano. Las políticas que impiden escribir en él se quedan hasta entonces.
- **Datos de ejemplo.** Los seeds crean negocios, sucursales y programas; ya no productos, ventas ni gastos. Se elimina `seed-rich.sql`.
- **Costo.** Volver a vender por catálogo exigiría rehacerlo. Con la primera migración aplicada, la app anterior pierde su pantalla Catálogo; con la segunda, no se puede volver a ella sin restaurar el respaldo.
- **Orden de despliegue:** app, primera migración y, aparte y con autorización, la segunda. Ver `docs/despliegue.md`.
- Pruebas: `tests/db/retiro-ventas.test.ts` aplica ambas sobre una base vacía y sobre otra con compras, reversos, canjes y topes; comprueba el aborto y la confirmación, y que ninguna función, política, vista, restricción o trigger nombre algo eliminado. No hay dependencias nuevas.

## 2026-12-30 · ADR-043 Suscripción por negocio y registro autoservicio
Primer paso para cobrar el servicio: cada negocio tiene una suscripción y puede registrarse solo. No incluye cobro. Atiende las secciones 5, 6 y 8 de la auditoría SaaS y sustituye el alta DEMO de `/negocio/nuevo`.

- **Decisiones del dueño.** Un solo plan. 14 días de prueba sin tarjeta; si no se paga, 7 días de gracia con todo funcionando; después 60 días en que solo se canjea lo ya ganado; después, cerrado. Cerrado conserva los datos. El precio no está definido y no aparece en ninguna pantalla.
- **El acceso se calcula, no se guarda.** `private.subscriptions` tiene hechos (estado y fechas) y `private.subscription_access` los convierte en `full`, `grace`, `redeem_only` o `closed` al consultar. Sin cron no hay un "vencido" atrasado. Los plazos son horas exactas, no días de calendario, así que no dependen de la zona horaria. Cada fecha es el primer instante del estado siguiente:

| Situación | Gracia | Solo canje | Cerrado |
|---|---|---|---|
| Prueba (336 h) | al terminar | +168 h | +1608 h |
| Pago vencido | desde el primer cobro fallido | +168 h | +1608 h |
| Cancelada o cancelación programada | no hay | al terminar lo pagado | +1440 h |
| Suspendida por la plataforma | no hay | al suspender | +1440 h |

  Cortesía y activa no vencen solas. Si coinciden varias, vale la más restrictiva. Un negocio sin fila cuenta como cerrado: un alta mal hecha no regala servicio.
- **Lo hace cumplir la base.** Todas las RPC de escritura llaman a `private.subscription_blocks`; la matriz está en `docs/arquitectura.md`. El personal recibe `subscription_required` y el cliente `program_paused`. Desactivar personal, bajar un rol, cerrar el registro de clientes, pausar una cuenta y eliminar datos funcionan siempre.
- **Candados.** Orden: cliente, tarjeta, suscripción (compartido), código. Quien cambia la suscripción no toma otro candado después. Así, un sello simultáneo a una suspensión se registra completo antes o se rechaza completo después.
- **La migración modifica 24 puntos de funciones vigentes** en lugar de copiar unas 1500 líneas. Si una función no tiene la forma esperada, falla sin cambiar nada. Se descartó un trigger sobre `ledger_events`: habría rechazado después de gastar el código y sin una respuesta clara.
- **Negocios existentes:** cortesía. Los que cree la plataforma desde ahora empiezan su prueba al crearse, no cuando el dueño acepta.
- **Registro** (`/registro`): correo, código, segundo factor y datos del negocio. `private.create_business` es la única función de alta, para el registro y para `platform_create_business`, en una transacción. Una prueba por persona y por correo; quien ya fue dueño de un negocio en prueba no saca otra. Repetir el mismo envío devuelve el mismo negocio.
- **Interruptor global cerrado**, que solo cambia el administrador con motivo. Cerrarlo gana a las altas que todavía no terminan. Si la app no puede leerlo, lo trata como cerrado.
- **Términos y aviso** en borrador visible, sin razón social ni domicilio. Se guarda la versión y la fecha aceptadas. Quien llega por invitación del panel no pasa por esa casilla: falta pedirla antes de cobrar.
- **El dueño abre el registro de sus clientes** (`set_customer_enrollment`, en `/negocio/marca`). Es quien responde por esos datos, y depender del administrador haría que nadie pudiera empezar solo. Requisitos iguales a ADR-033: responsable, domicilio, correo y confirmar la revisión legal, que queda en la bitácora. Solo el owner con `aal2`. Con el registro abierto ya no se pueden vaciar esos datos.
- **Se retiran** `create_demo_business` y `/negocio/nuevo`: creaban negocios DEMO que había que convertir a mano y evitarían la regla de una prueba por persona.
- **Quién ve la suscripción.** Solo el owner con segundo paso ve estado y fechas (`/negocio/suscripcion`). El personal ve que el programa está en pausa. El cliente ve que por ahora no se suman sellos y que puede canjear lo ganado. El administrador de plataforma ve estados y conteos, nunca clientes.
- **Dónde se conecta el cobro.** El webhook del paso siguiente llama, desde el servidor, a `billing_sync_subscription`, que ya valida identificadores únicos, conserva el inicio de la gracia ante cobros fallidos repetidos y no levanta una suspensión. En la app, el botón va en la sección «Pago» de `src/components/subscription/SubscriptionDetail.tsx`. Falta ahí la verificación de firma, guardar los eventos ya procesados y resolver los que lleguen en desorden: la función aplica el estado que recibe, así que el webhook debe consultar el vigente al proveedor. No se guarda ningún dato de tarjeta.
- **Costos.** Una lectura más por escritura. En solo canje no se corrigen marca ni aviso de privacidad sin que el administrador dé cortesía o extienda la prueba.
- **Orden de despliegue:** primero la migración y después la app. Ver `docs/despliegue.md`.
- Pruebas: `tests/db/suscripciones.test.ts`, `tests/db/registro.test.ts`, `src/domain/subscription/subscription.test.ts`, `src/lib/signup.test.ts`, `tests/subscription-screens.test.ts` y `tests/e2e/signup.spec.ts`. No hay dependencias nuevas.

## 2026-12-30 · ADR-044 Cobro de la suscripción con Stripe
Conecta el cobro que ADR-043 dejó pendiente. Los pasos para el dueño del SaaS están en `docs/cobros.md`. **No hay cuenta de Stripe**: todo se probó contra un simulador propio, escrito a partir de la documentación.

- **Decisiones del dueño.** Stripe, solo tarjeta, un plan mensual, 14 días de prueba sin tarjeta. El precio no está definido: sale del Price configurado. Sin configuración, la pantalla dice «Aún no disponible».
- **Paquete oficial `stripe` 23.4.0, versión exacta.** MIT, sin dependencias ni scripts de instalación, 0 vulnerabilidades en `npm audit`, mantenido por Stripe. Pesa 19.6 MB en disco y solo se usa en el servidor. Se descartó `fetch` propio: obligaría a mantener la verificación de firma, los reintentos con llave de idempotencia y los tipos, justo donde un error cuesta dinero.
- **Versión de API fija:** `2026-12-16.endive`, la que trae el paquete; una prueba comprueba que coincidan. [Versiones](https://docs.stripe.com/api/versioning), [cambios](https://docs.stripe.com/changelog/endive).
- **La tarjeta nunca pasa por la app.** Checkout y portal son páginas de Stripe. La app envía a Stripe el nombre del negocio y su identificador; el correo para recibos lo pide Stripe. [Checkout](https://docs.stripe.com/api/checkout/sessions/create), [portal](https://docs.stripe.com/customer-management/integrate-customer-portal), [autenticación reforzada](https://docs.stripe.com/strong-customer-authentication).
- **Todo lo fija el servidor.** El negocio sale de la sesión con segundo paso; el navegador solo dice cuál tenía a la vista, para detenerse si cambió en otra pestaña.
- **Volver de Stripe no activa nada.** La confirmación hace que el servidor consulte a Stripe durante unos 45 segundos y termina en «Listo» o en «Todavía no vemos tu pago», que pide no pagar dos veces. [Entrega](https://docs.stripe.com/checkout/fulfillment).

**Prueba y primer cobro.** Quien contrata durante la prueba conserva sus días: el primer cobro es el día en que termina. Stripe exige un mínimo de 48 horas; si quedan menos de 50, el primer cobro se recorre a favor del negocio. Con la prueba vencida se cobra al confirmar. La pantalla dice cuál es el caso antes de pagar; si cambió desde que se mostró, no abre la página (`charge_changed`). [Pruebas](https://docs.stripe.com/billing/subscriptions/trials/free-trials), [avisos obligatorios](https://docs.stripe.com/billing/subscriptions/trials/manage-trial-compliance).

**Una sola suscripción por negocio.**
1. La base da un número de intento por negocio, el mismo para clics, pestañas y dueños simultáneos. Es la llave de idempotencia: Stripe devuelve la misma página. [Idempotencia](https://docs.stripe.com/api/idempotent_requests).
2. Antes de crearla se pregunta a Stripe si ya hay una viva y se cierran las páginas de intentos anteriores. [Caducar una sesión](https://docs.stripe.com/api/checkout/sessions/expire).
3. Si aun así aparecieran dos, queda un pendiente en el panel. No se cancela ni reembolsa sola: es dinero y lo decide una persona.

**Webhook.** Firma sobre el cuerpo crudo, tolerancia de 5 minutos, máximo 256 KB. Del contenido solo se usan identificadores: el estado se consulta a Stripe. Un aviso atendido no se repite; si falla a medias responde 500 y Stripe lo reintenta hasta tres días. No se guarda el contenido. [Webhooks](https://docs.stripe.com/webhooks).

**Orden.** Stripe no lo garantiza. Cada consulta toma un número en la base **antes** de preguntar; al aplicar, una con número menor al último aplicado se descarta. Todo cambio en Stripe genera un aviso, y ese aviso toma un número posterior al cambio: la última consulta siempre lo ve. Se descartó ordenar por la fecha del aviso, que tiene precisión de un segundo.

| Estado en Stripe | Aquí | Por qué |
|---|---|---|
| `trialing` | activa | Contrató y conserva sus días |
| `active` | activa | Al corriente |
| `past_due` | pago vencido | 7 días de gracia desde la factura que falló, aunque el aviso llegue tarde |
| `unpaid` | pago vencido | Stripe dejó de reintentar; la gracia no se reinicia |
| `paused` | pago vencido | Es una pausa sin cobro: dejarla activa regalaría el servicio |
| `canceled` | cancelada | Solo canje desde que terminó |
| `incomplete` | sin cambio | El primer pago no se confirma: no da acceso ni quita el que hubiera |
| `incomplete_expired` | sin cambio | Nunca se cobró |

  La cancelación programada sigue activa hasta la fecha. [Estados](https://docs.stripe.com/billing/subscriptions/overview), [avisos](https://docs.stripe.com/billing/subscriptions/webhooks).

**Qué se rechaza.** Avisos de otro modo; suscripciones con un precio que no está en la lista o marcadas para otro negocio. Las que siguen vivas quedan como pendiente.

**Reembolsos y contracargos.** Solo avisan en el panel. El servicio no se corta solo.

**La plataforma y el cobro no se contradicen.**
- **Suspender** corta el acceso y anula en Stripe las mensualidades nuevas (`pause_collection: void`); reactivar las reanuda. Las facturas anteriores pueden seguir intentándose. Una pausa puesta a mano en Stripe no se toca: queda como pendiente. [Pausar el cobro](https://docs.stripe.com/billing/subscriptions/pause-payment).
- **Cortesía o prueba** no se dan mientras haya una suscripción viva (`billing_managed`): seguiría pagando algo gratis. Una cancelación que llegue después no quita la cortesía.
- **Suspender o dar cortesía** cierra las páginas de pago abiertas.
- **Eliminar** un negocio que sigue pagando lo impide la base (`PL001`).
- Si Stripe no responde en ese momento, el cambio local queda hecho, el panel lo avisa y la conciliación termina el trabajo.

**Un fallo de sincronización nunca cambia el acceso.** Se prefiere dar servicio de más por un día que cortar a quien sí pagó.

**Conciliación.** `POST /api/stripe/conciliar` con secreto propio, por lotes. Una tarea del hosting y no `pg_cron`: necesita la llave de Stripe, que solo tiene la app.

**Modo real protegido.** Con llaves reales no cobra sin `STRIPE_LIVE_AUTHORIZED=true`. Llaves de modos distintos impiden arrancar. Con llaves de prueba en producción solo cobran los negocios anotados. El simulador vive en `tests/`; la variable que apunta a él se rechaza en producción, con llaves reales, fuera de este equipo o si la app tiene una dirección pública.

**Correcciones de ADR-043.**
- El dueño corrige sus datos de privacidad en cualquier estado con `set_business_privacy`, que no toca nada más.
- Quien llegó por invitación acepta términos y aviso antes de pagar. Queda en `private.legal_acceptances`, por persona, negocio y versión.
- `/registro` avisa que la prueba ya se usó en cuanto se confirma el correo. Solo habla de esa cuenta y no dice con qué negocio, salvo que sea el suyo.

**Costos.** Cada aviso cuesta una consulta a Stripe. La página de Suscripción lee el precio, con memoria de 5 minutos. Los recibos de Stripe no son CFDI.

**Encontrado al probar en Supabase real.** Su API rechaza un `UPDATE` sin `WHERE`, cosa que PGlite permite: la conciliación habría fallado siempre. Ahora una prueba revisa todas las funciones.

Orden de despliegue: primero la migración y después la app. Pruebas: `tests/db/cobro.test.ts` (servidor real, PostgreSQL y simulador), `src/domain/billing/config.test.ts`, `tests/subscription-screens.test.ts`, `src/lib/signup.test.ts`.

## 2026-12-31 · ADR-045 Teléfono perdido y reparaciones de la prueba de 50 casos
Israel aprobó reparar los hallazgos. Completa ADR-032, que dejó pendiente recuperar el segundo paso.

**Teléfono perdido.** El procedimiento, los abusos y el riesgo que queda están en `docs/seguridad.md`.
- **Dispositivos de respaldo** en vez de códigos impresos: Supabase admite varios factores TOTP y no ofrece códigos de recuperación. Un sistema propio sería otra credencial que guardar y proteger. [MFA](https://supabase.com/docs/guides/auth/auth-mfa).
- **La base autoriza y el servidor ejecuta.** Los factores se borran con la [API de administración](https://supabase.com/docs/reference/javascript/auth-admin-mfa-deletefactor). `createSupabaseAdminClient` no decide a quién: la base se lo dice al canjear una autorización de un solo uso.
- **La contraseña se anula** porque es la única forma de cerrar todas las sesiones de otra persona desde la API. Se entra con código por correo.
- **La sesión debe seguir viva.** `mfa_satisfied()` consulta `auth.sessions`. Antes, un token `aal2` servía hasta caducar aunque su sesión estuviera cerrada, y volvía a servir al inscribir otro teléfono.
- **Quitar un dispositivo pide un código de otro** y cierra las demás sesiones. En las pruebas, el teléfono perdido desde el que se registró el respaldo seguía administrando.

**Cumpleaños.** El personal ve solo «Cumple años este mes»; la fecha dejó de ser legible por la API para todo el negocio. Cambió lo que se autoriza, así que cambió la versión del texto: los permisos anteriores se conservan pero no se muestran.

**Regla en la página y el cartel.** `get_public_business` agrega sellos y recompensa del programa abierto. Sin programa no se promete nada. El cartel reduce el código con textos largos para caber en una hoja carta o A4.

**Sucursales repetidas.** Se comprueba dentro de `upsert_branch` con un candado por negocio. Se descartó un índice único: fallaría donde ya hay repetidas.

**Espera y máximo.** La base dice desde cuándo se puede sumar y la barra desactiva el botón hasta entonces. La base decide igual al recibir el sello.

**Buscar por correo del dueño.** Correo completo o su principio con arroba, solo en el panel. No queda en la dirección ni en la bitácora.

**Anulaciones.** La tarjeta recibe tipo y fecha de lo anulado, nunca el motivo.

Orden de despliegue: primero la migración y después la app. Pruebas: `tests/db/reparaciones-qa.test.ts`, `tests/reparaciones-qa.test.ts`.

## 2026-12-31 · ADR-046 Diseño completo de la tarjeta
El dueño elige colores, dibujo del sello, logotipo cuadrado, logotipo ancho y foto de portada en Programa, con vista previa en vivo.

**Una función nueva y la anterior intacta.** `set_business_card_design` guarda todo. En `p_images` viajan solo las imágenes que cambian, así que guardar un color nunca borra una foto. `set_business_card_theme` no cambió: la app anterior sigue guardando sin tocar los campos nuevos.

**Medidas de Google Wallet.** Logotipo ancho 1280×400 y portada 1032×812, las que recomienda la [guía de marca](https://developers.google.com/wallet/retail/loyalty-cards/resources/brand-guidelines). El logotipo ancho cabe completo sobre fondo transparente. La portada se recorta y el dueño mueve la foto dentro del recorte.

**Portada en PNG con paleta.** El depósito de logotipos solo admite PNG. Con fotos de 1032×812, la paleta la deja entre 170 y 250 KB, contra 0.5 a 1.1 MB sin ella. Un WebP pesaría menos, pero obligaría a abrir el depósito a otro formato.

**La tarjeta muestra una franja 5:2 de la portada.** Completa empujaría los sellos hacia abajo. El cartel la muestra entera, y también la página pública cuando no hay programa. En la tarjeta del cliente el código va primero y la portada después.

**Colores: corregir en vez de rechazar.** Hay diez combinaciones válidas. Si un color propio no contrasta (texto 4.5:1, sellos 3:1), se explica y se ofrece el ajuste mínimo con un toque. El servidor y la base lo vuelven a comprobar.

**El código no se personaliza.** Siempre oscuro sobre blanco. El canje conserva su color propio para que nadie lo confunda con sumar.

**Dibujos cerrados.** Diez SVG en el código; ninguno de salud. No se aceptan SVG del negocio.

**Los mismos componentes.** Tarjeta, encabezado público y cartel son los que ve el cliente; la vista previa solo los reduce.

Orden de despliegue: primero la migración y después la app. Pruebas: `tests/db/diseno-tarjeta.test.ts`, `tests/diseno-tarjeta.test.ts`, `src/actions/image-upload.test.ts`, `src/lib/images/*.test.ts`.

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

## 2026-12-31 · ADR-048 Google Wallet para varios negocios, probado contra un simulador
Completa ADR-017, 036 y 040. Los pasos para el dueño del SaaS están en `docs/google-wallet.md`. **No hay cuenta de emisor**: todo se probó contra `tests/wallet/simulator.ts`, no contra Google.

**Contraste con la documentación vigente** (consultada el 31/12/2026).

| Tema | Lo que dice Google | Cambio |
|---|---|---|
| Modificar una clase | hay que reenviar `reviewStatus: UNDER_REVIEW`, también si ya está aprobada ([clase](https://developers.google.com/wallet/reference/rest/v1/loyaltyclass), [actualizaciones](https://developers.google.com/wallet/retail/loyalty-cards/use-cases/updates)) | se omitía a propósito: **un cambio de marca habría fallado**. Ahora se envía siempre |
| Quitar un dato | con `PATCH` se manda `null`; los arreglos se reemplazan completos ([rendimiento](https://developers.google.com/wallet/retail/loyalty-cards/resources/performance-tips)) | la portada o el logotipo ancho se borran de Google cuando el negocio los quita |
| Textos | recomienda 20 caracteres en emisor, programa, cuenta y nombre; 9 en la etiqueta de puntos y 7 en su valor ([objeto](https://developers.google.com/wallet/reference/rest/v1/loyaltyobject)) | se cortan con «…»; «Recompensas» pasa a «Premios» y «10 de 12» a «10/12» |
| Imágenes | logotipo PNG 1:1 de 660×660 o más, con 15 % de margen; ancho PNG 1280×400 (16:5, alto mínimo 400); portada PNG **1032×812** (cerca de 5:4) ([marca](https://developers.google.com/wallet/retail/loyalty-cards/resources/brand-guidelines)); por HTTPS y sin redirecciones ([preguntas](https://developers.google.com/wallet/docs/faq)) | `wideProgramLogo` y `heroImage` opcionales; sin HTTPS no se envían |
| Límites | 20 peticiones por segundo; recomienda esperar hasta 10 s ([preguntas](https://developers.google.com/wallet/docs/faq)) | tiempo límite de 10 s; la tarea va de una en una |
| Enlace de guardado | 1800 caracteres como largo seguro del JWT ([web](https://developers.google.com/wallet/retail/loyalty-cards/web)); `origins` son dominios ([JWT](https://developers.google.com/wallet/reference/rest/v1/Jwt)) | solo lleva el identificador del objeto; `origins` pasa de dirección a dominio |
| Borrar | clases y objetos no se pueden borrar ([preguntas](https://developers.google.com/wallet/docs/faq)) | una baja es `INACTIVE` y sin nombre |
| Botón | solo el oficial, sin alterarlo | el archivo exige descarga: hay un botón propio que no imita la marca. **Falta el oficial antes de abrir al público** |

La documentación no aclara si un objeto puede cambiar de clase ni cómo reintentar. Por eso la app nunca cambia `classId`, y los reintentos son una decisión nuestra.

**Identidad de la clase.** Salía del enlace. Aunque hoy el enlace no cambia si hay tarjetas, un enlace liberado y reutilizado habría apuntado a la clase de otro negocio. Ahora se guarda en `private.wallet_classes`: los negocios con pases conservan `<emisor>.<enlace>-fidelidad`; los demás usan `<emisor>.negocio-<id>`. Cambiar el enlace no crea clases ni rompe pases.

**Lo común va en la clase.** Regla vigente, instrucciones y enlace pasan del objeto a la clase: un envío los cambia en todos los pases guardados. Así, publicar una regla corrige la próxima recompensa enseguida. Solo si cambia el **número** de sellos hay que tocar cada pase («4 de 9»): se corrigen 20 al momento y el resto por tandas. Los pases anteriores a la migración se reenvían una vez.

**Orden de los envíos.** Google no ordena escrituras simultáneas: un envío lento podía dejar 5 sellos encima de 6 y quedar anotado como correcto. Ahora quien envía aparta la tarjeta en la base (60 s). Si llega otro sello, no envía nada; quien tiene el apartado vuelve a leer al terminar y repite si algo cambió. Quien pierde su apartado marca el pase para reenviarse. Las clases usan lo mismo, con una huella de su contenido.

**Fallos.** Hasta 3 intentos ante 429, 5xx o conexión cortada, con espera creciente y respetando `Retry-After`. Los demás errores y los tiempos agotados no se repiten en el momento. Un 401 pide otro token una vez. Lo que falla queda anotado con espera de 2 minutos a 1 día. Todo ocurre después de responder el sello; las bajas también dejaron de esperar a Google.

**Tarea programada.** `syncStalePasses` existía y nadie la llamaba. Ahora la llama `POST /api/wallet/sincronizar`, con `WALLET_CRON_SECRET`; si es igual al del cobro, la app no arranca. Atiende primero las bajas y se detiene a los tres fallos seguidos. También detecta cambios que no pasan por una acción, como una prueba que vence.

**Negocio suspendido, en solo canje o cerrado.** Los pases siguen activos y la clase dice que no se suman sellos. Marcarlos inactivos obligaría a tocar cada tarjeta y a deshacerlo al reactivar. No se crean pases nuevos.

**Privacidad.** Si alguien escribe un correo o un teléfono como nombre, a Google va «Cliente». De los errores de una tarjeta solo se guarda el código. El aviso ahora menciona recompensas, estado y qué pasa en una baja. No se subió `PRIVACY_VERSION`; decidirlo corresponde a la revisión legal.

**Pantalla.** Sin configuración no aparece nada. En producción y en `demo`, solo la muestran los negocios de `GOOGLE_WALLET_TEST_BUSINESSES`. En iPhone y iPad se explica en una frase: Google ya tiene app para iPhone, pero su [ayuda](https://support.google.com/wallet/answer/12059603) sigue diciendo que las tarjetas de lealtad son solo para Android, y no hay confirmación para México.

**Configuración.** Un dato mal escrito apaga Wallet y lo avisa en el registro; solo el simulador en producción o un secreto de tarea inválido impiden arrancar. Las direcciones de Google son fijas: no se toman del archivo de la cuenta.

**Límites conocidos.** Si Google aplica tarde una petición que ya dimos por agotada, el pase puede mostrar un estado viejo hasta el siguiente movimiento. Cambiar de emisor deja sin actualizar los pases del anterior.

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

**Qué más no trae el volcado oficial** (comprobado): el trabajo de `pg_cron`, las políticas propias sobre `storage.objects`, el historial de migraciones y los archivos de Storage (18 de 18 faltaban). Sí trae cuentas, contraseñas, factores TOTP y los registros de los archivos. La restauración completa tardó entre 8 y 11 segundos con un respaldo de 50 MB. Los mandatos de `docs/migrar-supabase.md` para respaldar, restaurar y actualizar se ejecutaron tal cual contra el ensayo.

**Respaldos por plan** ([documentación](https://supabase.com/docs/guides/platform/backups), 1/1/2027). Gratuito: ninguno administrado, solo lo que se exporte a mano; se pausa tras una semana con poca actividad y admite dos proyectos activos. Pro: diario, 7 días. Team: 14. Enterprise: hasta 30. PITR es un complemento de pago (cerca de 100 USD al mes por 7 días) y sustituye a los diarios. **Ninguno incluye los archivos de Storage.** Restaurar en el mismo proyecto lo deja fuera de servicio mientras tanto; restaurar en uno nuevo exige plan de pago y copia también los trabajos de `pg_cron`, que empiezan a correr solos. **Antes del primer cliente real hace falta Pro**, más una copia propia de los archivos.

**Verificación.** `supabase/verificacion/despues-de-migrar.sql` hace 20 revisiones de solo lectura y no muestra datos personales. Sobre la restauración sin corregir marcó 8 en MAL, incluidos los permisos abiertos. `tests/db/verificacion.test.ts` obliga a mantener sus listas al día.

**Sin verificar.** Nada se ejecutó en la nube: ni el estado real, ni los tiempos, ni `--remote`. Tampoco la copia de archivos con `supabase storage cp` (el ensayo usó la API) ni la restauración dentro de un proyecto que ya tiene datos. En la nube, los factores TOTP podrían no servir en otro proyecto: hay que probar uno antes de contar con ello.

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

## 2027-01-01 · ADR-051 La CI prueba la app contra un Supabase local desechable
Completa ADR-031 y atiende H-23. Detalle y uso en `docs/ci.md`.

- **Qué faltaba.** Sin base se omitían 18 pruebas de navegador: 6 con razón, por tamaño de pantalla, y 12 (6 pruebas en dos tamaños) solo por falta de Supabase. Ningún recorrido completo corría en la CI.
- **Un job aparte**, `Recorridos con Supabase local`. Los tres anteriores conservan nombre y pasos: la protección de `main` depende de ellos y el estado "no configurado" se sigue probando. Corren en paralelo, así que el job anterior no se alarga.
- **Base vacía en cada ejecución.** `supabase start` aplica todas las migraciones y la semilla. `scripts/ci-supabase.mjs` comprueba después que cada archivo quedó registrado y que la semilla existe. `db lint` corre en `public` y `private` y falla desde avisos: hoy no reporta ninguno.
- **Binario oficial de la CLI, 3.8.0, con SHA-256 fijo**, como gitleaks. Se descartó `supabase/setup-cli`: [instala desde npm y solo verifica la integridad si el lockfile declara `supabase`](https://github.com/supabase/setup-cli), que aquí no es dependencia; fijar la Action por SHA no fijaría el binario. GitHub recomienda [fijar por SHA completo](https://docs.github.com/en/actions/reference/security/secure-use) lo que sí es Action.
- **Solo base, Auth, REST, Storage, Kong y Mailpit.** La configuración es una copia de `supabase/config.toml` con otro `project_id` y límites de correo amplios; los del repositorio no cambian. Si una clave deja de existir, la preparación falla.
- **Sin secretos.** Las llaves se generan en el runner y se enmascaran. La salida de `supabase start` las muestra, así que se descarta. No se guardan trazas ni reporte HTML porque contienen peticiones con llaves y sesiones: solo capturas. Un PR de un fork corre con [token de solo lectura y sin secretos](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).
- **Los recorridos usan la interfaz** para lo que se prueba; SQL y la API de administración solo preparan datos y comprueban el resultado. La separación entre negocios se prueba también llamando directo a la API, con lo propio como control. Nunca se activan contra una dirección que no sea local.
- **Costo.** Otro job por PR, con seis imágenes de Docker (4.6 GB ya descomprimidas) que se bajan cada vez. No se guardan en caché por ahora; si el tiempo real en GitHub molesta, es lo primero por medir.

**Defecto encontrado.** Si el cliente tocaba «Canjear mi recompensa» mientras se generaba su código de visita, la respuesta tardía cerraba la confirmación. `CardQr` ahora solo atiende el último código pedido.

## 2027-01-01 · ADR-052 Precio: $249 fundador y $349 normal
Decidido por Israel. Un solo plan mensual en MXN con IVA incluido: $249 para los primeros 20 negocios, que lo conservan mientras sigan pagando, y $349 para los siguientes.

- **Costo fijo estimado:** unos $1,765 al mes (Supabase Pro, Hostinger a precio de renovación, Resend Pro, dominio, licencia de Apple y un colchón), con el dólar a $20. No incluye trabajo, soporte, publicidad, contador ni ISR.
- **Queda por negocio**, después de IVA y de la comisión de Stripe sin su IVA: $201 a $249 y $283 a $349. Los costos se cubren con 9 o 7 negocios.
- **Mercado:** la mediana de entrada de 11 servicios con precio en pesos fue $350, consultada este día. Casi todos incluyen Apple y Google Wallet, así que conviene subir a $349 cuando ambos funcionen. No se anuncian antes.
- **Sin código nuevo.** El precio vive en Stripe; el cambio usa `STRIPE_PRICE_ID` y `STRIPE_ACCEPTED_PRICE_IDS`. El tope de 20 se vigila a mano. Plan anual y cobro por sucursal extra no existen.

## 2027-01-01 · ADR-053 Apple Wallet listo para recibir la licencia
Completa ADR-017 y ADR-048. **No hay licencia, certificados ni iPhone**: se probó con una autoridad falsa, un APNs simulado y un teléfono simulado (`tests/apple/simulator.ts`). Guía en `docs/apple-wallet.md`.

**El pase.** `storeCard` con los mismos datos y textos que Google (`src/domain/wallet/content.ts`), la marca del negocio y sus sellos dibujados en la franja, o su portada si la tiene. Sin código escaneable, por la razón de ADR-017. Una baja lo deja sin nombre y con `voided`.

**Dos dependencias nuevas.** Node firma bytes, pero no arma la estructura CMS/PKCS #7 que Apple exige, y tampoco escribe zip. No se escribió criptografía propia.

| Opción | Licencia | Decisión |
|---|---|---|
| `pkijs` 4 con `asn1js` 4 | BSD-3 | **Elegida.** Mantenida, sin vulnerabilidades conocidas en OSV y usa el WebCrypto de Node para firmar |
| `fflate` 0.8 | MIT | **Elegida** para el zip. Sin dependencias; su única vulnerabilidad conocida es de versiones anteriores a 0.4.9 |
| `node-forge` | BSD o GPL | Trae su propia criptografía y un historial largo de fallas de verificación |
| `passkit-generator` | MIT | Resuelve el pase, pero depende de `node-forge` |
| `openssl` como proceso | — | El hosting no garantiza tenerlo y habría que escribir la llave en disco |

La firma usa SHA-256, lleva el intermedio de Apple y la hora. OpenSSL la comprueba en las pruebas; alterar un byte la rompe. SHA-1 solo aparece en el manifest porque Apple lo define así.

**Claves que no se guardan.** La clave de cada pase es un HMAC de su número de serie con `APPLE_WALLET_TOKEN_SECRET`. Apple no permite cambiarla en un pase ya entregado, así que ese secreto no se rota: rotarlo deja sin actualizaciones a todos. Del identificador del aparato, que autentica la lista de cambios, solo se guarda la huella.

**El aviso no lleva el saldo.** Solo le dice al iPhone que pregunte, y lo que recibe se arma en ese momento desde la base. Por eso avisos repetidos o cruzados no dejan un saldo viejo.
- Cada cambio visible toma un número creciente al consultarse; ese número es la etiqueta del iPhone. No se usa la fecha: dos cambios en el mismo segundo serían iguales. Por lo mismo no se responde 304.
- Un aviso aceptado que no trajo al aparato se repite hasta 5 veces, cada vez más espaciado. Uno que falló espera 15 minutos o más. Sin conexión se intenta uno solo; con rechazos, tres seguidos detienen el lote. Un token que Apple da por muerto borra el aparato, salvo que lo haya renovado después.
- Si la descarga falla después de preguntar, el pase se vuelve a ofrecer.
- Si dos descargas se cruzan y la vieja termina al final, se avisa otra vez. Cuenta la última que terminó, no la más nueva.
- Después de registrarse, cada aparato recibe un primer aviso: entre la descarga y el registro pudo entrar un sello.

**El certificado también avisa.** Apple usa el mismo certificado y llave del pase para APNs; la llave `.p8` que pedía `docs/implementacion.md` no hace falta. Vencido, la app deja de ofrecer el botón, responde 503 al iPhone y retoma todo al renovarlo.

**En pantalla.** iPhone y iPad ven Apple; Android, Google; un equipo de escritorio, los dos. La descarga es un enlace normal porque Safari abre Wallet al recibir el archivo. La portada sigue diciendo «Próximamente».

**Límites conocidos.**
- El iPhone no dice qué aparato descarga un pase. Con la misma tarjeta en dos, si uno descarga bien y el otro falla, ese otro queda atrasado hasta el siguiente cambio o hasta que el cliente actualice a mano.
- Cambiar `NEXT_PUBLIC_APP_URL`, el Pass Type ID o el equipo corta la actualización de las tarjetas ya guardadas.
- Falta la insignia oficial, que debe descargar Israel aceptando su licencia.

**No verificado en la documentación de Apple:** cuánto dura el certificado de un Pass Type ID (la app lee la fecha del archivo), el largo mínimo de la clave del pase (usamos 43 caracteres) y qué valor de `apns-push-type` usar con pases (no se envía ninguno).

Orden de despliegue: primero `20270111100000_apple_wallet.sql` y después la app. Pruebas: `tests/apple/`, `tests/db/wallet-apple.test.ts`, `tests/wallet-screens.test.ts`, `tests/platform-screens.test.ts`.
