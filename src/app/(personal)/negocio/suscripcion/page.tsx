import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Notice } from "@/components/staff/OperationParts";
import { SubscriptionDetail } from "@/components/subscription/SubscriptionDetail";
import { NO_ACCESS_PATH } from "@/domain/staff/routes";
import { requireCapability } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Suscripción" };

export default async function SubscriptionPage() {
  const { membership } = await requireCapability("manage_staff");
  // Solo el dueño: ni siquiera administración ve datos de pago.
  if (membership.role !== "owner") redirect(NO_ACCESS_PATH);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl text-tabaco">Suscripción</h1>
        <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">El estado de {membership.business_name} en Loyalty. Solo tú, como propietario, ves esta página.</p>
      </div>
      {membership.subscription ? <SubscriptionDetail subscription={membership.subscription} now={requestTime()} />
        : <Notice tone="error" title="No se pudo consultar tu suscripción"><p>Actualiza la página. Mientras tanto nada cambia en tu negocio.</p></Notice>}
    </div>
  );
}

const requestTime = () => Date.now();
