# Cobro de la suscripción con Stripe

Guía para conectar el cobro (ADR-044). La app ya está preparada, pero **no hay ninguna cuenta de Stripe conectada**: todo se probó contra un Stripe simulado. Mientras falte configuración, los dueños ven «Aún no disponible» y nadie puede pagar.

Los nombres de menús pueden cambiar en Stripe; se tomaron de su documentación el 30/12/2026.

## 1. Antes de tocar Stripe
- [x] **Precio mensual** (ADR-052): $249 MXN para los primeros 20 negocios y $349 MXN después, ambos con IVA incluido. Falta confirmarlo con el contador.
- [ ] **Contador:** régimen, IVA, si debes emitir CFDI a cada negocio, en qué plazo, con qué datos fiscales y qué hacer con reembolsos y cancelaciones. **Los recibos de Stripe no son un CFDI** y la app no pide RFC ni factura.
- [ ] **Abogado:** `/terminos` y `/privacidad` (hoy son borrador), renovación automática y cómo se avisa antes del primer cobro tras la prueba, cancelación, reembolsos, contracargos, y Stripe como encargado que recibe datos.
- [ ] **Confirma con Stripe que acepta tu giro.** Consulta su [lista de negocios restringidos](https://stripe.com/legal/restricted-businesses) y pregunta a soporte. Este documento no puede asegurarlo.

## 2. Modo de prueba
Hazlo en un entorno aparte (otra base y otra dirección), no en producción. Un negocio que contrata con llaves de prueba queda ligado a ese modo y después no puede contratar con las reales (`mode_mismatch`).

1. **Cuenta.** Créala en Stripe con país México y activa la verificación en dos pasos. Trabaja en un entorno de prueba (*sandbox*).
2. **Producto y precio.** Un producto con **un** precio: recurrente, **mensual**, tarifa fija, en **MXN**. La app rechaza cualquier otro. Copia el identificador del **precio** (`price_…`), no el del producto. Define ahí si incluye impuestos: la pantalla lo dice.
3. **Métodos de pago.** Deja solo tarjeta. La app además lo pide así en cada página de pago.
4. **Portal de clientes** (*Settings → Billing → Customer portal*). Es donde el dueño cambia su tarjeta, ve recibos y cancela:
   - Activa: actualizar método de pago, historial de facturas y cancelar **al final del periodo**.
   - Deja **desactivados**: cambiar de plan, cambiar cantidad y pausar la suscripción.
   - Pon los enlaces a tus términos y aviso de privacidad.
5. **Cobros fallidos** (*Settings → Billing → Subscriptions and emails*):
   - Reintentos: que terminen antes de unos 60 días.
   - Al agotarlos: marcar **sin pagar** (*unpaid*) o cancelar. Con las dos el negocio termina en solo canje.
   - Correos: avisa del fin de la prueba, del cobro fallido y de tarjetas por vencer. **Las redes de tarjetas exigen avisar antes del primer cobro tras una prueba**; Stripe lo envía 7 días antes, pero no en modo de prueba. [Requisitos](https://docs.stripe.com/billing/subscriptions/trials/manage-trial-compliance).
   - No actives la cancelación automática por contracargo: la app solo te avisa y tú decides.
6. **Una suscripción por cliente.** Activa la opción de Checkout que limita a los clientes a una suscripción. La app ya lo evita; es una segunda barrera. [Guía](https://docs.stripe.com/payments/checkout/limit-subscriptions).
7. **Descriptor** del estado de cuenta: un nombre que tus clientes reconozcan. Evita contracargos.
8. **Llave.** Crea una llave **restringida** (`rk_…`), no uses la secreta completa. Permisos: escritura en *Customers*, *Checkout Sessions*, *Customer portal* y *Subscriptions*; lectura en *Prices*, *Charges* e *Invoices*. Si falta alguno, el panel dirá que a la llave le falta un permiso.
9. **Webhook** (*Developers → Webhooks → Add destination*):
   - Dirección: `https://TU-DOMINIO/api/stripe/webhook`
   - Versión de API: **`2026-12-16.endive`**. Tipo de contenido: completo (*snapshot*).
   - Eventos, solo estos: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.finalization_failed`, `charge.refunded`, `charge.dispute.created`.
   - Copia el secreto de firma (`whsec_…`).
10. **Variables** en el hosting, y reinicia la app:

| Variable | Valor |
|---|---|
| `STRIPE_MODE` | `test` |
| `STRIPE_SECRET_KEY` | la llave del paso 8 |
| `STRIPE_WEBHOOK_SECRET` | el secreto del paso 9 |
| `STRIPE_PRICE_ID` | el precio del paso 2 |
| `BILLING_CRON_SECRET` | uno tuyo, de 32 caracteres o más: `openssl rand -hex 32` |
| `STRIPE_TEST_BUSINESSES` | solo si el sitio corre como producción: enlaces de los negocios que pueden probar, separados por comas |

## 3. Qué probar
Con [tarjetas de prueba](https://docs.stripe.com/testing), cualquier CVC y una fecha futura:

- [ ] `4242 4242 4242 4242`: contrata durante la prueba. La pantalla dice que hoy no se cobra y qué día sí.
- [ ] `4000 0027 6000 3184`: pide confirmación del banco.
- [ ] `4000 0000 0000 0341`: se registra, pero falla al cobrar. El negocio pasa a gracia y luego se resuelve desde el portal.
- [ ] Vuelve de la página de pago sin pagar: no cambia nada.
- [ ] Cancela desde el portal: sigue activo hasta el final del periodo.
- [ ] Adelanta el tiempo con las [simulaciones de Stripe](https://docs.stripe.com/billing/testing) para ver la renovación.
- [ ] Reembolsa un cobro: aparece como pendiente en `/plataforma` y el servicio sigue.
- [ ] Suspende el negocio en `/plataforma`: en Stripe la suscripción queda con el cobro en pausa. Reactívalo y se reanuda.
- [ ] En Stripe, reenvía un aviso ya entregado: responde 200 y nada cambia.

En tu equipo, con la [CLI de Stripe](https://docs.stripe.com/stripe-cli) 1.51 o posterior:

```
stripe login
stripe listen --all-snapshot --forward-to localhost:3000/api/stripe/webhook
```

Ese comando muestra un secreto de firma propio: úsalo como `STRIPE_WEBHOOK_SECRET` local. `stripe trigger` crea clientes que la app no conoce, así que responderá `unknown_customer`; para probar de verdad, contrata desde la app.

## 4. Conciliación diaria
Compara cada negocio con Stripe y corrige lo que un aviso perdido haya dejado mal. Lo corregido queda en la bitácora como `billing.reconcile_fixed`. También busca suscripciones que cobran sin corresponder a ningún negocio.

En Hostinger: **Websites → Manage site → Cron Jobs**, tipo **Custom**:

```
curl -fsS --max-time 110 -X POST -H "Authorization: Bearer TU_SECRETO" https://TU-DOMINIO/api/stripe/conciliar
```

Horario: `*/10 9,10 * * *`. **Hostinger usa hora UTC**: equivale a cada 10 minutos entre las 3 y las 4:50 a. m. del centro de México.

- Cada llamada revisa hasta 20 negocios y no repite los ya revisados en 20 horas. Así caben 240; con más, agrega horas.
- Hostinger limita el comando a 255 caracteres y no admite `%`. Por eso el secreto se genera en hexadecimal. Queda visible para quien entre a hPanel. [Guía](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/).
- Respuestas: 200 correcto; 401 secreto equivocado; 500 algo falló y se reintenta en la siguiente llamada pasada una hora; 503 sin configurar.
- Pruébala con **Run now** y **View Output**.

**Si no corre:** los avisos normales siguen funcionando. Lo que se pierde es la red de seguridad: si Stripe no logró entregar un aviso en tres días, un negocio podría seguir activo sin pagar, o en gracia habiendo pagado. A las 26 horas el panel lo advierte. Puedes corregir uno a mano con **Consultar Stripe ahora**.

## 5. Pasar a cobros reales
No lo hagas hasta cerrar la sección 1 y probar completa la sección 3.

1. Activa la cuenta de Stripe: datos fiscales, cuenta bancaria e identidad.
2. Repite en modo real los pasos 2 a 9. El producto, el precio, el portal, la llave y el webhook de prueba **no** pasan solos.
3. Cambia a la vez `STRIPE_MODE=live`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` y `STRIPE_PRICE_ID`. Vacía `STRIPE_TEST_BUSINESSES`. Si mezclas modos, la app no arranca.
4. Hasta aquí nadie puede pagar. Cuando decidas cobrar, agrega `STRIPE_LIVE_AUTHORIZED=true` y reinicia.
5. Contrata con un negocio y una tarjeta tuyos, revisa el estado de cuenta, reembolsa y cancela.
6. Quita la cortesía solo a quien haya aceptado pagar.

## 6. Operación
| Quiero… | Cómo |
|---|---|
| **Cambiar el precio** | Crea otro precio en Stripe, ponlo en `STRIPE_PRICE_ID` y **mueve el anterior a `STRIPE_ACCEPTED_PRICE_IDS`**. Quien ya paga conserva el suyo. Si olvidas la lista, el panel muestra error, pero nadie pierde acceso |
| **Dejar de vender por un tiempo** | Archiva el precio en Stripe. Los que ya pagan siguen igual y conservan el portal |
| **Suspender un negocio** | Desde `/plataforma`. Se detienen sus mensualidades nuevas. Una factura anterior puede seguir intentándose: anúlala en Stripe si no la quieres cobrar |
| **Dar cortesía a quien paga** | Cancela en Stripe, usa **Consultar Stripe ahora** y luego da la cortesía |
| **Eliminar un negocio** | Cancela primero en Stripe. La base no deja borrar uno que sigue pagando |
| **Reembolsar** | En Stripe. No cancela la suscripción: hazlo aparte |
| **Responder un contracargo** | En Stripe, antes de la fecha límite |
| **Cambiar el secreto del webhook** | En Stripe con caducidad de 24 horas para el anterior; cambia la variable y reinicia. Lo que falle entre tanto se reintenta |

**No cierres el cobro quitando las llaves.** Stripe seguiría cobrando y tus clientes se quedarían sin portal para cancelar. Para terminar de verdad, cancela las suscripciones en Stripe.
