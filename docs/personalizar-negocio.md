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
| Logotipo ancho, portada y dibujo del sello | `/negocio/programa` | Opcionales. 1280×400 y 1032×812; la app los ajusta. El dibujo se elige de una lista |
| Colores (fondo, acento y texto) | `/negocio/programa` | Texto y fondo con contraste 4.5:1; acento y fondo con 3:1. Si no, no se guarda |
| Sellos necesarios y recompensa | `/negocio/programa` | 1 a 50 sellos; 160 caracteres. Cada cambio crea una versión nueva |
| Qué compras suman sello | `/negocio/programa` | 280 caracteres. Lo ven el cliente y el personal antes de sumar |
| Condiciones de la recompensa | `/negocio/programa` | Opcional, 280 caracteres. Quien ya ganó una recompensa conserva las de ese momento |
| Sellos por visita, espera y visitas al día | `/negocio/programa` | 1 a 5 sellos; 0 a 1440 minutos; 1 a 20 visitas |
| Personal, roles y sucursales | `/negocio/equipo` | |

Los textos son texto plano: no se acepta HTML, CSS ni JavaScript. Los colores y textos se aplican en `/c/<slug>`, la tarjeta, el acceso y las tarjetas de Google y Apple Wallet (nombre, programa, colores, logotipos y portada).

## Poner en marcha un negocio

Lo hace el administrador de la plataforma en `/plataforma` (ADR-038). Cómo se nombra al primero: `docs/seguridad.md`.

1. **Agregar negocio:** nombre, enlace, sucursal, sellos, recompensa y correo de la persona dueña. Nace como negocio real (no DEMO) y con el registro cerrado.
2. **Avisar al dueño:** copia el mensaje del detalle y envíaselo. La app no manda ese correo. El dueño entra con «Código por correo» y activa su verificación en dos pasos. Si el correo estaba mal, crea una invitación nueva.
3. El dueño completa `/negocio/marca` y `/negocio/programa`. El programa está completo cuando tiene una recompensa propia y dice qué compras suman sello. El detalle muestra qué falta.
4. Revisa `/c/<slug>` y `/c/<slug>/privacidad` en un celular.
5. Un abogado revisa el aviso de privacidad con los datos reales del negocio.
6. **Abrir registro:** exige responsable, domicilio y correo de privacidad, y confirmar la revisión del abogado. La confirmación queda en la auditoría con quién y cuándo.
7. **Código QR:** descárgalo en PNG o SVG, o imprime el cartel. También está en `/negocio/marca` para el owner y el admin del negocio.

El enlace se puede cambiar mientras no haya ninguna tarjeta; después no, porque los códigos impresos y los pases dependen de él. Si lo cambias, vuelve a descargar el QR. El código usa `NEXT_PUBLIC_APP_URL`: imprímelo desde producción, con el dominio definitivo.

Desde ADR-043, el negocio empieza con 14 días de prueba al crearlo. En su detalle puedes extenderla, dar cortesía, suspender o reactivar, siempre con motivo.

También puede registrarse la propia persona dueña en `/registro`, si el administrador lo abrió en `/plataforma`. Crea sucursal y programa, y deja cerrado el registro de clientes. La persona dueña lo abre en `/negocio/marca` con los mismos requisitos del paso 6: datos de privacidad completos y confirmar la revisión legal.

Ya no se crean negocios DEMO desde la app. Para convertir uno existente en real, usa «Quitar la marca de demostración» en su detalle; no borra datos de prueba.

Mientras el registro está cerrado tampoco se muestra el formulario de acceso a quienes ya tenían tarjeta.

## Qué falta

- **Correos y SMS con el código:** la plantilla de Supabase Auth es una para todo el proyecto, con marca Loyalty. Llevar la marca de cada negocio requiere un envío propio (hook de Auth).
- **Avisos aprobados:** el texto del aviso es un borrador común. Falta la revisión legal y poder publicar una versión aprobada por negocio.
- **Datos legales de iautomexa** en `/privacidad`.
- **Recompensa vigente en la página pública:** las reglas solo se leen con sesión. Mientras tanto, escríbela en la descripción o en las condiciones del programa.
- **Avisar al dueño por correo desde la app.** Hoy el administrador copia el mensaje y lo envía.
- **Archivar un negocio y transferirlo a otro dueño** desde el panel.
- **Dominio propio, tipografía e idioma** por negocio.
- **Encender Apple Wallet:** falta la licencia de Apple (`docs/apple-wallet.md`).
