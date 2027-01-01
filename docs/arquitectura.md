# Arquitectura y contratos

## Vista general

```
Navegador (cliente / personal)
   │  HTTPS, cookies de sesión de Supabase Auth
   ▼
Next.js 16 (App Router) — Server Components, Server Actions, Route Handlers
   │  • valida entrada con zod
   │  • calcula el hash de los códigos QR
   │  • llama RPC con el JWT del usuario (llave publicable + sesión)
   ▼
Supabase PostgreSQL — RLS + funciones `security definer`
   • autorización por rol y por objeto (empresa/sucursal/tarjeta)
   • reglas de fidelidad, idempotencia, rate limit, auditoría
   • ledger append-only + proyección de saldos bloqueada por fila
```

Decisión clave: las reglas viven en PostgreSQL porque acreditar/canjear exige **atomicidad** (bloqueo de la tarjeta, inserción en el ledger, actualización de saldo y auditoría en una sola transacción). El JS del servidor no decide saldos; solo prepara entradas y traduce resultados a UI.

## Modelo de datos

| Tabla | Propósito | Mutabilidad |
|---|---|---|
| `businesses`, `branches` | Empresa y sucursales (multiempresa) | editable por admin |
| `staff_members`, `staff_branch_access` | Personal con rol (`owner`, `admin`, `manager`, `barista`) y sucursales asignadas | editable por admin |
| `customers` | Un solo canal verificado (correo **o** teléfono) | anonimizable |
| `loyalty_cards` | Proyección de saldos (`stamps_balance`, `rewards_balance`) y `public_serial` | solo vía RPC |
| `campaigns`, `campaign_versions` | Regla vigente = versión más alta con `effective_from <= now()` | versiones inmutables, con los textos de qué suma sello y las condiciones de la recompensa |
| `purchases`, `purchase_items` | Compras anteriores a ADR-041: HMAC del folio y partidas con nombre, precio y cantidad copiados. Sostienen el historial y sus reversos; nada nuevo las escribe. `product_id` es solo un identificador histórico | estado de compra cambia solo por reverso |
| `ledger_events` | `earn`, `reward_issued`, `redeem`, `reverse`, `manual_adjustment` | **append-only** |
| `scan_tokens` | Hash de códigos QR temporales (≤10 min, un uso) | consumo atómico |
| `private.platform_admins` | Quién administra la plataforma (ADR-038) | solo por SQL directo |
| `private.subscriptions` | Una por negocio: prueba, cortesía, activa, pago vencido o cancelada, suspensión y los dos identificadores externos del cobro (ADR-043) | solo vía RPC de plataforma o de servidor |
| `private.platform_settings` | Interruptor global del registro de negocios, cerrado por defecto | solo `platform_set_signups` |
| `private.business_signups` | Quién usó su prueba y qué versión de términos y aviso aceptó, con fecha | solo `signup_create_business` |
| `private.billing_accounts` | Una por negocio que abrió un pago: cliente de Stripe, intento de contratación, número de la última consulta y error (ADR-044) | solo RPC `billing_*` |
| `private.billing_events` | Avisos de Stripe por identificador, sin su contenido. Se borran a los 120 días | solo RPC `billing_*` |
| `private.billing_notices`, `private.billing_reconciliation` | Pendientes para la plataforma y última conciliación | solo RPC |
| `private.legal_acceptances` | Versión y fecha de términos y aviso que aceptó cada dueño antes de pagar | solo `accept_platform_terms` |
| `audit_log` | Accesos, rechazos y cambios administrativos | **append-only** |

Saldos: `stamps_balance = Σ stamps_delta` y `rewards_balance = Σ rewards_delta`. `private.verify_card_projection(card_id)` comprueba que la proyección coincide con el ledger.

## Permisos de lectura (RLS)

Las políticas comparan una columna con el conjunto permitido, que se calcula una vez por consulta (ADR-039):

| Función en `private` | Devuelve |
|---|---|
| `staff_business_ids(roles)` | negocios donde la persona es personal activo con uno de esos roles; owner/admin solo con segundo paso |
| `operable_branch_ids(roles)` | sucursales activas que puede operar con uno de esos roles |
| `customer_business_ids(solo_activos)` | negocios donde es cliente |
| `active_customer_ids()` | sus propios registros de cliente activos |

