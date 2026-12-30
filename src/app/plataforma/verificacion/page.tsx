import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MfaGate } from "@/components/staff/MfaGate";
import { safePlatformPath } from "@/domain/staff/routes";
import { requirePlatformAdmin } from "@/lib/platform/session";

export const metadata: Metadata = { title: "Verificación en dos pasos" };

/** Igual que /cuenta/verificacion, para quien administra la plataforma y puede no ser personal de ningún negocio. */
export default async function PlatformMfaPage({ searchParams }: { searchParams: Promise<{ siguiente?: string | string[] }> }) {
  const access = await requirePlatformAdmin({ allowPendingSecondFactor: true });
  const { siguiente } = await searchParams;
  const next = safePlatformPath(typeof siguiente === "string" ? siguiente : null);
  if (!access.mfaPending) redirect(next);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="rounded-3xl bg-papel p-6">
        <h1 className="text-3xl text-tabaco">{access.mfaEnrolled ? "Confirma que eres tú" : "Activa la verificación en dos pasos"}</h1>
        <p className="mt-2 leading-7 text-tabaco/80">
          {access.mfaEnrolled
            ? "Escribe el código de 6 dígitos que muestra tu app de autenticación. Lo pedimos en cada inicio de sesión del panel de plataforma."
            : "Es obligatoria para administrar la plataforma. Necesitas una app de autenticación en tu teléfono (por ejemplo Google Authenticator, Microsoft Authenticator o 1Password): escanea el código QR y escribe el código que te muestre."}
        </p>
      </div>
      <MfaGate enrolled={access.mfaEnrolled} next={next} />
    </div>
  );
}
