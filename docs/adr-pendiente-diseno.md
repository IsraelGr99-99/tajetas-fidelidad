# ADR pendiente de integrar: diseño de la tarjeta

Quien integre pasa la primera sección a `docs/decisiones.md`, las siguientes a los documentos que se indican, y borra este archivo.

## 2026-12-31 · ADR-046 Diseño completo de la tarjeta
El dueño elige colores, dibujo del sello, logotipo cuadrado, logotipo ancho y foto de portada en Programa, con vista previa en vivo.

**Una función nueva y la anterior intacta.** `set_business_card_design` guarda todo. En `p_images` viajan solo las imágenes que cambian, así que guardar un color nunca borra una foto. `set_business_card_theme` no cambió: la app anterior sigue guardando sin tocar los campos nuevos.

**Medidas de Google Wallet.** Logotipo ancho 1280×400 y portada 1032×812, las que recomienda la [guía de marca](https://developers.google.com/wallet/retail/loyalty-cards/resources/brand-guidelines). El logotipo ancho cabe completo sobre fondo transparente. La portada se recorta y el dueño mueve la foto dentro del recorte.

**Portada en PNG con paleta.** El depósito de logotipos solo admite PNG. Con fotos de 1032×812, la paleta la deja entre 170 y 250 KB, contra 0.5 a 1.1 MB sin ella. Un WebP pesaría menos, pero obligaría a abrir el depósito a otro formato.

**La tarjeta muestra una franja 5:2 de la portada.** Completa empujaría los sellos hacia abajo. El cartel la muestra entera, y también la página pública cuando no hay programa. En la tarjeta del cliente el código va primero y la portada después.

**Colores: corregir en vez de rechazar.** Hay diez combinaciones válidas. Si un color propio no contrasta (texto 4.5:1, sellos 3:1), se explica y se ofrece el ajuste mínimo con un toque. El servidor y la base lo vuelven a comprobar.

**El código no se personaliza.** Siempre oscuro sobre blanco. El canje conserva su color propio para que nadie lo confunda con sumar.

**Dibujos cerrados.** Diez SVG en el código; ninguno de salud. No se aceptan SVG del negocio.

**Los mismos componentes.** Tarjeta, encabezado público y cartel son los que ve el cliente; la vista previa solo los reduce.

Orden de despliegue: primero la migración y después la app. Pruebas: `tests/db/diseno-tarjeta.test.ts`, `tests/diseno-tarjeta.test.ts`, `src/actions/image-upload.test.ts`, `src/lib/images/*.test.ts`.

## Para `docs/seguridad.md` (imágenes)
- Logotipo ancho y portada siguen las reglas del logotipo: los rehace `sharp`, salen en PNG y se suben desde el servidor. La base solo acepta rutas `<negocio>/<UUID v4>.png` del propio negocio.
- El archivo sustituido se borra después de guardar. Si la base no respondió no se borra nada: puede quedar un archivo suelto, nunca una tarjeta sin imagen.
- La bitácora anota qué campos cambiaron, no sus valores.

## Para `docs/despliegue.md`
- **Diseño de la tarjeta (`20270107100000_diseno_tarjeta.sql`, ADR-046):** primero la migración y después la app. La app nueva lee las columnas nuevas y no funciona sin ellas; la anterior funciona con la migración aplicada.

## Para quien integre Google Wallet
Después de guardar bien en `src/actions/card-theme.ts` hay que llamar a `refreshWalletDesignAfterResponse(businessId)`. No está conectado.
