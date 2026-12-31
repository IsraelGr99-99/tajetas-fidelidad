import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/PrivacyDocument";
import { PLATFORM_PRIVACY_VERSION } from "@/domain/business/onboarding";

export const metadata: Metadata = { title: "Aviso de privacidad" };

/**
 * Página de la plataforma, no de un negocio: el aviso de cada uno está en /c/[slug]/privacidad.
 * BORRADOR (LFPDPPP). Si cambia el contenido sustancial, actualizar PLATFORM_PRIVACY_VERSION.
 */
export default function PlatformPrivacyPage() {
  return (
    <LegalDocument title="Aviso de privacidad" version={PLATFORM_PRIVACY_VERSION} back={{ href: "/", label: "Loyalty de iautomexa" }}>
      <section>
        <h2>Sobre esta página</h2>
        <p>Loyalty es una plataforma de iautomexa que varios negocios usan para ofrecer tarjetas de sellos a sus clientes. Esta página explica, en general, qué datos pasan por la plataforma.</p>
      </section>
      <section>
        <h2>Si eres cliente de un negocio</h2>
        <p>El responsable de tus datos es el negocio que te ofrece la tarjeta; iautomexa opera la plataforma por encargo suyo. El aviso que te corresponde está en la página de ese negocio, junto al acceso a tu tarjeta.</p>
      </section>
      <section>
        <h2>Qué datos pasan por la plataforma</h2>
        <ul>
          <li>De clientes: un medio de contacto (correo o teléfono), un nombre corto opcional y el historial de sellos y recompensas.</li>
          <li>De personal: correo de acceso, nombre, rol y las operaciones que registra.</li>
          <li>De quien registra un negocio: correo, nombre, y la versión y fecha de los textos que aceptó. También una huella derivada del correo, para dar una sola prueba por persona.</li>
          <li>De quien contrata el servicio: Stripe cobra en sus propias páginas y recibe la tarjeta y el correo para recibos. La plataforma le envía el nombre del negocio y guarda solo el estado de la suscripción y sus identificadores.</li>
        </ul>
      </section>
      <section>
        <h2>Datos por completar</h2>
        <p>Razón social, domicilio y correo de contacto de iautomexa para asuntos de privacidad: pendientes de definir en la revisión legal.</p>
      </section>
    </LegalDocument>
  );
}
