# Pendiente de integrar: Google Wallet para varios negocios

## Para `docs/decisiones.md`

## 2026-12-31 · ADR-048 Google Wallet para varios negocios, probado contra un simulador
Completa ADR-017, 036 y 040. Los pasos para el dueño del SaaS están en `docs/google-wallet.md`. **No hay cuenta de emisor**: todo se probó contra `tests/wallet/simulator.ts`, no contra Google.

**Contraste con la documentación vigente** (consultada el 31/12/2026).

| Tema | Lo que dice Google | Cambio |
|---|---|---|
| Modificar una clase | hay que reenviar `reviewStatus: UNDER_REVIEW`, también si ya está aprobada ([clase](https://developers.google.com/wallet/reference/rest/v1/loyaltyclass), [actualizaciones](https://developers.google.com/wallet/retail/loyalty-cards/use-cases/updates)) | se omitía a propósito: **un cambio de marca habría fallado**. Ahora se envía siempre |
| Quitar un dato | con `PATCH` se manda `null`; los arreglos se reemplazan completos ([rendimiento](https://developers.google.com/wallet/retail/loyalty-cards/resources/performance-tips)) | la portada o el logotipo ancho se borran de Google cuando el negocio los quita |
| Textos | recomienda 20 caracteres en emisor, programa, cuenta y nombre; 9 en la etiqueta de puntos y 7 en su valor ([objeto](https://developers.google.com/wallet/reference/rest/v1/loyaltyobject)) | se cortan con «…»; «Recompensas» pasa a «Premios» y «10 de 12» a «10/12» |
| Imágenes | logotipo PNG 1:1 de 660×660 o más, con 15 % de margen; ancho PNG 1280×400 (16:5, alto mínimo 400); portada PNG **1032×812** (cerca de 5:4) ([marca](https://developers.google.com/wallet/retail/loyalty-cards/resources/brand-guidelines)); por HTTPS y sin redirecciones ([preguntas](https://developers.google.com/wallet/docs/faq)) | `wideProgramLogo` y `heroImage` opcionales; sin HTTPS no se envían |
| Límites | 20 peticiones por segundo; recomienda esperar hasta 10 s ([preguntas](https://developers.google.com/wallet/docs/faq)) | tiempo límite de 10 s; la tarea va de una en una |
| Enlace de guardado | 1800 caracteres como largo seguro del JWT ([web](https://developers.google.com/wallet/retail/loyalty-cards/web)); `origins` son dominios ([JWT](https://developers.google.com/wallet/reference/rest/v1/Jwt)) | solo lleva el identificador del objeto; `origins` pasa de dirección a dominio |
| Borrar | clases y objetos no se pueden borrar ([preguntas](https://developers.google.com/wallet/docs/faq)) | una baja es `INACTIVE` y sin nombre |
| Botón | solo el oficial, sin alterarlo | el archivo exige descarga: hay un botón propio que no imita la marca. **Falta el oficial antes de abrir al público** |

La documentación no aclara si un objeto puede cambiar de clase ni cómo reintentar. Por eso la app nunca cambia `classId`, y los reintentos son una decisión nuestra.

**Identidad de la clase.** Salía del enlace. Aunque hoy el enlace no cambia si hay tarjetas, un enlace liberado y reutilizado habría apuntado a la clase de otro negocio. Ahora se guarda en `private.wallet_classes`: los negocios con pases conservan `<emisor>.<enlace>-fidelidad`; los demás usan `<emisor>.negocio-<id>`. Cambiar el enlace no crea clases ni rompe pases.

**Lo común va en la clase.** Regla vigente, instrucciones y enlace pasan del objeto a la clase: un envío los cambia en todos los pases guardados. Así, publicar una regla corrige la próxima recompensa enseguida. Solo si cambia el **número** de sellos hay que tocar cada pase («4 de 9»): se corrigen 20 al momento y el resto por tandas. Los pases anteriores a la migración se reenvían una vez.

**Orden de los envíos.** Google no ordena escrituras simultáneas: un envío lento podía dejar 5 sellos encima de 6 y quedar anotado como correcto. Ahora quien envía aparta la tarjeta en la base (60 s). Si llega otro sello, no envía nada; quien tiene el apartado vuelve a leer al terminar y repite si algo cambió. Quien pierde su apartado marca el pase para reenviarse. Las clases usan lo mismo, con una huella de su contenido.

**Fallos.** Hasta 3 intentos ante 429, 5xx o conexión cortada, con espera creciente y respetando `Retry-After`. Los demás errores y los tiempos agotados no se repiten en el momento. Un 401 pide otro token una vez. Lo que falla queda anotado con espera de 2 minutos a 1 día. Todo ocurre después de responder el sello; las bajas también dejaron de esperar a Google.

**Tarea programada.** `syncStalePasses` existía y nadie la llamaba. Ahora la llama `POST /api/wallet/sincronizar`, con `WALLET_CRON_SECRET`; si es igual al del cobro, la app no arranca. Atiende primero las bajas y se detiene a los tres fallos seguidos. También detecta cambios que no pasan por una acción, como una prueba que vence.

**Negocio suspendido, en solo canje o cerrado.** Los pases siguen activos y la clase dice que no se suman sellos. Marcarlos inactivos obligaría a tocar cada tarjeta y a deshacerlo al reactivar. No se crean pases nuevos.

**Privacidad.** Si alguien escribe un correo o un teléfono como nombre, a Google va «Cliente». De los errores de una tarjeta solo se guarda el código. El aviso ahora menciona recompensas, estado y qué pasa en una baja. No se subió `PRIVACY_VERSION`; decidirlo corresponde a la revisión legal.

**Pantalla.** Sin configuración no aparece nada. En producción y en `demo`, solo la muestran los negocios de `GOOGLE_WALLET_TEST_BUSINESSES`. En iPhone y iPad se explica en una frase: Google ya tiene app para iPhone, pero su [ayuda](https://support.google.com/wallet/answer/12059603) sigue diciendo que las tarjetas de lealtad son solo para Android, y no hay confirmación para México.

**Configuración.** Un dato mal escrito apaga Wallet y lo avisa en el registro; solo el simulador en producción o un secreto de tarea inválido impiden arrancar. Las direcciones de Google son fijas: no se toman del archivo de la cuenta.

**Límites conocidos.** Si Google aplica tarde una petición que ya dimos por agotada, el pase puede mostrar un estado viejo hasta el siguiente movimiento. Cambiar de emisor deja sin actualizar los pases del anterior.

## Para `docs/seguridad.md`
| Riesgo | Control | Prueba |
|---|---|---|
| Lectura o uso de Wallet desde el navegador | tablas y funciones solo para `service_role` | `wallet-negocio.test.ts` |
| Desvío de la firma de la cuenta de servicio | direcciones de Google fijas en el código | `src/domain/wallet/config.test.ts` |
| Simulador en producción | su sola presencia impide arrancar | `src/domain/wallet/config.test.ts` |
| Nombre visible después de una baja | pase inactivo y sin nombre, con reintentos y prioridad | `wallet-negocio.test.ts` |

## Para `docs/despliegue.md`
- Aplicar `20270109100000_wallet_negocio.sql` **antes** de publicar la app. La app anterior funciona con la migración; la nueva sin ella no muestra Wallet ni actualiza pases, pero los sellos siguen.
- Variables nuevas: `GOOGLE_WALLET_TEST_BUSINESSES` y `WALLET_CRON_SECRET`. **Si producción está en `demo`, sin la primera se deja de ofrecer Wallet.**
- Sustituir la sección 5 por un enlace a `docs/google-wallet.md` y agregar la tarea cada 10 minutos.
- Para volver atrás: publicar la app anterior; la migración se queda.

## Para quien integra
- `refreshWalletDesignAfterResponse(businessId)` ya se llama al guardar textos de marca y al publicar una regla. Falta en `src/actions/card-theme.ts`, después de guardar el diseño. Si no se conecta, la tarea programada lo corrige en su siguiente vuelta.
- Si PANEL suspende o reactiva negocios, puede llamarla también; no es indispensable.
