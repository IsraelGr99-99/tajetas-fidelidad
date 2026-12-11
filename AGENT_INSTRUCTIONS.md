# Instrucciones del agente — Adaptadores Apple Wallet y Google Wallet

## Rama y alcance

- Worktree: `C:\Users\PC2\.codex\worktrees\wallet-adapters\fidelidad`
- Rama: `feat/wallet-adapters`
- Base de integración: `integration`
- Responsable: modelo/agente asignado por el usuario.

Prepara interfaces server-only para Wallet sin afirmar que existe una integración real hasta contar con credenciales, pruebas y emisión verificada.

## Objetivos

- Definir una interfaz común para estado, emisión, actualización y errores.
- Implementar validación de configuración para Apple Wallet y Google Wallet.
- Mantener credenciales y llaves privadas exclusivamente en servidor/secret manager.
- Responder honestamente `not configured` o `not implemented` cuando corresponda.
- Documentar Pass Type ID, certificados Apple, issuer y cuenta de servicio Google.
- Preparar serial estable y actualización basada en ledger, sin generar tokens falsos.

## Archivos permitidos

- `src/server/wallets/**`
- `docs/wallets.md` o documentación relacionada.
- `.env.example` solo para nombres de variables, nunca valores reales.

No modifiques UI, migraciones ni autenticación.

## Criterios de aceptación

- Ninguna llave privada, JWT, certificado o secreto en Git o frontend.
- No emitir `.pkpass` ni enlaces de Google Wallet ficticios.
- Errores tipados y seguros, sin filtrar credenciales.
- Interfaces aptas para pruebas de contrato y reintentos idempotentes.
- Separar claramente modo de prueba, no configurado y producción.

## Validación y entrega

Ejecuta `git diff --check`, typecheck, lint y build cuando estén disponibles. Revisa logs, seriales, idempotencia y manejo de errores de proveedores. Haz commit en esta rama. No integres a `integration`; entrega commit, archivos, checks y riesgos.
