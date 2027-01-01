# Pendiente de integrar: CI con Supabase local

## Para `docs/decisiones.md`

## 2027-01-01 · ADR-051 La CI prueba la app contra un Supabase local desechable
Completa ADR-031 y atiende H-23. Detalle y uso en `docs/ci.md`.

- **Qué faltaba.** Sin base se omitían 18 pruebas de navegador: 6 con razón, por tamaño de pantalla, y 12 (6 pruebas en dos tamaños) solo por falta de Supabase. Ningún recorrido completo corría en la CI.
- **Un job aparte**, `Recorridos con Supabase local`. Los tres anteriores conservan nombre y pasos: la protección de `main` depende de ellos y el estado "no configurado" se sigue probando. Corren en paralelo, así que el job anterior no se alarga.
- **Base vacía en cada ejecución.** `supabase start` aplica todas las migraciones y la semilla. `scripts/ci-supabase.mjs` comprueba después que cada archivo quedó registrado y que la semilla existe. `db lint` corre en `public` y `private` y falla desde avisos: hoy no reporta ninguno.
- **Binario oficial de la CLI, 3.8.0, con SHA-256 fijo**, como gitleaks. Se descartó `supabase/setup-cli`: [instala desde npm y solo verifica la integridad si el lockfile declara `supabase`](https://github.com/supabase/setup-cli), que aquí no es dependencia; fijar la Action por SHA no fijaría el binario. GitHub recomienda [fijar por SHA completo](https://docs.github.com/en/actions/reference/security/secure-use) lo que sí es Action.
- **Solo base, Auth, REST, Storage, Kong y Mailpit.** La configuración es una copia de `supabase/config.toml` con otro `project_id` y límites de correo amplios; los del repositorio no cambian. Si una clave deja de existir, la preparación falla.
- **Sin secretos.** Las llaves se generan en el runner y se enmascaran. La salida de `supabase start` las muestra, así que se descarta. No se guardan trazas ni reporte HTML porque contienen peticiones con llaves y sesiones: solo capturas. Un PR de un fork corre con [token de solo lectura y sin secretos](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).
- **Los recorridos usan la interfaz** para lo que se prueba; SQL y la API de administración solo preparan datos y comprueban el resultado. La separación entre negocios se prueba también llamando directo a la API, con lo propio como control. Nunca se activan contra una dirección que no sea local.
- **Costo.** Otro job por PR, con seis imágenes de Docker (4.6 GB ya descomprimidas) que se bajan cada vez. No se guardan en caché por ahora; si el tiempo real en GitHub molesta, es lo primero por medir.

**Defecto encontrado.** Si el cliente tocaba «Canjear mi recompensa» mientras se generaba su código de visita, la respuesta tardía cerraba la confirmación. `CardQr` ahora solo atiende el último código pedido.

## Para `docs/seguridad.md` (tabla «Controles vigentes»)

| Lectura entre negocios y abuso de rol, de punta a punta | Además de las pruebas de base, la CI inicia sesiones reales contra un Supabase local y comprueba que un dueño y el personal no ven ni cambian lo que no les toca | `tests/e2e/recorridos.spec.ts` |

## Para `docs/despliegue.md`

Antes de aplicar migraciones en producción, el check `Recorridos con Supabase local` del commit debe estar en verde: prueba que todas aplican desde cero. No prueba que apliquen sobre los datos que ya existen en producción.
