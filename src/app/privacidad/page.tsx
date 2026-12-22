import type { Metadata } from "next";
import { PrivacyDocument } from "@/components/legal/PrivacyDocument";

export const metadata: Metadata = { title: "Aviso de privacidad" };

/**
 * Página de la plataforma, no de un negocio: el aviso de cada uno está en /c/[slug]/privacidad.
 * BORRADOR (LFPDPPP). Si cambia el contenido sustancial, actualizar PRIVACY_VERSION.
 */
export default function PlatformPrivacyPage() {
  return (
    <PrivacyDocument title="Aviso de privacidad" back={{ href: "/", label: "Loyalty de iautomexa" }}>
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
        </ul>
      </section>
      <section>
        <h2>Datos por completar</h2>
        <p>Razón social, domicilio y correo de contacto de iautomexa para asuntos de privacidad: pendientes de definir en la revisión legal.</p>
      </section>
    </PrivacyDocument>
  );
}
