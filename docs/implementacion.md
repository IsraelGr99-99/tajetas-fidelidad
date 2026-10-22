# Guía de configuración externa

## Supabase

1. Crear un proyecto en Supabase y conservar la contraseña de base de datos en un gestor de secretos.
2. Instalar Supabase CLI y enlazar el proyecto (`supabase link`).
3. Aplicar `supabase/migrations/001_foundation.sql` con `supabase db push`.
4. Copiar la URL y la clave pública al `.env.local`. La clave `service_role` solo debe existir en procesos backend protegidos.
5. Configurar proveedores de Auth (email y SMS) cuando se decida el proveedor de mensajería. El MVP debe permitir elegir un solo canal verificado.

### Sesión y autorización en Next.js

- `src/lib/supabase/browser.ts` crea el cliente público para futuros flujos de Auth en el navegador.
- `src/lib/supabase/server.ts` es `server-only`; usa cookies SSR y la clave pública (`anon`). No acepta ni expone `SUPABASE_SERVICE_ROLE_KEY`.
- `src/lib/auth/server.ts` consulta `auth.getUser()` y las membresías protegidas por RLS. `requireAuthContext`, `requireBusinessAccess`, `requireBranchAccess`, `requireCustomerAccess` y `requireLedgerEventAccess` lanzan errores explícitos para que una Route Handler o Server Action decida si responde `401`/`403`.
- `src/middleware.ts` refresca la sesión en cada request cuando las variables públicas están configuradas. Si faltan, deja pasar la landing para que el proyecto pueda arrancar sin credenciales.

#### Modelo de roles

`business_memberships.role` define el rol del usuario dentro del negocio: `owner` (3), `manager` (2) o `staff` (1). El acceso a una sucursal es una segunda condición: el usuario debe tener una fila activa en `branch_memberships` para esa sucursal. La asignación de sucursal no cruza negocios y las sucursales inactivas quedan fuera del contexto.

La matriz inicial es deliberadamente mínima:

| Rol | Negocio | Sucursal | Operación de lealtad |
| --- | --- | --- | --- |
| `owner` | leer/administrar | leer/administrar, si está asignado | escribir |
| `manager` | leer/administrar | leer/administrar, si está asignado | escribir |
| `staff` | leer | leer, si está asignado | escribir |

Los clientes se autorizan dentro del negocio y los eventos del ledger dentro de su negocio y sucursal. Los helpers reciben IDs como criterios de búsqueda, pero no confían en ellos: vuelven a validar pertenencia mediante RLS y relaciones de base de datos. Un ID de cliente/evento de otro negocio o sucursal termina en `AuthorizationError`.

Las escrituras de membresías permanecen cerradas al cliente autenticado. Deben hacerse mediante un flujo backend explícito, con validación de rol `owner`/`manager` y auditoría.

#### Variables y arranque

1. Copia `.env.example` como `.env.local`.
2. Define `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` con valores del proyecto Supabase.
3. No definas credenciales inventadas: `SUPABASE_SERVICE_ROLE_KEY` solo se agregará cuando exista una operación backend que realmente la necesite y nunca se enviará al navegador.
4. Ejecuta `supabase db push` para aplicar `001_foundation.sql` y `002_auth_roles.sql`.
5. Crea un usuario en Supabase Auth y asigna sus membresías desde un canal administrativo seguro; no insertes datos demo en producción.

## Wallets

Apple requiere Apple Developer Program, Pass Type ID y certificado de Pass Type. Google requiere una cuenta de Google Wallet API, issuer aprobado para producción y una cuenta de servicio. Las integraciones se implementarán detrás de interfaces para que el producto muestre “no configurado” cuando falten estos valores.

## Dominio y despliegue

El dominio `fidelidad-demo.iautomexa.com` debe apuntar al proveedor de despliegue solo después de una revisión del piloto. Antes de publicar: configurar variables de producción, HTTPS, límites de tasa, logs sin PII, copias de seguridad y una política de eliminación de datos.
