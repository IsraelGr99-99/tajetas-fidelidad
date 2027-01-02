# Hoja de ruta y criterios de aceptación

| # | Etapa | Estado | Criterio de aceptación verificable |
|---|---|---|---|
| 1 | Fundamentos y documentación | ✅ hecho | `npm run check`, `npm run build` y `npm run test:e2e` pasan; landing accesible (contraste AA, teclado, sin scroll horizontal en móvil) |
| 2 | Esquema, migraciones y ledger | ✅ hecho | Migraciones aplicadas en Supabase con `db lint` sin errores; pruebas de reglas, RLS, idempotencia y append-only en PGlite |
| 3 | Auth, roles, empresa y sucursal | ✅ hecho | Login/logout del personal, `proxy.ts` de sesión, contexto de roles (`get_staff_context`), selección de sucursal, páginas de “sin acceso”. **Falta**: alta de personal desde la UI (etapa 5, administración) y MFA |
| 4 | Registro de clientes y QR | ✅ hecho | Acceso con OTP por correo (teléfono listo tras activar SMS), alta con aviso de privacidad, tarjeta con sellos e historial, QR temporal de identificación y de canje, mensajes por código de error. **Falta**: prueba manual de envío real de correo |
| 5 | Flujos de empleado y cliente | ✅ hecho | Visita y canje con QR; bitácora y reversos con motivo; administración con resumen real, programa versionado, personal por invitación, sucursales, búsqueda de clientes y ajustes; baja de cuenta del cliente. **Falta**: e2e con sesión real (requiere cuentas de prueba) |
| 5b | Rediseño | ✅ hecho | Navegación con rutas cortas y barra unificada con apartado; tarjeta en vivo; código del personal solo a correos autorizados |
| 5c | Caja, inventario, catálogo y finanzas | ❌ retirado | El producto es solo sellos (ADR-035, ADR-041, ADR-042). Falta aplicar en la nube las migraciones de retiro |
| 6 | NFC | ❌ retirado | ADR-042 |
| 7 | Apple Wallet y Google Wallet | 🟡 Google ✅ · Apple: código listo, sin licencia ni prueba en iPhone | Adaptadores con estado “no configurado”; con credenciales: pase firmado, web service de Apple, objeto de Google actualizado al cambiar el ledger |
| 8 | Auditoría, hardening y despliegue | 🟡 auditoría y correcciones ✅ · despliegue ⏳ | Auditoría independiente sin hallazgos altos abiertos; pruebas de concurrencia en Supabase; CSP con nonce; plan de despliegue aprobado |

## Antes de abrir al público
- [x] Respaldar esquema y datos, incluido Storage, antes de aplicar `20261030100000_loyalty_card_branding.sql` y `20261030110000_fix_storage_photo_path_scoping.sql`. Los archivos se crearon y verificaron el 27 de octubre en `.local-backups/pre-card-photos-20261027-*.sql`; el propietario informó que aplicó ambas migraciones al Supabase de pruebas (la CLI del agente no pudo confirmarlo directamente).
- [ ] Probar subida real de logo y cambio de colores con owner autenticado.
- [ ] Por cada negocio: nombre, logotipo, colores, textos y programa reales ([personalizar un negocio](personalizar-negocio.md)).
- [ ] SMTP con dominio verificado.
- [ ] Aviso de privacidad revisado legalmente (borradores en `/privacidad` y `/c/<slug>/privacidad`).
- [ ] Pruebas con personal real en la sucursal (QR con cámara del dispositivo de barra).
- [ ] Respaldo y monitoreo de la base (PITR o respaldos diarios).

## Antes de producción
- [ ] Auditoría de seguridad independiente y corrección de hallazgos.
- [ ] Concurrencia probada con varias conexiones.
- [ ] MFA para owner/admin.
- [ ] Emisión pública aprobada en Google Wallet; certificados de Apple vigentes con alertas de caducidad.
- [ ] Limpieza programada de tokens y ventanas de rate limit.