En una política nueva escribe `business_id = any (array(select private.staff_business_ids(array['owner', 'admin']::public.staff_role[])))`. **No llames `private.has_role(business_id, …)` en una política**: se ejecuta por cada fila. `tests/db/rls-por-conjunto.test.ts` lo rechaza. `has_role`, `staff_role_in`, `can_operate_branch` y `owns_card` son para las RPC, donde se llaman una vez.

## Contratos RPC (PostgreSQL → servidor de la app)

Todas devuelven `jsonb`: `{ "ok": true, ... }` o `{ "ok": false, "code": "<código>" }`. Solo el rol `authenticated` puede ejecutarlas, con dos excepciones que también ejecuta `anon`: `get_public_business` y `get_signup_status`.

| Función | Quién | Entrada | Éxito |
|---|---|---|---|
| `get_public_business(slug)` | cualquiera, sin sesión | enlace exacto | nombre, colores, logotipo, textos, datos de privacidad, regla vigente (`rule`, nula sin programa activo) y si el registro está abierto; `not_found` si no existe |
| `enroll_customer(slug, display_name, privacy_version)` | cliente con canal verificado en Auth | `privacy_version` = fecha `AAAA-MM-DD` del aviso aceptado | `card_id`, saldos |
| `get_my_card(slug)` | cliente | — | tarjeta, programa con sus textos, contacto enmascarado, historial (sin actores ni hashes); cada anulación trae `reversed_type` y `reversed_at` del movimiento original |
| `issue_scan_token(card_id, purpose, token_hash, ttl)` | dueño de la tarjeta | `purpose`: `identify`/`redeem`, TTL 30–300 s | `expires_at` |
| `add_stamp(branch_id, hold_hash, quantity, idem_key)` | personal de la sucursal, con el apartado que él mismo escaneó | `quantity`: 1 al máximo por visita de la regla vigente | `replayed`, `event_id`, `card_id`, `stamps_added`, `rewards_issued`, `stamps_balance`, `rewards_balance`, `stamps_required` |
| `redeem_reward(branch_id, idem_key, redeem_token_hash)` | personal; requiere QR de canje del cliente | — | `reward_description`, `reward_conditions`, `reward_value_cap_cents` (solo recompensas anteriores), saldos |
| `reverse_ledger_event(event_id, reason, idem_key, purchase_status)` | gerente (su sucursal), admin, owner | motivo 5–300 car. | `event_id` del reverso |
| `adjust_stamps(card_id, delta, reason, idem_key)` | admin, owner | delta ±1..50 | `event_id`, recompensas emitidas |
| `publish_campaign_version(campaign_id, rules, reason)` | admin, owner | `rules` = `CampaignRules` (`src/domain/loyalty/campaign.ts`); textos sin enviar = los de la versión anterior | `version` |
| `get_staff_context()` | cualquier usuario autenticado | — | empresas donde es personal activo, rol y sucursales operables |
| `claim_staff_invitations()` | usuario con correo verificado | — | invitaciones aceptadas |
| `list_ledger(business, branch?, limit, before?)` | gerente (su sucursal), admin, owner | paginación por fecha | eventos con actor, cliente enmascarado y si es reversible |
| `business_summary(business)` | admin, owner | — | conteos reales de visitas, canjes, clientes y recompensas pendientes |
| `upsert_product` / `upsert_branch` | admin, owner | — | id; auditoría con antes/después |
| `invite_staff` / `revoke_staff_invitation` / `update_staff_member` / `list_staff` | admin, owner (con jerarquía) | — | — |
| `admin_find_customers(business, query)` | admin, owner | correo, teléfono o serial exactos | hasta 10 tarjetas con contacto enmascarado |
| `list_birthday_customers(business, limit, offset)` | admin, owner | — | clientes que cumplen este mes y lo autorizaron, sin fecha |
| `delete_my_customer_data(slug)` | cliente | — | anonimiza y borra códigos QR |
| `request_staff_login_code(email, client_hash)` | **solo servidor** (`service_role`) | — | `eligible` (la UI no lo revela) |
| `staff_claim_card(branch, qr_hash, hold_hash)` / `staff_release_hold(hold_hash)` | personal de la sucursal | — | datos mínimos, `birthday_this_month`, límite de visitas con `available_at` y apartado de 5 min |
| `my_card_status(card, token_hash?)` | dueño de la tarjeta | — | versión, saldos, estado del QR, último movimiento |

### Suscripción y registro de negocios (ADR-043)

