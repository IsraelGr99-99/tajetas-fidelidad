# Integraciones Wallet server-only

La capa de wallets vive en `src/server/wallets` y debe importarse únicamente desde código de servidor. Los módulos usan `server-only`, no devuelven credenciales y no generan pases, URLs de descarga, tokens ni JWT.

## Estado y comportamiento

- `validateAppleWalletConfiguration` y `validateGoogleWalletConfiguration` inspeccionan solo la presencia y forma de las variables de entorno.
- Los estados públicos son `configured`, `not_configured` e `invalid_configuration`.
- `issuePass` devuelve `WALLET_NOT_CONFIGURED` cuando faltan credenciales o son inválidas.
- Aunque la configuración sea válida, actualmente devuelve `WALLET_ISSUANCE_NOT_IMPLEMENTED`. Esto es intencional: todavía no existe un firmador de Apple ni un cliente autorizado de Google.
- Las respuestas solo incluyen el proveedor, estado, código y un mensaje genérico. Nunca incluyen valores de variables, JSON de cuenta de servicio, certificados, llaves privadas o material firmado.

## Credenciales de Apple Wallet

Se necesita una cuenta Apple Developer con:

1. `APPLE_TEAM_ID`: Team ID de Apple, normalmente de 10 caracteres alfanuméricos.
2. `APPLE_PASS_TYPE_ID`: Pass Type ID, por ejemplo `pass.com.ejemplo.fidelidad`.
3. `APPLE_SIGNER_CERT_BASE64`: certificado del Pass Type ID codificado en Base64.
4. `APPLE_SIGNER_KEY_BASE64`: llave privada correspondiente, codificada en Base64.
5. `APPLE_WWDR_CERT_BASE64`: certificado WWDR vigente, codificado en Base64.

El certificado y la llave deben prepararse en un gestor de secretos. La llave privada nunca debe entrar a Git, logs, respuestas HTTP, variables `NEXT_PUBLIC_*` ni archivos entregables. La integración futura también deberá generar el `pass.pkpass` en memoria o en almacenamiento temporal protegido y devolverlo solo tras autorización del miembro.

## Credenciales de Google Wallet

Se necesita un issuer de Google Wallet y una cuenta de servicio con los permisos mínimos para la API de Google Wallet. Configurar:

1. `GOOGLE_WALLET_ISSUER_ID`: identificador numérico del issuer.
2. `GOOGLE_WALLET_SERVICE_ACCOUNT_JSON`: JSON completo de la cuenta de servicio, guardado como secreto. Debe contener, como mínimo, `type: "service_account"`, `project_id`, `client_email` y `private_key`.

No se debe pegar el JSON en documentación, commits, issues ni respuestas de diagnóstico. La cuenta debe tener el alcance mínimo y no debe reutilizarse para otros servicios. Antes de habilitar producción hay que aprobar el issuer, habilitar la API y verificar la rotación/revocación de la llave.

## Habilitación posterior

Para habilitar emisión real, hay que conectar una implementación revisada de firma/API detrás de `WalletAdapter`, agregar pruebas de contrato e idempotencia y auditar que ningún error o log contenga secretos. Hasta entonces, la aplicación debe tratar `WALLET_ISSUANCE_NOT_IMPLEMENTED` como integración pendiente, no como una emisión exitosa.
