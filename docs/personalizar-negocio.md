# Personalizar un negocio

Para un cliente nuevo no se toca código: se da de alta el negocio y se cambian sus datos. Owner y admin necesitan la verificación en dos pasos.

## Qué se cambia y dónde

| Qué | Dónde | Límites |
|---|---|---|
| Nombre | `/negocio/marca` | 2 a 120 caracteres. No cambia el enlace |
| Título, descripción y botón de la página pública | `/negocio/marca` | 80, 280 y 30 caracteres. Vacíos: texto genérico con el nombre |
| Condiciones del programa | `/negocio/marca` | 1000 caracteres, admite saltos de línea |
| Responsable, domicilio y correo de privacidad | `/negocio/marca` | Son públicos. Si faltan, el aviso lo dice |
| Logotipo | `/negocio/programa` | JPG, PNG o WebP de hasta 2 MB. Para Google Wallet, PNG cuadrado de 660×660 o más |
| Colores (fondo, acento y texto) | `/negocio/programa` | Texto y fondo con contraste 4.5:1; acento y fondo con 3:1. Si no, no se guarda |
| Sellos necesarios, recompensa y límites | `/negocio/programa` | Cada cambio crea una versión nueva |
| Personal, roles y sucursales | `/negocio/equipo` | |

Los textos son texto plano: no se acepta HTML, CSS ni JavaScript. Los colores y textos se aplican en `/c/<slug>`, la tarjeta, el acceso y Google Wallet (nombre, programa, color y logotipo).

## Poner en marcha un negocio

1. Crea el negocio en `/negocio/nuevo`. Hoy nace marcado como DEMO y con el registro de clientes cerrado.
2. Completa `/negocio/marca` y `/negocio/programa`, y agrega los productos o servicios que suman sello.
3. Revisa `/c/<slug>` y `/c/<slug>/privacidad` en un celular.
4. Un abogado revisa el aviso de privacidad con los datos reales del negocio.
5. Abre el registro. Es una decisión legal, así que no hay botón: se hace en el SQL Editor de Supabase.
   ```sql
   update public.businesses set customer_enrollment_open = true where slug = '<slug>';
   ```
6. Comparte el enlace `https://<dominio>/c/<slug>` o un código QR con ese enlace.

Mientras el registro está cerrado tampoco se muestra el formulario de acceso a quienes ya tenían tarjeta.

## Qué falta

- **Correos y SMS con el código:** la plantilla de Supabase Auth es una para todo el proyecto, con marca Loyalty. Llevar la marca de cada negocio requiere un envío propio (hook de Auth).
- **Avisos aprobados:** el texto del aviso es un borrador común. Falta la revisión legal y poder publicar una versión aprobada por negocio.
- **Datos legales de iautomexa** en `/privacidad`.
- **Recompensa vigente en la página pública:** las reglas solo se leen con sesión. Mientras tanto, escríbela en la descripción o en las condiciones.
- **Cambiar el enlace (slug), quitar la marca DEMO y abrir el registro** desde la app.
- **Generar el código QR del negocio** para imprimirlo.
- **Dominio propio, tipografía e idioma** por negocio.
- **Apple Wallet.**
