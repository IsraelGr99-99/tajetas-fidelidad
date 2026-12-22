# Hoja de ruta y criterios de aceptación

| # | Etapa | Estado | Criterio de aceptación verificable |
|---|---|---|---|
| 1 | Fundamentos y documentación | ✅ hecho | `npm run check`, `npm run build` y `npm run test:e2e` pasan; landing accesible (contraste AA, teclado, sin scroll horizontal en móvil) |
| 2 | Esquema, migraciones y ledger | ✅ hecho | Migraciones aplicadas en Supabase con `db lint` sin errores; pruebas de reglas, RLS, idempotencia y append-only en PGlite |
| 3 | Auth, roles, empresa y sucursal | ✅ hecho | Login/logout del personal, `proxy.ts` de sesión, contexto de roles (`get_staff_context`), selección de sucursal, páginas de “sin acceso”. **Falta**: alta de personal desde la UI (etapa 5, administración) y MFA |
| 4 | Registro de clientes y QR | ✅ hecho | Acceso con OTP por correo (teléfono listo tras activar SMS), alta con aviso de privacidad, tarjeta con sellos e historial, QR temporal de identificación y de canje, HMAC de ticket, mensajes por código de error. **Falta**: prueba manual de envío real de correo |
| 5 | Flujos de empleado y cliente | ✅ hecho | Visita y canje con QR; bitácora y reversos con motivo; administración con resumen real, catálogo, campaña versionada, personal por invitación, sucursales, búsqueda de clientes y ajustes; baja de cuenta del cliente. **Falta**: e2e con sesión real (requiere cuentas de prueba) |
| 5b | Rediseño y finanzas | ✅ hecho | Navegación con rutas cortas y barra unificada con apartado; tarjeta en vivo; importación Excel/CSV de catálogo, ventas POS y gastos; costos; panel de ventas, ganancias, gastos y sucursales; datos DEMO rotulados; código del personal solo a correos autorizados |
| 5c | Caja e inventario | 🟡 migración en pruebas | Venta transaccional con receta, existencias por sucursal, alertas de mínimo, conteo Excel/CSV, reporte por empleado y calculadora de precios. Migración aplicada en Supabase de pruebas; pendientes validación con personal real, enlace caja-fidelidad, devoluciones/cortes, conciliación de pagos y prueba de impresora real. |
| 5d | Módulos por negocio (ADR-034) | 🟡 en rama `fase1/congelar-modulos` | Caja, inventario/recetas y finanzas quedan congelados fuera de la v1 detrás de `businesses.enabled_modules`; Café Nómada conserva los tres. Las RPC rechazan con `module_disabled`, la consola oculta las secciones y responde 404 por URL. Activarlos por negocio desde el panel de plataforma queda para la fase 2. |
| 6 | QR y NFC | ⏳ | Ruta `/s/<public_id>`; QR con rotación automática; alta de sellos NFC en admin |
| 7 | Apple Wallet y Google Wallet | 🟡 Google ✅ · Apple ⏳ | Adaptadores con estado “no configurado”; con credenciales: pase firmado, web service de Apple, objeto de Google actualizado al cambiar el ledger |
| 8 | Auditoría, hardening y despliegue | 🟡 auditoría y correcciones ✅ · despliegue ⏳ | Auditoría independiente sin hallazgos altos abiertos; pruebas de concurrencia en Supabase; CSP con nonce; plan de despliegue aprobado |

## Antes del piloto
- [x] Respaldar esquema y datos, incluido Storage, antes de aplicar `20261030100000_loyalty_card_branding.sql` y `20261030110000_fix_storage_photo_path_scoping.sql`. Los archivos se crearon y verificaron el 27 de octubre en `.local-backups/pre-card-photos-20261027-*.sql`; el propietario informó que aplicó ambas migraciones al Supabase de pruebas (la CLI del agente no pudo confirmarlo directamente).
- [ ] Probar subida real de logo, cambio de colores y foto de producto con owner autenticado después de las migraciones.
- [ ] Definir proveedor de cobro presencial compatible con México. Stripe Terminal no está disponible para el piloto de Puebla; mientras tanto tarjeta en caja es registro manual de un cobro externo, no cobro integrado.
- [x] Aplicar y verificar la migración `20261028130000_inventory_checkout.sql` en Supabase de pruebas.
- [ ] Validar caja e inventario con owner/admin y personal de caja; cargar recetas y conteos reales por sucursal.
- [x] Respaldar y aplicar `20261029130000_product_images_and_stock_reasons.sql` en Supabase de pruebas; historial remoto confirmado.
- [ ] Probar foto real, producto sin ingrediente y venta confirmada en móvil/escritorio con sesión de owner/caja.
- [ ] Definir modelo y conexión de impresora ESC/POS, implementar transporte y probar tickets/corte en sucursal.
- [ ] Definir proceso de devoluciones, cancelaciones, corte de caja y conciliación caja ↔ fidelidad ↔ POS externo.
- [ ] Aplicar `20261218120000_modulos_por_negocio.sql` junto con el despliegue de la app (no antes ni después) y verificar que `cafe-nomada` quede con `{pos,inventory,finance}`; respaldar antes.
- [ ] Precios y catálogo reales de Café Nómada (el seed usa precios de ejemplo).
- [ ] Logotipo oficial.
- [ ] SMTP con dominio verificado.
- [ ] Aviso de privacidad revisado legalmente (borrador en `/privacidad` con datos “por completar”).
- [ ] Pruebas con personal real en la sucursal (QR con cámara del dispositivo de barra).
- [ ] Respaldo y monitoreo de la base (PITR o respaldos diarios).

## Antes de producción
- [ ] Auditoría de seguridad independiente y corrección de hallazgos.
- [ ] Concurrencia probada con varias conexiones.
- [ ] MFA para owner/admin.
- [ ] Emisión pública aprobada en Google Wallet; certificados de Apple vigentes con alertas de caducidad.
- [ ] Limpieza programada de tokens y ventanas de rate limit.
