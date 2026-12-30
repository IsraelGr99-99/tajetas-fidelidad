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
| `products` | Catálogo con precio y elegibilidad. Sin uso al sumar sellos desde ADR-041; pendiente de retirar | editable por admin |
| `purchases`, `purchase_items` | Ticket pseudonimizado (HMAC del folio) y partidas con precio congelado. Solo visitas anteriores a ADR-041 | estado de compra cambia solo por reverso |
| `ledger_events` | `earn`, `reward_issued`, `redeem`, `reverse`, `manual_adjustment` | **append-only** |
| `scan_tokens` | Hash de códigos QR temporales (≤10 min, un uso) | consumo atómico |
| `nfc_devices` | Identificador público del sello físico → sucursal | editable por admin |
| `private.platform_admins` | Quién administra la plataforma (ADR-038) | solo por SQL directo |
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

Todas devuelven `jsonb`: `{ "ok": true, ... }` o `{ "ok": false, "code": "<código>" }`. Solo el rol `authenticated` puede ejecutarlas, con una excepción: `get_public_business`, que también ejecuta `anon`.

| Función | Quién | Entrada | Éxito |
|---|---|---|---|
| `get_public_business(slug)` | cualquiera, sin sesión | enlace exacto | nombre, colores, logotipo, textos, datos de privacidad y si el registro está abierto; `not_found` si no existe |
| `enroll_customer(slug, display_name, privacy_version)` | cliente con canal verificado en Auth | `privacy_version` = fecha `AAAA-MM-DD` del aviso aceptado | `card_id`, saldos |
| `get_my_card(slug)` | cliente | — | tarjeta, programa con sus textos, contacto enmascarado, historial (sin actores ni hashes) |
| `issue_scan_token(card_id, purpose, token_hash, ttl)` | dueño de la tarjeta | `purpose`: `identify`/`redeem`, TTL 30–300 s | `expires_at` |
| `staff_lookup_card(branch_id, token_hash)` | personal de la sucursal | — | datos mínimos y enmascarados; no consume el código |
| `add_stamp(branch_id, hold_hash, quantity, idem_key)` | personal de la sucursal, con el apartado que él mismo escaneó | `quantity`: 1 al máximo por visita de la regla vigente | `replayed`, `event_id`, `card_id`, `stamps_added`, `rewards_issued`, `stamps_balance`, `rewards_balance`, `stamps_required` |
| `record_earn(branch_id, idem_key, purchase_ref_hash, items, token_hash?, card_id?, nfc_public_id?)` | personal (con QR) o gerente+ (sin QR) | **La app ya no la usa** (ADR-041). `items`: `[{product_id, quantity, complimentary?}]` | `event_id`, `stamps_added`, `rewards_issued`, saldos |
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
| `delete_my_customer_data(slug)` | cliente | — | anonimiza y borra códigos QR |
| `request_staff_login_code(email, client_hash)` | **solo servidor** (`service_role`) | — | `eligible` (la UI no lo revela) |
| `staff_claim_card(branch, qr_hash, hold_hash)` / `staff_release_hold(hold_hash)` | personal de la sucursal | — | datos mínimos y apartado de 5 min |
| `my_card_status(card, token_hash?)` | dueño de la tarjeta | — | versión, saldos, estado del QR, último movimiento |
| `staff_catalog(business)` | personal | — | catálogo por popularidad (sin costos) |
| `admin_catalog` / `upsert_product_variant` / `bulk_upsert_product_variants` | admin, owner | hasta 1000 renglones | catálogo de administración; el costo guardado ya no se edita ni se muestra |

### Panel de plataforma (ADR-038)

Solo para quien está activo en `private.platform_admins`, con `aal2` y factor verificado. Rechazos comunes: `not_authenticated`, `mfa_required`, `forbidden`, `rate_limited`, `not_found`, `invalid_request`.

| Función | Éxito | Rechazos propios |
|---|---|---|
| `get_platform_context()` (cualquier sesión) | `is_admin`, `mfa_pending`, `mfa_enrolled` | — |
| `platform_list_businesses(search?, limit, offset)` | `total` y negocios con conteos; máximo 50 por página | — |
| `platform_get_business(business)` | configuración, programa, invitación y conteos | — |
| `platform_create_business(name, slug, branch, stamps, reward, owner_name, owner_email)` | `business_id`, `slug`; crea negocio, sucursal, programa e invitación en una transacción | `slug_taken`, `owner_is_platform_admin` |
| `platform_reissue_owner_invitation(business, name, email)` | invitación nueva; revoca la anterior | `owner_exists`, `owner_is_platform_admin`, `staff_exists`, `invitation_exists` |
| `platform_revoke_owner_invitation(business)` | — | `owner_exists`, `invitation_closed` |
| `platform_set_enrollment(business, open, legal_reviewed)` | — | `privacy_incomplete`, `legal_review_required` |
| `platform_change_slug(business, slug)` | `slug`, `previous_slug` | `has_cards`, `slug_taken` |
| `platform_clear_demo(business)` | — | — |

`get_staff_context()` agrega `pending_invitations: true` si la persona ya es personal de un negocio y la invitaron a otro; la app reclama entonces la invitación.

### Módulos retirados (ADR-035)

Las RPC de caja, inventario, recetas, ventas importadas, gastos y tablero operativo siguen en la base, pero ni `anon` ni `authenticated` pueden ejecutarlas (`20261222120000_retirar_modulos_cafeteria.sql`). Sus tablas y datos no se tocaron. La app no las llama.

### Códigos de rechazo

`not_authenticated`, `forbidden`, `not_found`, `invalid_request`, `invalid_items`, `invalid_quantity` (+`max_per_visit` si rebasa la regla), `idempotency_conflict`, `rate_limited`, `token_invalid`, `nfc_invalid`, `card_not_found`, `card_inactive`, `self_service_forbidden`, `no_active_campaign`, `duplicate_purchase`, `not_eligible`, `too_soon` (+`retry_after_seconds`), `daily_limit`, `no_reward_available`, `not_reversible`, `already_reversed`, `requires_manual_review`, `would_go_negative`, `invalid_rules`, `contact_not_verified`, `contact_already_enrolled`, `business_not_found`, `not_enrolled`.

La UI traduce cada código a un mensaje claro en español (etapa 5).

## Flujos

**Acreditar visita**
1. Cliente abre su tarjeta → el servidor genera un token aleatorio, guarda su hash con `issue_scan_token` y muestra el QR (solo contiene el token; sin PII ni puntos).
2. Barista (sesión iniciada, sucursal asignada) escanea → `staff_claim_card` aparta la tarjeta 5 min y muestra nombre corto, contacto enmascarado, progreso, qué compras suman y el resultado de dar 1, 2… sellos.
3. Barista elige cuántos sellos, si la regla permite más de uno, y confirma → `add_stamp` con una llave de idempotencia generada al apartar la tarjeta (los reintentos reutilizan la misma llave).
4. PostgreSQL bloquea cliente, tarjeta y apartado, en ese orden; valida cantidad y frecuencia, consume el apartado, escribe ledger, emite recompensa si completa el ciclo y audita.

**Canjear**: el cliente pulsa “Canjear” en su teléfono (confirmación del cliente) → QR con propósito `redeem` → el barista lo escanea → `redeem_reward` (atómico, una recompensa por código).

**NFC**: el sello abre `https://…/s/<public_id>`; la app usa ese id solo para preseleccionar la sucursal y lo envía como `nfc_public_id`. Sin empleado autenticado y QR válido no hay sello. `add_stamp` no recibe `nfc_public_id`. Ver `docs/nfc-sello.md`.
