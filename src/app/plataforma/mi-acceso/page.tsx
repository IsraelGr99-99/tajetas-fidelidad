import type { Metadata } from "next";
import { MfaDevices } from "@/components/staff/MfaDevices";
import { requirePlatformAdmin } from "@/lib/platform/session";

export const metadata: Metadata = { title: "Mi acceso" };

/** Nadie puede recuperar desde el panel a quien lo administra: su respaldo es un segundo dispositivo (ADR-045). */
export default async function PlatformAccessPage() {
  const access = await requirePlatformAdmin();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h1 className="text-3xl text-tabaco sm:text-4xl">Mi acceso</h1>
        <p className="mt-2 leading-7 text-tabaco/80">Entraste como <strong className="break-all">{access.email ?? "administración"}</strong>. Registra al menos dos dispositivos: si pierdes el único, tu acceso solo se recupera desde Supabase.</p>
      </div>
      <MfaDevices />
    </div>
  );
}
