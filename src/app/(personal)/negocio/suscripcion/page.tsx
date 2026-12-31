import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Notice } from "@/components/staff/OperationParts";
import { BillingSection } from "@/components/subscription/BillingSection";
import { SubscriptionDetail } from "@/components/subscription/SubscriptionDetail";
import { NO_ACCESS_PATH } from "@/domain/staff/routes";
import { readOwnerBilling } from "@/lib/billing/owner";
import { requireCapability } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Suscripción" };

export default async function SubscriptionPage({ searchParams }: { searchParams: Promise<{ pago?: string; portal?: string }> }) {
  const { membership } = await requireCapability("manage_staff");
  // Solo el dueño: ni siquiera administración ve datos de pago.
  if (membership.role !== "owner") redirect(NO_ACCESS_PATH);
  const [billing, { pago, portal }] = await Promise.all([readOwnerBilling(membership.business_id, membership.business_slug), searchParams]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl text-tabaco">Suscripción</h1>
        <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">El estado de {membership.business_name} en Loyalty. Solo tú, como propietario, ves esta página.</p>
      </div>
      {pago === "sin-terminar" && billing.status?.block !== "already_subscribed" ? <Notice tone="info" title="No terminaste en Stripe"><p>No se te cobró nada. Puedes continuar cuando quieras.</p></Notice> : null}
      {portal === "volver" ? <Notice tone="info" title="Volviste de Stripe"><p>Si hiciste un cambio, puede tardar unos segundos en verse aquí. Actualiza la página.</p></Notice> : null}
      {membership.subscription ? <SubscriptionDetail subscription={membership.subscription} now={requestTime()}
          payment={<BillingSection businessId={membership.business_id} businessName={membership.business_name} subscription={membership.subscription} billing={billing} />} />
        : <Notice tone="error" title="No se pudo consultar tu suscripción"><p>Actualiza la página. Mientras tanto nada cambia en tu negocio.</p></Notice>}
    </div>
  );
}

const requestTime = () => Date.now();
