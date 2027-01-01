# Google Wallet: guía para Israel

Con esto tus negocios pueden ofrecer su tarjeta de sellos en Google Wallet. La app ya está preparada, pero **no hay ninguna cuenta de Google conectada**: todo se probó contra un Google simulado. Mientras falte configuración, los clientes no ven nada de Wallet y los sellos funcionan igual.

Una sola cuenta tuya sirve para todos los negocios. Ellos no tienen que hacer ningún trámite.

Los nombres de menús pueden cambiar; se tomaron de la documentación de Google el 31/12/2026.

## 1. Cuenta de emisor
1. Entra a la [consola de Google Pay y Wallet](https://pay.google.com/business/console) con la cuenta de Google que será la administradora. Usa una de la empresa con verificación en dos pasos.
2. Escribe el nombre público de tu empresa y acepta los términos tú mismo, después de leerlos.
3. Abre **Google Wallet API** y crea la cuenta de emisor.
4. Anota el **número de emisor** (*Issuer ID*): solo números. **Elige bien la cuenta desde ahora**: si después cambias de emisor, las tarjetas ya guardadas dejan de actualizarse y cada cliente tendría que guardarla otra vez.

[Guía oficial](https://developers.google.com/wallet/retail/loyalty-cards/getting-started/issuer-onboarding)

## 2. Cuenta de servicio
Es la «persona» con la que el servidor le habla a Google.

1. En [Google Cloud](https://console.cloud.google.com/), crea un proyecto para Loyalty y activa **Google Wallet API**.
2. En **IAM y administración → Cuentas de servicio**, crea una. No le des ningún permiso del proyecto: los pasos opcionales se saltan.
3. Copia su correo (termina en `iam.gserviceaccount.com`).
4. En su pestaña **Claves**: **Agregar clave → Crear clave nueva → JSON**. Se descarga un archivo.
5. Regresa a la consola de Google Pay y Wallet → **Usuarios → Invitar a un usuario**. Pega ese correo y elige el nivel **Desarrollador**.

[Guía oficial](https://developers.google.com/wallet/retail/loyalty-cards/getting-started/auth/rest)

> **Ese archivo es una llave.** Quien lo tenga puede cambiar todas las tarjetas. No lo mandes por chat ni por correo, no lo subas a Git y no se lo pegues a ningún asistente. Colócalo tú en el servidor y después borra el archivo descargado.

## 3. Variables en el servidor
La llave se guarda como una sola línea de texto (base64). En PowerShell, con la ruta de tu archivo, esto la deja copiada en el portapapeles:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\ruta\archivo.json")) | Set-Clipboard
```

Pégala directo en el panel de tu hosting y luego copia cualquier otra cosa para vaciar el portapapeles.

| Variable | Qué poner |
|---|---|
| `GOOGLE_WALLET_ISSUER_ID` | tu número de emisor |
| `GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64` | la llave del paso anterior (**secreta**) |
| `GOOGLE_WALLET_MODE` | `demo` por ahora |
| `GOOGLE_WALLET_TEST_BUSINESSES` | en `demo`, los enlaces de los negocios que sí lo muestran, separados por comas. Vacía: nadie lo ve |
| `GOOGLE_WALLET_LOGO_URL` | dirección HTTPS de un logotipo de Loyalty, PNG cuadrado de 660×660 o más, para negocios que no han subido el suyo. Sin ella, esos negocios no ofrecen Wallet |
| `WALLET_CRON_SECRET` | uno nuevo, de 32 caracteres o más, **distinto** del de cobro. Se genera igual: `openssl rand -hex 32` |

`GOOGLE_WALLET_SIMULATOR_URL` nunca va en el servidor: con ella, la app no arranca. Reinicia la app al terminar. Si algo quedó mal escrito, la app arranca igual con Wallet apagado y el registro del servidor dice qué dato revisar, sin mostrar la llave.

## 4. Tarea programada
Pone al día las tarjetas que quedaron atrasadas (Google caído, negocio que cerró, reglas nuevas). Créala en tu hosting **cada 10 minutos**, igual que la de conciliación de `docs/cobros.md`, con dos cambios: la dirección termina en `/api/wallet/sincronizar` y el secreto es `WALLET_CRON_SECRET`.

- Respuesta 200: todo bien. `remaining` dice cuántas faltan; se atienden en la siguiente vuelta.
- 401: el secreto no coincide. 503: falta configurar Wallet o el secreto. 500: Google o la base fallaron; si se repite por horas, revisa la llave.

## 5. Probar con cuentas de prueba
En `demo`, Google solo deja guardar tarjetas a los usuarios de tu consola y a las cuentas que anotes, y las marca como **[TEST ONLY]**.

1. En la consola → **Google Wallet API → Configurar cuentas de prueba**, agrega los correos de quienes van a probar.
2. Pon el enlace de tu negocio de prueba en `GOOGLE_WALLET_TEST_BUSINESSES`.
3. Con un Android y una de esas cuentas: abre la tarjeta y toca «Guardar en Google Wallet».
4. Revisa: nombre, logotipo, colores y «0 de N»; suma un sello y mira que cambie; cambia la recompensa; elimina la tarjeta de prueba y confirma que quede inactiva y sin nombre.

## 6. Abrirlo al público
1. **Botón oficial.** Google pide usar su botón «Agregar a Google Wallet» sin modificarlo. Hoy hay un botón propio que no imita su marca, porque el archivo se tiene que descargar. Descárgalo tú (SVG, español de Latinoamérica) de los [lineamientos de marca](https://developers.google.com/wallet/retail/loyalty-cards/resources/brand-guidelines) y pide que se coloque. Va en negro, de al menos 48 de alto y con 8 de espacio alrededor.
2. Completa el **perfil de empresa** en la consola.
3. En **Google Wallet API**, toca **Solicitar acceso de publicación** (*Request publishing access*). Google revisa y te avisa; no dice cuánto tarda. [Guía oficial](https://developers.google.com/wallet/retail/loyalty-cards/test-and-go-live/request-publishing-access)
4. Cuando lo aprueben, cambia `GOOGLE_WALLET_MODE` a `public` y reinicia. Lo verán todos los negocios con logotipo.

## 7. Cambiar la llave
Hazlo si alguien pudo verla, si sale una persona con acceso, o una vez al año.

1. En Google Cloud, crea una **clave nueva** en la misma cuenta de servicio. No borres la anterior todavía.
2. Repite el paso 3 con el archivo nuevo y reinicia la app.
3. Suma un sello a una tarjeta de prueba y revisa que cambie en el teléfono.
4. Borra la clave anterior en Google Cloud y los archivos descargados.

Si la llave se filtró, borra primero la anterior: los sellos siguen funcionando y las tarjetas se ponen al día solas al colocar la nueva.

## 8. Lo que conviene saber
- **Qué recibe Google:** el número de la tarjeta, el nombre si el cliente lo dio, sellos y recompensas. Nunca correo, teléfono ni cumpleaños.
- **El QR no va en Google Wallet.** Un código fijo se podría copiar. El cliente abre su tarjeta desde ahí y muestra el QR.
- **iPhone:** ahí se ofrece Apple Wallet si está configurado (`docs/apple-wallet.md`); si no, el cliente ve una frase que lo explica.
- **Un negocio suspendido o cerrado:** sus tarjetas siguen visibles y dicen que por ahora no se suman sellos. Al reactivarse, vuelven solas a lo normal.
- **Google no permite borrar tarjetas.** Una baja queda inactiva y sin nombre; la copia del teléfono la quita el cliente.
