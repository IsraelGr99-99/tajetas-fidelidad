# Integración continua y protección de `main`

El flujo vive en `.github/workflows/ci.yml` (ADR-031 y ADR-051). Corre en cada *pull request* y en cada *push* a `main`.

## Qué revisa

| Job (nombre del check) | Pasos | Falla si… |
|---|---|---|
| `Check, build y e2e` | `npm ci`, `npm run check` (tsc + eslint + vitest con PGlite), `npm run build`, Chromium de Playwright y `npm run test:e2e` con `CI=true` | Cualquier paso falla. Si fallan las e2e, sube `playwright-report/` y `test-results/` como artefacto (7 días) |
| `Recorridos con Supabase local` | Supabase local desechable con todas las migraciones y la semilla, `db lint`, build con esa base y todas las e2e | Una migración no aplica desde cero, falta la semilla, una función SQL tiene un error o aviso, o falla una prueba. Solo sube capturas de pantalla (7 días) |
| `npm audit (alto o crítico)` | `npm audit --audit-level=high` | Hay una vulnerabilidad alta o crítica, aunque sea de desarrollo |
| `Detección de secretos (gitleaks)` | gitleaks 8.30.1 (binario oficial, SHA-256 verificado) sobre **todo** el historial | Encuentra algo con forma de secreto. La salida va con `--redact` |

- **Sin secretos ni proyectos reales.** El workflow no lee `secrets.*`, no tiene `.env.local` y no se conecta a ningún Supabase en la nube. No agregues secretos del proyecto real a GitHub.
- **Con y sin base.** `Check, build y e2e` corre sin Supabase y comprueba el estado honesto de "no configurado"; `Recorridos con Supabase local` corre las mismas pruebas con una base real y, además, los recorridos críticos. Lo que se omite en cada uno está en la tabla de abajo.
- **PR desde un fork.** El evento es `pull_request`, nunca `pull_request_target`: su código corre con un token de solo lectura y sin secretos. Las únicas llaves que puede ver son las de una base vacía que desaparece con el runner.
- **Permisos mínimos:** `contents: read`. `actions/checkout` no deja credenciales guardadas (`persist-credentials: false`).
- **Concurrencia:** un push nuevo a un PR cancela la ejecución anterior del mismo PR. En `main` no se cancela, para que cada commit fusionado conserve su resultado.
- **Node 22** (igual que `engines`), con caché de npm.
- `npm audit` puede quedar en rojo hasta fusionar la actualización de Next (H-01, H-24). Es intencional: no lo desactives ni bajes el umbral para que pase.

### Qué se omite y por qué

59 pruebas anteriores y 5 recorridos, cada una en `movil` y `escritorio`: 128 en total.

| Motivo | Sin Supabase | Con Supabase |
|---|---|---|
| Solo aplica al otro tamaño de pantalla (`landing.spec.ts`) | 6 | 6 |
| Necesita Supabase configurado (6 pruebas) | 12 | 0 |
| Recorridos críticos (5 pruebas) | 10 | 0 |
| Comprueba el estado sin configurar (4 pruebas) | 0 | 8 |
| **Omitidas / ejecutadas** | **28 / 100** | **14 / 114** |

### Recorridos con Supabase local

`tests/e2e/recorridos.spec.ts` (ayudas en `base-local.ts`) cubre: registro del dueño con segundo paso, diseño, regla y apertura a clientes; tarjeta del cliente, sellos y canje con la cámara; separación entre negocios, también llamando directo a la API; límites del personal; y entrada del administrador de plataforma. Cada prueba crea sus propios datos, así que pueden correr a la vez y repetirse.

Crean cuentas y abren el registro de negocios. Por eso solo se activan si existe `E2E_DB_CONTAINER` y todas las direcciones son de este equipo: con el `.env.local` de un proyecto en la nube se omiten.

Para correrlos en tu equipo, con Docker y Supabase CLI 3.8.0 en el PATH (Git Bash):

```bash
export CI_SUPABASE_PORT_BASE=34510 GITHUB_ENV=../supabase-ci.env   # puertos 34510 a 34514
node scripts/ci-supabase.mjs preparar ../supabase-ci
(cd ../supabase-ci && supabase start --exclude realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor > /dev/null)
node scripts/ci-supabase.mjs comprobar ../supabase-ci
node scripts/ci-supabase.mjs entorno ../supabase-ci > /dev/null
set -a; . ../supabase-ci.env; NEXT_PUBLIC_APP_URL=http://localhost:3100; set +a
npm run build && npx playwright test recorridos
(cd ../supabase-ci && supabase stop --no-backup) && rm -r ../supabase-ci ../supabase-ci.env
```

La copia de `config.toml` cambia el `project_id`, los puertos y los límites de envío de correos; el archivo del repositorio no se toca.

**Para subir de versión la CLI**, cambia juntos `SUPABASE_CLI_VERSION` y `SUPABASE_CLI_SHA256` con el valor de `checksums.txt` en su [release](https://github.com/supabase/cli/releases). La versión fija también las imágenes de Docker.

**Si falla**, baja el artefacto `recorridos-…` con las capturas y repite el recorrido en tu equipo: ahí sí se guarda la traza.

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
     - Agrega los checks `Check, build y e2e`, `npm audit (alto o crítico)` y `Detección de secretos (gitleaks)`. Agrega también `Recorridos con Supabase local` cuando lleve varios PR seguidos en verde.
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
