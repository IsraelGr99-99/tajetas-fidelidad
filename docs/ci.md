# Integración continua y protección de `main`

El flujo vive en `.github/workflows/ci.yml` (ADR-031). Corre en cada *pull request* y en cada *push* a `main`.

## Qué revisa

| Job (nombre del check) | Pasos | Falla si… |
|---|---|---|
| `Check, build y e2e` | `npm ci`, `npm run check` (tsc + eslint + vitest con PGlite), `npm run build`, Chromium de Playwright y `npm run test:e2e` con `CI=true` | Cualquier paso falla. Si fallan las e2e, sube `playwright-report/` y `test-results/` como artefacto (7 días) |
| `npm audit (alto o crítico)` | `npm audit --audit-level=high` | Hay una vulnerabilidad alta o crítica, aunque sea de desarrollo |
| `Detección de secretos (gitleaks)` | gitleaks 8.30.1 (binario oficial, SHA-256 verificado) sobre **todo** el historial | Encuentra algo con forma de secreto. La salida va con `--redact` |

- **Sin secretos ni Supabase.** El workflow no lee `secrets.*`, no tiene `.env.local` y no se conecta a ningún proyecto de Supabase. Las e2e que necesitan Supabase (`credenciales inválidas…`, `código por correo…` en `tests/e2e/staff-auth.spec.ts`) se omiten solas porque faltan `NEXT_PUBLIC_SUPABASE_URL` o `SUPABASE_SECRET_KEY`. No agregues secretos del proyecto real a GitHub: ahí hay datos de negocios reales. Para cubrir esos flujos, usar Supabase local con Docker (H-23).
- **Formularios de acceso.** Sin configuración pública de Supabase, `/entrar` y `/c/[slug]/tarjeta/acceso` muestran el estado honesto de "no configurado" en lugar del formulario. `tests/e2e/env.ts` detecta ese caso. Las pruebas que validan el formulario en el navegador (`valida el correo…`, `correo por defecto…`, `validación local: campos vacíos`) se omiten en la CI, y en su lugar corren dos pruebas que comprueban el estado no configurado. Con `.env.local` local se ejecutan las originales. Hoy la CI no cubre esa validación del formulario; recuperarla requiere Supabase local (H-23).
- **Permisos mínimos:** `contents: read`. `actions/checkout` no deja credenciales guardadas (`persist-credentials: false`).
- **Concurrencia:** un push nuevo a un PR cancela la ejecución anterior del mismo PR. En `main` no se cancela, para que cada commit fusionado conserve su resultado.
- **Node 22** (igual que `engines`), con caché de npm.
- `npm audit` puede quedar en rojo hasta fusionar la actualización de Next (H-01, H-24). Es intencional: no lo desactives ni bajes el umbral para que pase.

### Si gitleaks marca algo

1. Si es un secreto real: **rótalo primero** en el proveedor. Borrarlo del código no basta, porque sigue en el historial.
2. Si es un falso positivo (por ejemplo, una llave de ejemplo documentada), agrega su *fingerprint* a un archivo `.gitleaksignore` en la raíz con una línea de comentario que explique por qué. No relajes las reglas generales.

## Protección de rama de `main` (lo configura Israel en GitHub)

Esto **no** está configurado por la CI ni por ningún agente. Hazlo a mano cuando la rama `main` exista en GitHub y el workflow haya corrido al menos una vez (GitHub solo ofrece como obligatorios los checks que ya vio).

1. En el repositorio: **Settings → Rules → Rulesets → New ruleset → New branch ruleset**. Si prefieres la opción clásica, **Settings → Branches → Add branch protection rule** tiene las mismas opciones.
2. **Ruleset name:** `proteger-main`. **Enforcement status:** `Active`.
3. **Target branches → Add target → Include by pattern:** `main`.
4. Activa:
   - **Restrict deletions.**
   - **Block force pushes.**
   - **Require a pull request before merging**:
     - *Required approvals:* `1`. Si trabajas solo, GitHub no deja aprobar tu propio PR. En ese caso deja `0` y conserva el PR obligatorio y los checks.
     - *Dismiss stale pull request approvals when new commits are pushed.*
     - *Require conversation resolution before merging.*
   - **Require status checks to pass**:
     - *Require branches to be up to date before merging.*
     - Agrega los tres checks: `Check, build y e2e`, `npm audit (alto o crítico)` y `Detección de secretos (gitleaks)`.
   - Opcional: **Require linear history**, si quieres fusionar solo con *squash* o *rebase*.
5. **Bypass list:** déjala vacía. Si necesitas una salida de emergencia, agrégate solo a ti con modo *For pull requests only*.
6. Guarda y prueba con un PR que rompa algo a propósito, como una prueba fallida. El botón de fusionar debe quedar bloqueado.

Opcional, en **Settings → Code security**: activa *Secret scanning* y *Push protection*. Son gratuitos en repositorios públicos; en privados dependen del plan. Activa también *Dependabot alerts*.

## Falsos positivos de gitleaks

`.gitleaksignore` lista huellas exactas (`commit:archivo:regla:línea`) de coincidencias revisadas a mano que no son secretos. No se desactivan reglas ni rutas completas. Antes de agregar una huella, revisa el contenido sin copiar el valor y anota aquí el motivo.

| Fecha | Huella | Motivo |
|---|---|---|
| 2026-12-18 | `79e3927…:src/server/wallets/config.ts:private-key:119` | Validación de formato con el texto literal del encabezado PEM; no contiene llave. Solo en la etiqueta archivada `wallet-adapters`. |
| 2026-12-30 | `12c245d…:src/actions/bar.test.ts:generic-api-key:14` | Identificador inventado del campo `idempotencyKey` en una prueba unitaria; no es una credencial. Aprobado por Israel. |
| 2026-12-31 | `3d179ff…:docs/cobros.md:curl-auth-header:75` | Texto de relleno `TU_SECRETO` en el comando de ejemplo de la conciliación diaria; no es una credencial. Aprobado por Israel. |
