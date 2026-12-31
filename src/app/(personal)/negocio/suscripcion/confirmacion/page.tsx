import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PaymentConfirmation } from "@/components/subscription/PaymentConfirmation";
import { NO_ACCESS_PATH } from "@/domain/staff/routes";
import { requireCapability } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Confirmando tu pago" };

/** Regreso de Stripe. Abrir esta dirección no activa nada: el servidor pregunta a Stripe. */
export default async function PaymentConfirmationPage() {
  const { membership } = await requireCapability("manage_staff");
  if (membership.role !== "owner") redirect(NO_ACCESS_PATH);
  return <PaymentConfirmation businessName={membership.business_name} />;
}
