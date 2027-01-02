import type { Metadata } from "next";
import { PrivacyDocument } from "@/components/legal/PrivacyDocument";
import { missingPrivacyData } from "@/domain/customer/business-profile";
import { customerPaths } from "@/domain/customer/business-route";
import { getCustomerBusiness } from "@/lib/customer/business";
import { appleWalletConfig } from "@/lib/wallet/apple";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { theme } = await getCustomerBusiness((await params).slug);
  return { title: `Aviso de privacidad de ${theme.businessName}`, robots: { index: false } };
}

const PENDING = "pendiente de completar";

/**
 * Aviso del negocio con sus datos configurables (/negocio/marca). BORRADOR (LFPDPPP).
 * Si cambia el contenido sustancial, actualizar PRIVACY_VERSION para pedir nueva aceptación.
 */
export default async function BusinessPrivacyPage({ params }: Props) {
  const { slug } = await params;
  const { theme, brand } = await getCustomerBusiness(slug);
  const missing = missingPrivacyData(brand);
  return (
    <PrivacyDocument
      title={`Aviso de privacidad de ${theme.businessName}`}
      back={{ href: customerPaths(slug).home, label: theme.businessName }}
      notice={missing.length ? (
        <p role="alert" className="mt-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-950">
          <strong>Aviso incompleto.</strong> Este negocio todavía no ha indicado: {missing.join(", ")}.
        </p>
      ) : null}
    >
      <section>
        <h2>Quién es responsable</h2>
        <p className="break-words">
          Responsable: {brand.privacyResponsible ?? PENDING}
          <br />
          Domicilio: {brand.privacyAddress ?? PENDING}
          <br />
          La plataforma tecnológica la opera iautomexa como encargado del tratamiento.
        </p>
      </section>
      <section>
        <h2>Qué datos usamos</h2>
        <ul>
          <li>Un solo medio de contacto que tú eliges: correo electrónico o teléfono celular.</li>
          <li>Un nombre corto opcional para saludarte.</li>
          <li>El historial de tus sellos y recompensas (fecha y sucursal).</li>
          <li>Solo si lo aceptas por separado: día y mes de cumpleaños; no pedimos el año.</li>
        </ul>
        <p>No pedimos datos financieros ni de domicilio. La preferencia de cumpleaños no es necesaria para usar la tarjeta.</p>
      </section>
      <section>
        <h2>Para qué</h2>
        <p>
          Para operar tu tarjeta de fidelidad: identificarte, registrar tus visitas, entregar tus recompensas, enviarte los códigos de acceso y prevenir fraudes.
          El cumpleaños es una finalidad opcional y separada: felicitarte u ofrecerte un beneficio. Si la aceptas, el personal ve «Cumple años este mes» al escanear tu tarjeta y la administración del negocio puede ver quiénes cumplen en el mes. Nadie del negocio ve la fecha, y no hay envíos ni descuentos automáticos.
          No vendemos ni compartimos tus datos con terceros para publicidad.
        </p>
      </section>
      <section>
        <h2>Cuánto tiempo</h2>
        <p>Mientras tengas tu tarjeta activa. El historial se conserva hasta 24 meses para aclaraciones y prevención de fraude; después se anonimiza.</p>
      </section>
      <section>
        <h2>Tus derechos (ARCO)</h2>
        <p className="break-words">
          Puedes acceder, rectificar, cancelar u oponerte al uso de tus datos, y revocar tu consentimiento, escribiendo a:{" "}
          {brand.privacyEmail ? <a href={`mailto:${brand.privacyEmail}`} className="font-semibold underline underline-offset-4">{brand.privacyEmail}</a> : `correo de contacto ${PENDING}`}.
          La preferencia de cumpleaños se puede modificar o retirar desde tu tarjeta; al retirarla se borran el día y el mes, y el negocio deja de verlo de inmediato. Si eliminas tu tarjeta, borramos tu contacto, nombre y
          preferencia de cumpleaños; el historial queda sin datos que te identifiquen.
        </p>
      </section>
      <section>
        <h2>Proveedores</h2>
        <p>
          Usamos Supabase (base de datos y autenticación) y un proveedor de envío de correo para mandarte tus códigos. Si decides agregar tu tarjeta a Google Wallet, Google recibe tu
          nombre (si lo diste), el número de tu tarjeta, si sigue activa, tus sellos y tus recompensas; nunca tu correo, tu teléfono ni tu cumpleaños. Si después desactivas o eliminas
          tu tarjeta, le pedimos a Google que la marque como inactiva y quite tu nombre; la copia que guardaste en tu teléfono la borras tú desde Google Wallet. Solo reciben lo necesario para prestar ese servicio.
        </p>
        {/* Solo si está encendido: no se anuncia algo que no existe. */}
        {appleWalletConfig() ? (
          <p>
            Si decides agregarla a Apple Wallet, tu iPhone guarda una copia con esos mismos datos. Para actualizarla conservamos una huella del identificador de tu aparato y la dirección
            que Apple le da para recibir avisos; a Apple solo le pedimos que le avise que hay un cambio, sin decirle cuál. Si desactivas o eliminas tu tarjeta, tu copia se marca como no
            válida y sin tu nombre en cuanto tu iPhone se conecte; si eliminas tus datos, después olvidamos tu aparato, a más tardar en 90 días.
          </p>
        ) : null}
      </section>
    </PrivacyDocument>
  );
}
