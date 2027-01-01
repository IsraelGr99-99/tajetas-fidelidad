import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { can } from "@/domain/staff/permissions";
import { NO_ACCESS_PATH } from "@/domain/staff/routes";
import { DEFAULT_CARD_THEME } from "@/domain/loyalty/branding";
import { readBusinessProfile } from "@/lib/customer/business";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireStaffWithBranch } from "@/lib/staff/session";
import { Notice } from "@/components/staff/OperationParts";
import { BarFlow } from "./BarFlow";

export const metadata: Metadata = { title: "Fidelidad" };

export default async function BarPage() {
  const { membership, activeBranch } = await requireStaffWithBranch("/barra");
  if (!can(membership.role, "earn_with_qr") && !can(membership.role, "redeem")) redirect(NO_ACCESS_PATH);
  // Cerrado no se suma ni se canjea: la cámara no serviría de nada. En solo canje sí, para entregar lo ya ganado.
  if (membership.access === "closed") {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <header>
          <p className="workspace-kicker">Operación diaria · {activeBranch.name}</p>
          <h1 className="mt-2 text-3xl font-bold text-slate-950 sm:text-4xl">Fidelidad</h1>
        </header>
        <Notice tone="info" title="Por ahora no hace falta escanear">
          <p>El programa está cerrado: no se suman sellos ni se entregan recompensas. Las tarjetas de tus clientes y lo que ganaron siguen guardados.</p>
        </Notice>
      </div>
    );
  }
  // Solo es apariencia: si no se puede leer, se trabaja igual con los colores neutros.
  const supabase = await createSupabaseServerClient();
  const profile = supabase ? await readBusinessProfile(supabase, membership.business_id).catch(() => null) : null;
  return <BarFlow branchName={activeBranch.name} theme={profile?.theme ?? { ...DEFAULT_CARD_THEME, businessName: membership.business_name }} />;
}
