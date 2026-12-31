import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument } from "@/components/legal/PrivacyDocument";
import { TERMS_VERSION } from "@/domain/business/onboarding";
import { GRACE_DAYS, REDEEM_ONLY_DAYS, TRIAL_DAYS } from "@/domain/subscription/subscription";

export const metadata: Metadata = { title: "Términos del servicio", robots: { index: false } };

/** BORRADOR. Describe cómo funciona hoy el servicio. Si cambia el fondo, actualizar TERMS_VERSION. */
export default function TermsPage() {
  return (
    <LegalDocument title="Términos del servicio" version={TERMS_VERSION} back={{ href: "/", label: "Loyalty de iautomexa" }}>
      <section>
        <h2>Qué es Loyalty</h2>
        <p>Loyalty es una plataforma de iautomexa para que un negocio ofrezca tarjetas de sellos digitales a sus clientes. Estos términos aplican al negocio que se registra, no a sus clientes.</p>
      </section>
      <section>
        <h2>Prueba y continuidad</h2>
        <ul>
          <li>La prueba dura {TRIAL_DAYS} días y no pide datos de pago. Cada persona puede usar una sola prueba.</li>
          <li>Al terminar hay {GRACE_DAYS} días de gracia en los que todo sigue funcionando.</li>
          <li>Después, durante {REDEEM_ONLY_DAYS} días, los clientes del negocio solo pueden canjear lo que ya ganaron.</li>
          <li>Pasado ese plazo el programa se cierra. Los datos no se borran por el cierre.</li>
        </ul>
      </section>
      <section>
        <h2>Pago</h2>
        <ul>
          <li>La suscripción es mensual, se paga con tarjeta y se renueva sola hasta que la persona dueña la cancele.</li>
          <li>El cobro lo procesa Stripe en sus propias páginas. Loyalty no recibe ni guarda los datos de la tarjeta.</li>
          <li>El precio y la fecha del primer cobro se muestran antes de pagar. Quien contrata durante la prueba conserva los días que le quedan.</li>
          <li>Al cancelar, el servicio sigue hasta el final del periodo pagado. Si un cobro falla, aplican los mismos plazos de gracia y solo canje.</li>
        </ul>
        <p>El precio, los impuestos, la facturación y la política de reembolsos aún no están definidos. Se informarán antes de cobrar cualquier cosa.</p>
      </section>
      <section>
        <h2>Lo que le toca al negocio</h2>
        <ul>
          <li>Cumplir las recompensas que ofrece a sus clientes.</li>
          <li>Tener su propio aviso de privacidad y atender las solicitudes sobre los datos de sus clientes: es el responsable de esos datos.</li>
          <li>Dar acceso solo a su personal y proteger sus cuentas.</li>
        </ul>
      </section>
      <section>
        <h2>Datos personales</h2>
        <p>El <Link href="/privacidad" className="font-semibold underline underline-offset-4">aviso de privacidad de la plataforma</Link> explica qué datos se guardan.</p>
      </section>
      <section>
        <h2>Datos por completar</h2>
        <p>Razón social, domicilio, contacto, legislación aplicable, responsabilidad y causas de suspensión: pendientes de definir en la revisión legal.</p>
      </section>
    </LegalDocument>
  );
}
