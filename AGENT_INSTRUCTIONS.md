# Instrucciones del agente — Ledger y transacciones

## Rama y alcance

- Worktree: `C:\Users\PC2\.codex\worktrees\supabase-ledger\fidelidad`
- Rama: `feat/supabase-ledger`
- Base de integración: `integration`
- Responsable: modelo/agente asignado por el usuario.

Implementa el núcleo transaccional de fidelidad en Supabase. El backend es la única fuente de verdad.

## Objetivos

- Completar migraciones versionadas para `earn`, `redeem`, `reverse` y `manual_adjustment`.
- Mantener un ledger append-only; nunca resolver el saldo con un contador editable.
- Hacer los canjes atómicos, idempotentes y protegidos contra saldo negativo o doble gasto.
- Validar empresa, sucursal, campaña vigente, actor autorizado y cliente antes de escribir.
- Impedir sellos por cortesías, devoluciones, anulaciones o bebidas gratuitas.
- Conservar versión de campaña e historial de reglas.

## Archivos permitidos

- `supabase/**`
- `docs/**` únicamente para documentación de verificación y decisiones del módulo.

No modifiques `src/**`, `package.json` ni migraciones de otros módulos sin documentar el motivo.

## Criterios de aceptación

- Restricción única para `business_id + idempotency_key`.
- Huella de payload para detectar reutilización de idempotency key con datos distintos.
- Locks transaccionales para canje y reversión.
- Reversión append-only, nunca `UPDATE` destructivo del evento original.
- Permisos por negocio y sucursal; `service_role` solo en backend protegido.
- Errores seguros, sin revelar PII ni secretos.
- Smoke tests SQL o instrucciones reproducibles para ejecutarlos contra Supabase.

## Validación y entrega

Ejecuta `git diff --check` y, si existen dependencias, lint/typecheck/build. Revisa SQL con especial atención a RLS, `SECURITY DEFINER`, `search_path`, concurrencia y escalamiento de privilegios. Haz commit en esta rama con un mensaje claro. No integres a `integration`; entrega el commit, archivos modificados, checks y riesgos pendientes.
