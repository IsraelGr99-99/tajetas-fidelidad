# Apple Wallet: guía para Israel

Con esto tus negocios pueden ofrecer su tarjeta de sellos en Apple Wallet. La app ya está preparada, pero **no hay ninguna cuenta de Apple conectada**: todo se probó con certificados falsos y un Apple simulado, nunca en un iPhone. Mientras falte configuración, los clientes no ven nada de Apple Wallet y los sellos funcionan igual.

Una sola licencia tuya sirve para todos los negocios. Ellos no tienen que hacer ningún trámite.

Los nombres de menús pueden cambiar; se tomaron de la documentación de Apple el 01/01/2027.

## 1. Licencia
1. Inscríbete en el [Apple Developer Program](https://developer.apple.com/programs/) con la cuenta de la empresa y verificación en dos pasos. Lee y acepta los términos tú mismo, y revisa ahí el precio vigente.
2. Cuando la aprueben, entra a [tu cuenta](https://developer.apple.com/account) y anota el **Team ID** (sección *Membership details*): 10 letras y números.

## 2. Pass Type ID
1. En **Certificates, Identifiers & Profiles → Identifiers**, toca **+** y elige **Pass Type IDs**.
2. Descripción: `Loyalty tarjetas de sellos`. Identificador: por ejemplo `pass.com.iautomexa.fidelidad`.

**Elígelo bien desde ahora.** Si después lo cambias, las tarjetas ya guardadas dejan de actualizarse y cada cliente tendría que agregarla otra vez.

[Guía oficial](https://developer.apple.com/help/account/capabilities/create-wallet-identifiers-and-certificates/)

## 3. Llave y solicitud (CSR)
La llave se crea en tu equipo y nunca se sube a Apple. No necesitas una Mac. En PowerShell, dentro de una carpeta **fuera del proyecto**:

```powershell
$openssl = "C:\Program Files\Git\usr\bin\openssl.exe"
& $openssl req -new -newkey rsa:2048 -keyout pase.key -out pase.csr -subj "/CN=Loyalty Wallet"
```

Te pide una contraseña dos veces: inventa una larga y guárdala en tu gestor de contraseñas.

- `pase.csr` es lo que subes a Apple.
- `pase.key` es la llave.

> **Esa llave es secreta.** Quien la tenga, junto con su contraseña y el certificado, puede firmar tarjetas a tu nombre. No la mandes por chat ni por correo, no la subas a Git y no se la pegues a ningún asistente.

## 4. Certificados
1. En **Certificates**, toca **+**, elige **Pass Type ID Certificate**, selecciona tu Pass Type ID y sube `pase.csr`.
2. Descarga el resultado (`pass.cer`).
3. Descarga el intermedio **Worldwide Developer Relations – G4** de la [página de certificados de Apple](https://www.apple.com/certificateauthority/). Es el que corresponde a los certificados de pases emitidos desde el 27 de enero de 2022 ([referencia](https://developer.apple.com/support/wwdr-intermediate-certificate)). Si tu certificado dice otra generación, usa esa; la app revisa que coincidan.

Para ver quién lo emitió y cuándo vence:

```powershell
& $openssl x509 -inform DER -in pass.cer -noout -issuer -enddate
```

No hace falta una llave `.p8`: los avisos a los iPhone usan este mismo certificado y su llave.

## 5. Variables en el servidor
Cada archivo se guarda como una sola línea de texto (base64). Esto la deja copiada en el portapapeles:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\ruta\archivo")) | Set-Clipboard
```

Pégala directo en el panel de tu hosting y luego copia cualquier otra cosa para vaciar el portapapeles.

| Variable | Qué poner |
|---|---|
| `APPLE_TEAM_ID` | tu Team ID |
| `APPLE_PASS_TYPE_ID` | tu Pass Type ID, completo |
| `APPLE_PASS_CERT_BASE64` | `pass.cer` |
| `APPLE_PASS_KEY_BASE64` | `pase.key` (**secreta**) |
| `APPLE_PASS_KEY_PASSPHRASE` | la contraseña de la llave (**secreta**) |
| `APPLE_WWDR_CERT_BASE64` | el intermedio G4 |
| `APPLE_WALLET_TOKEN_SECRET` | uno nuevo, de 32 caracteres o más, distinto de los demás (**secreta**): `openssl rand -hex 32` |
| `APPLE_WALLET_TEST_BUSINESSES` | al principio, el enlace de tu negocio de prueba. Varias separadas por comas. **Vacía: lo ven todos** |

- **No cambies `APPLE_WALLET_TOKEN_SECRET`**, ni al renovar. Cada tarjeta guardada lleva una clave calculada con él; si cambia, ninguna vuelve a actualizarse. Guárdalo en tu gestor de contraseñas.
- `APPLE_APNS_SIMULATOR_URL` nunca va en el servidor: con ella, la app no arranca.
- `NEXT_PUBLIC_APP_URL` debe empezar con `https://` y no cambiar: cada tarjeta guardada consulta esa dirección.

Reinicia la app. En `/plataforma/servicio` verás si quedó bien, hasta cuándo sirve el certificado o qué variable revisar, sin mostrar valores. Un dato mal escrito solo apaga Apple Wallet.

Necesita también la tarea programada de `docs/google-wallet.md`, sección 4. Es la misma para los dos.

## 6. Probar en un iPhone
Hazlo con `APPLE_WALLET_TEST_BUSINESSES` puesto. Esto es lo único que no se pudo probar antes:

1. En **Safari**, abre la tarjeta del negocio de prueba y toca «Agregar a Apple Wallet». Debe abrirse la vista previa.
2. Revisa nombre, logotipo, colores, imagen y «0 de N». Mira también el reverso.
3. Agrégala y suma un sello. Debe cambiar sola, con el aviso «Tus sellos: 1 de N.». Puede tardar unos segundos; con ahorro de batería, más.
4. Cambia el color y la recompensa del negocio.
5. Borra la tarjeta de Wallet y agrégala otra vez.
6. Pon el iPhone en modo avión, suma un sello y quítalo: al reconectarse debe ponerse al día.
7. Da de baja al cliente de prueba: la tarjeta debe quedar marcada como no válida y sin nombre.
8. Prueba un enlace abierto desde WhatsApp o Instagram: algunos navegadores internos no abren Wallet. La página sugiere Safari.

Si no se abre, revisa primero el certificado, el intermedio y el reloj del servidor. Los errores que reporta el iPhone aparecen en el registro del servidor como «Apple Wallet, mensaje del aparato».

## 7. Abrirlo al público
1. **Botón oficial.** Apple pide usar su insignia «Add to Apple Wallet» sin modificarla y no permite crear una propia que la imite. Hoy hay un botón de texto neutro. Descárgala tú, en español si está disponible, de los [lineamientos](https://developer.apple.com/wallet/add-to-apple-wallet-guidelines/) y pide que se coloque. Su licencia exige tener la membresía vigente.
2. Pide que el aviso de privacidad se revise legalmente: al encender Apple Wallet aparece un párrafo nuevo.
3. Vacía `APPLE_WALLET_TEST_BUSINESSES` y reinicia.

## 8. Renovar el certificado
`/plataforma/servicio` avisa 45 días antes. Hazlo sin esperar al final.

1. Repite los pasos 3 y 4 con el **mismo Pass Type ID**. Se genera una llave nueva.
2. Cambia juntas `APPLE_PASS_CERT_BASE64`, `APPLE_PASS_KEY_BASE64` y `APPLE_PASS_KEY_PASSPHRASE`. Revisa si el intermedio sigue siendo el mismo.
3. **No cambies** `APPLE_WALLET_TOKEN_SECRET`, `APPLE_PASS_TYPE_ID` ni `APPLE_TEAM_ID`.
4. Reinicia, suma un sello de prueba y mira que cambie en el iPhone. Nadie tiene que agregar su tarjeta de nuevo.

**Si vence** ([Apple](https://developer.apple.com/support/certificates/)): las tarjetas guardadas siguen visibles con su último saldo, pero no se actualizan ni se pueden agregar nuevas. Los sellos, la tarjeta web y Google Wallet siguen igual. La app deja de ofrecer el botón y, al renovar, la tarea pone al día lo atrasado.

**Si alguien pudo ver la llave:** crea un certificado nuevo, colócalo y solo entonces revoca el anterior en tu cuenta. Apple advierte que los pases firmados con un certificado revocado dejan de funcionar bien.

## 9. Lo que conviene saber
- **Qué recibe Apple:** el aviso de que hay un cambio, sin decir cuál. El iPhone pide la tarjeta directo a tu servidor: nombre, sellos y recompensas; nunca correo, teléfono ni cumpleaños.
- **El QR no va en Apple Wallet.** Un código fijo se podría copiar. El cliente abre su tarjeta desde el reverso y muestra el QR.
- **Un negocio suspendido o cerrado:** sus tarjetas siguen visibles y dicen que por ahora no suman sellos.
- **Una baja** queda marcada como no válida y sin nombre cuando el iPhone se conecta. Nadie puede borrarla a distancia; la quita el cliente.
- **Varios aparatos:** la misma tarjeta puede estar en el iPhone y el iPad; hasta 10 por cliente.