El acceso de cada negocio se calcula al consultar, en `private.business_access(business)`: `full`, `grace`, `redeem_only` o `closed`. No hay cron. Qué hace cada función en cada estado:

| Función | Completo y gracia | Solo canje | Cerrado |
|---|---|---|---|
| `add_stamp`, `adjust_stamps` | sí | `subscription_required` | `subscription_required` |
| `redeem_reward` | sí | sí | `subscription_required` |
| `staff_claim_card` con QR de visita | sí | `subscription_required` | `subscription_required` |
| `staff_claim_card` con QR de canje | sí | sí | `subscription_required` |
| `staff_release_hold` | sí | sí | sí |
| `issue_scan_token` de visita | sí | `program_paused` | `program_paused` |
| `issue_scan_token` de canje | sí | sí | `program_paused` |
| `reverse_ledger_event` de un sello | sí | `subscription_required` | `subscription_required` |
| `reverse_ledger_event` de un canje | sí | sí | `subscription_required` |
| `enroll_customer` y con cumpleaños: persona nueva | sí | `program_paused` | `program_paused` |
| `enroll_customer` y con cumpleaños: quien ya tiene tarjeta | sí | sí | sí |
| `set_my_birthday_offer`: aceptar | sí | `program_paused` | `program_paused` |
| `set_my_birthday_offer`: retirar | sí | sí | sí |
| Pausar la cuenta y `delete_my_customer_data` | sí | sí | sí |
| Reactivar la cuenta del cliente | sí | sí | `program_paused` |
| `get_my_card`, `my_card_status` | sí | sí | sí |
| `set_business_privacy`, `accept_platform_terms`, `get_billing_status`, `authorize_billing` | sí | sí | sí |
| `invite_staff`, `upsert_branch`, `publish_campaign_version`, `set_business_brand`, `set_business_card_theme` | sí | `subscription_required` | `subscription_required` |
| `update_staff_member`: desactivar o cambiar rol; `revoke_staff_invitation` | sí | sí | sí |
| `update_staff_member`: reactivar | sí | `subscription_required` | `subscription_required` |
| `claim_staff_invitations` | sí | solo `owner`; las demás quedan pendientes | igual |
| `set_customer_enrollment`: abrir | sí | `subscription_required` | `subscription_required` |
| `set_customer_enrollment`: cerrar | sí | sí | sí |
| Consultas de la consola y panel de plataforma | sí | sí | sí |

`subscription_required` es para el personal; el cliente recibe `program_paused`, que no menciona pagos. Un reintento con la misma llave devuelve la respuesta original en cualquier estado. **Toda RPC de escritura nueva debe llamar a `private.subscription_blocks`** después de bloquear cliente y tarjeta.

| Función | Quién | Éxito | Rechazos |
|---|---|---|---|
| `get_signup_status()` | cualquiera, sin sesión | `open` | — |
| `request_signup_code(email, client_hash)` | **solo servidor** | — | `invalid_request`, `signup_closed`, `rate_limited` |
| `signup_create_business(owner_name, name, slug, branch, stamps, reward, terms_version, privacy_version)` | correo verificado y `aal2` | `business_id`, `slug`, `replayed` | `not_authenticated`, `email_unverified`, `mfa_required`, `rate_limited`, `signup_closed`, `owner_is_platform_admin`, `trial_used`, `invalid_request`, `slug_reserved`, `slug_taken` |
| `set_customer_enrollment(business, open, legal_reviewed)` | owner con `aal2` | — | `forbidden`, `rate_limited`, `subscription_required`, `privacy_incomplete`, `legal_review_required`, `invalid_request` |
| `billing_sync_subscription(business, external_customer_id, external_subscription_id, status, current_period_end, cancel_at_period_end?, past_due_since?, ended_at?)` | **solo servidor**; la llama `billing_apply_sync` | `changed` | `invalid_request`, `not_found`, `external_id_conflict` |

`get_staff_context()` agrega `access` a cada negocio y `subscription` (estado y fechas) solo para el owner con `aal2`. `get_my_card` y `get_public_business` agregan `program`: `open`, `redeem_only` o `closed`.

### Cobro con Stripe (ADR-044)

