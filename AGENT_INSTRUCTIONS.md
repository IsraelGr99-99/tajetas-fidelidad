# Instrucciones del agente — Portal cliente y consola empleado

## Rama y alcance

- Worktree: `C:\Users\PC2\.codex\worktrees\client-employee\fidelidad`
- Rama: `feat/client-employee`
- Base de integración: `integration`
- Responsable: modelo/agente asignado por el usuario.

Construye la primera vertical de interfaz para cliente y empleado, preparada para conectar API segura sin simular datos reales.

## Objetivos

- Portal cliente móvil con registro/verificación por un canal, tarjeta, progreso e historial.
- Consola empleado con búsqueda/lectura de tarjeta, confirmación de compra y canje.
- Estados explícitos de carga, vacío, error, sin permisos, demo y backend no configurado.
- Accesibilidad de teclado, foco visible, etiquetas semánticas y contraste suficiente.
- Español de México, MXN y America/Mexico_City.
- No mostrar PII innecesaria al empleado.

## Archivos permitidos

- `src/app/cliente/**`
- `src/app/empleado/**`
- Componentes UI propios dentro de `src/components/**`
- Estilos compartidos y documentación si son necesarios.

No modifiques migraciones, RPC, autenticación ni adaptadores Wallet.

## Criterios de aceptación

- Acciones de acreditar/canjear no aparentan éxito sin respuesta real del servidor.
- No calcular saldo final como fuente de verdad en el navegador.
- Confirmación visible antes de acreditar o canjear.
- Errores de duplicado, mala conexión y falta de permiso tienen estados distintos.
- No incluir clientes, compras o métricas inventadas como si fueran producción.
- Responsive mobile-first y navegación usable con teclado.

## Validación y entrega

Ejecuta `git diff --check`, typecheck, lint y build cuando estén disponibles. Revisa accesibilidad básica y estados de error. Haz commit en esta rama. No integres a `integration`; entrega commit, archivos, checks y riesgos.
