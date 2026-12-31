# Proyecto de demostración aislado

La demostración de Loyalty debe vivir en un proyecto Supabase **nuevo**. El proyecto con negocios reales se conserva sin borrar clientes, personal, Storage ni historial inmutable. No se debe ejecutar `supabase/demo/seed.sql` sobre ese proyecto.

## Estado de la base DEMO

En el proyecto nuevo `sbmgiltyeopellshnotq` hay dos empresas ficticias, Norte Barber Studio y Brisa Helados, con dos sucursales cada una y sin clientes inventados. El propietario tiene correo verificado y es `owner` activo en ambas. Al revisarlo aún no tenía segundo factor: debe activarlo desde Loyalty; el del dashboard de Supabase no cuenta. El proyecto anterior no se modificó.

Esa base también se cargó con los seeds anteriores: por empresa, 14 productos, 12 o 13 insumos con sus recetas, 1680 líneas de venta sintéticas y 60 gastos sintéticos. La app ya no los usa. `20270103110000_elimina_tablas_de_venta.sql` los borraría y por eso pide confirmación ([despliegue](despliegue.md)).

## Contenido preparado

- `supabase/demo/seed.sql`: las dos empresas, sus sucursales y su programa de sellos. Se puede repetir sin duplicar, va en una transacción y aborta si la base contiene otra empresa.
- `supabase/demo/verify.sql`: consulta de solo lectura para comprobar el resultado.
- `supabase/demo/attach-staff.sql`: vincula al propietario y a los responsables después de crear sus cuentas en Auth.
- Las empresas llevan `is_demo=true` y la consola avisa que son ficticias.

## Activación y pendientes

1. Hecho: proyecto nuevo creado, enlace CLI apuntando a `sbmgiltyeopellshnotq`, migraciones aplicadas y seed verificado. La contraseña de base y las claves se guardan **por separado**; no pegarlas en el chat ni versionarlas. Auth no copia automáticamente usuarios, contraseñas ni MFA del proyecto anterior.
2. Hecho: usuario propietario con correo verificado, vinculado como `owner` activo a ambas empresas. Pendiente: activar y verificar MFA de Supabase Auth desde Cuenta en Loyalty; el factor del dashboard no cuenta para la app. No guardar el UUID ni secretos en archivos versionados.
3. Opcionalmente, invitar dos cuentas de personal de prueba controladas por ti desde Auth; con sus UUID verificados, establecer también `app.demo_norte_manager_user_id` y `app.demo_brisa_manager_user_id` antes de ejecutar el script. Quedarán como responsables de Centro y Cholula. No fabricar correos personales ni dar acceso público a la consola.
4. Configurar un despliegue **separado** para la demo con URL/clave pública del proyecto nuevo (variables de Hostinger, nunca `.env.local` versionado). Cada empresa usa su propia ruta, por ejemplo `/c/norte-barber-studio`. Mantener `businesses.customer_enrollment_open = false` en el negocio de la demo hasta contar con aviso de privacidad y consentimiento específicos (ADR-033; solo `service_role` o una migración la cambian). No sustituir sin coordinación el despliegue que aún atiende las rutas del piloto.
5. Validar inicio de sesión, selección entre empresas y sucursales, un sello, un canje y el aislamiento de datos.

## Verificación antes de publicar

- El proyecto viejo sigue ligado a sus clientes y conserva sus rutas antiguas; no se borran ni renombran datos reales.
- `norte-barber-studio` no puede leer `brisa-helados` y viceversa mediante sesión de personal.
- El aviso global de demostración se mantiene visible.