```
Dueño ──> startCheckoutAction ──> página de Stripe ──> /negocio/suscripcion/confirmacion
                                        │                         │ (pregunta, no activa)
Stripe ──> /api/stripe/webhook ─────────┴──> syncBusiness <───────┘
Cron ────> /api/stripe/conciliar ──────────> syncBusiness <── «Consultar Stripe ahora»
                                                  │ 1. toma número  2. consulta a Stripe  3. aplica si es el más nuevo
                                                  └──> billing_apply_sync ──> billing_sync_subscription
```

`syncBusiness` (`src/lib/billing/sync.ts`) es el único camino que cambia el estado de pago. Orden de candados: `billing_accounts` y después `subscriptions`.

| Función | Quién | Éxito | Rechazos |
|---|---|---|---|
| `get_billing_status(business, terms, privacy)` | owner con `aal2` | aceptación, estado, fecha del primer cobro y bloqueo | `forbidden` |
| `authorize_billing(business, action, terms, privacy)` | owner con `aal2` | permiso para `checkout`, `portal` o `refresh` | `forbidden`, `rate_limited`, `terms_required`, `invalid_request` |
| `accept_platform_terms(business, terms, privacy)` | owner con `aal2` | — | `forbidden`, `rate_limited`, `invalid_request` |
| `set_business_privacy(business, responsible, address, email)` | owner con `aal2`, en cualquier estado | — | `forbidden`, `rate_limited`, `privacy_incomplete`, `invalid_request` |
| `get_my_signup_eligibility()` | correo verificado | `trial_used` | `not_authenticated`, `email_unverified` |
| `platform_billing_overview()` | plataforma | conciliación, negocios por revisar y huérfanas | los comunes del panel |
| `platform_authorize_billing_sync(business)` | plataforma | — | `billing_none` |
| `platform_resolve_billing_notice(id)` | plataforma | — | `not_found` |
| `billing_begin_checkout`, `billing_set_customer`, `billing_record_checkout`, `billing_close_checkout` | **solo servidor** | intento de contratación | `not_found`, `mode_mismatch`, `already_subscribed`, `suspended`, `courtesy`, `charge_changed`, `stale_attempt` |
| `billing_begin_sync`, `billing_apply_sync`, `billing_fail_sync` | **solo servidor** | número, `changed` y `stale` | `not_found`, `invalid_request`, `external_id_conflict` |
| `billing_receive_event`, `billing_finish_event`, `billing_add_notice` | **solo servidor** | `process` | — |
| `billing_reconcile_batch`, `billing_check_remote`, `billing_finish_reconcile` | **solo servidor** | lote y avance | — |

**Toda función nueva que escriba debe llevar `WHERE`**, aunque la tabla tenga una sola fila: la API de Supabase rechaza un `UPDATE` o `DELETE` sin él.

### Panel de plataforma (ADR-038)

Solo para quien está activo en `private.platform_admins`, con `aal2` y factor verificado. Rechazos comunes: `not_authenticated`, `mfa_required`, `forbidden`, `rate_limited`, `not_found`, `invalid_request`.

| Función | Éxito | Rechazos propios |
|---|---|---|
| `get_platform_context()` (cualquier sesión) | `is_admin`, `mfa_pending`, `mfa_enrolled` | — |
| `platform_list_businesses(search?, limit, offset, state?)` | `total` y negocios con conteos y suscripción; máximo 50 por página | — |
| `platform_get_business(business)` | configuración, programa, invitación y conteos | — |
| `platform_create_business(name, slug, branch, stamps, reward, owner_name, owner_email)` | `business_id`, `slug`; crea negocio, sucursal, programa e invitación en una transacción | `slug_taken`, `slug_reserved`, `owner_is_platform_admin` |
| `platform_reissue_owner_invitation(business, name, email)` | invitación nueva; revoca la anterior | `owner_exists`, `owner_is_platform_admin`, `staff_exists`, `invitation_exists` |
| `platform_revoke_owner_invitation(business)` | — | `owner_exists`, `invitation_closed` |
| `platform_set_enrollment(business, open, legal_reviewed)` | — | `privacy_incomplete`, `legal_review_required` |
| `platform_change_slug(business, slug)` | `slug`, `previous_slug` | `has_cards`, `slug_taken`, `slug_reserved` |
| `platform_clear_demo(business)` | — | — |
| `platform_set_subscription(business, action, reason, version, days?)` | `action`: `extend_trial` (1 a 90 días), `courtesy`, `suspend`, `resume` | `stale_state`, `invalid_state`, `billing_managed` |
| `platform_list_business_access(business)` | dueños y administradores activos, con número de dispositivos y otros negocios | — |
| `platform_authorize_mfa_reset(business, staff_member, reason, identity_checked)` | `reset_id`; autoriza, no quita nada | `cannot_reset_self`, `target_is_platform_admin`, `identity_not_confirmed` |
| `mfa_reset_begin(reset)` / `mfa_reset_finish(reset, failed_step, devices)` (**solo servidor**) | persona afectada / resultado anotado | `invalid_state` |
| `platform_set_signups(open, reason)` | abre o cierra el registro de negocios | — |

