# Demo guiada de Loyalty

La portada puede ser pública; la consola del Supabase de pruebas actual debe permanecer bajo inicio de sesión y acceso por invitación. Las cuentas de clientes de prueba pueden contener datos personales y no forman parte de los datos ficticios. No entregar acceso de propietario o administrador a prospectos.

## Qué enseñar en cinco minutos

1. Entra como propietario y abre `/inicio`: muestra qué falta para empezar.
2. En **Programa**, enseña la recompensa, cuántos sellos pide y qué compras suman.
3. En **Marca**, cambia colores y textos y descarga el código QR para el mostrador.
4. Con una cuenta de prueba controlada, muestra la tarjeta del cliente; en **Barra**, escanéala y da un sello. Ese sello queda en el historial: no es una simulación.
5. En **Movimientos**, revierte ese sello con un motivo.

El seed (`supabase/seed.sql`) trae un negocio neutro; para dos negocios ficticios completos usa la [demo aislada](demo-aislada.md).

## Antes de compartir un enlace

- Verifica `npm run check` y `npm run build`, configuración de dominio HTTPS, Auth redirects, SMTP, CAPTCHA y MFA de propietarios.
- Revisa privacidad y datos existentes en el proyecto de pruebas; nunca uses una cuenta con acceso a información personal para una visita externa.
- Valida registro, correo, QR, sellos y canjes con cuentas de prueba. Distingue el resultado real de lo que todavía está no configurado.
- No presentes Apple Wallet como función disponible. Consulta [despliegue](despliegue.md) y [seguridad](seguridad.md).
