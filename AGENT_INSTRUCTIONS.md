# Instrucciones del agente — Auth, roles y autorización

## Rama y alcance

- Worktree: `C:\Users\PC2\.codex\worktrees\auth-roles\fidelidad`
- Rama: `feat/auth-roles`
- Base de integración: `integration`
- Responsable: modelo/agente asignado por el usuario.

Implementa la base de autenticación y autorización multiempresa/multisucursal. La autorización debe verificarse en servidor y en base de datos; la UI no es un límite de seguridad.

## Objetivos

- Definir contratos tipados para sesión, usuario, empresa, sucursal y rol.
- Soportar registro/verificación usando correo o teléfono, sin exigir ambos.
- Crear helpers server-only para obtener sesión y contexto autorizado.
- Aplicar autorización por objeto para negocio, sucursal, cliente y evento.
- Minimizar PII y evitar exponer `service_role` al navegador.
- Documentar configuración de proveedores de Auth de Supabase.

## Archivos permitidos

- `src/server/**`, `src/lib/**` o equivalentes server-only.
- `supabase/**` solo si una política o función de autorización es indispensable.
- `docs/**` y `.env.example` para documentación/configuración.

No modifiques la landing, los portales, Wallet ni el ledger salvo contratos estrictamente necesarios.

## Criterios de aceptación

- No confiar en `business_id`, `branch_id`, rol o customer id enviados por el cliente.
- Denegar por defecto cuando falta sesión, membresía o sucursal asignada.
- No registrar tokens completos, códigos OTP ni PII innecesaria.
- Separar claramente cliente autenticado, empleado y administración.
- Tests o matriz de autorización para casos permitidos y denegados.

## Validación y entrega

Ejecuta `git diff --check`, typecheck, lint y build cuando estén disponibles. Revisa IDOR/BOLA, enumeración de clientes, escalamiento de rol, cookies/sesiones y RLS. Haz commit en esta rama. No integres a `integration`; entrega commit, archivos, checks y riesgos.