`get_staff_context()` agrega `pending_invitations: true` si la persona ya es personal de un negocio y la invitaron a otro; la app reclama entonces la invitación.

### Lo que se retiró (ADR-035, ADR-042)

Catálogo, compra con folio, caja, inventario, recetas, ventas importadas, gastos y NFC ya no existen en la app. En la base se retiran en dos pasos: `20270103100000` quita las funciones y los permisos sin tocar datos; `20270103110000` elimina las tablas, borra datos y exige confirmación. Hasta aplicar la segunda, las tablas siguen ahí, sin acceso por la API.

Se quedan `purchases`, `purchase_items`, `ledger_events.purchase_id`, los topes en dinero y el origen `staff_nfc`: son parte del historial.

### Códigos de rechazo

`not_authenticated`, `forbidden`, `not_found`, `invalid_request`, `invalid_quantity` (+`max_per_visit` si rebasa la regla), `idempotency_conflict`, `rate_limited`, `token_invalid`, `card_not_found`, `card_inactive`, `self_service_forbidden`, `no_active_campaign`, `too_soon` (+`retry_after_seconds`), `daily_limit`, `no_reward_available`, `not_reversible`, `already_reversed`, `requires_manual_review`, `would_go_negative`, `invalid_rules`, `contact_not_verified`, `contact_already_enrolled`, `business_not_found`, `not_enrolled`.

La UI traduce cada código a un mensaje claro en español (etapa 5).

## Flujos

**Acreditar visita**
1. Cliente abre su tarjeta → el servidor genera un token aleatorio, guarda su hash con `issue_scan_token` y muestra el QR (solo contiene el token; sin PII ni puntos).
2. Barista (sesión iniciada, sucursal asignada) escanea → `staff_claim_card` aparta la tarjeta 5 min y muestra nombre corto, contacto enmascarado, progreso, qué compras suman y el resultado de dar 1, 2… sellos.
3. Barista elige cuántos sellos, si la regla permite más de uno, y confirma → `add_stamp` con una llave de idempotencia generada al apartar la tarjeta (los reintentos reutilizan la misma llave).
4. PostgreSQL bloquea cliente, tarjeta y apartado, en ese orden; valida cantidad y frecuencia, consume el apartado, escribe ledger, emite recompensa si completa el ciclo y audita.

**Canjear**: el cliente pulsa “Canjear” en su teléfono (confirmación del cliente) → QR con propósito `redeem` → el barista lo escanea → `redeem_reward` (atómico, una recompensa por código).

## Prueba de carga local (2027-01-01)
50 negocios, 10,000 tarjetas y 140,150 movimientos. App, base y generador en la misma PC; mezcla de página pública, tarjeta, visitas, canjes, dueño y panel, con una pausa media de un segundo por usuario.

| Usuarios a la vez | Peticiones/s | Sellos/s | Visita completa p50 / p95 | Errores |
|---|---|---|---|---|
| 50 | 68 | 17 | 62 / 124 ms | 0 |
| 100 | 132 | 37 | 106 / 350 ms | 0 |
| 200 | 195 | 48 | 0.7 / 1.4 s | 1 conexión cortada |
| 400 | 244 | 62 | 2.2 / 3.0 s | 0 |

En todos los niveles cada saldo fue igual a su historial y cada sello confirmado quedó escrito una sola vez. Desde 200 usuarios los tiempos crecen más que el rendimiento: ahí empieza la fila en esta PC. Postgres usó cerca de un núcleo y a lo más 22 conexiones, sin esperas largas por candados; el proceso de Node no se midió por separado, así que no está demostrado que sea él lo primero que se satura.

**Estos números no predicen la nube**: ahí cambian el servidor, la red y el tamaño contratado. Antes de crecer hay que repetirla contra un proyecto de prueba en la nube.
