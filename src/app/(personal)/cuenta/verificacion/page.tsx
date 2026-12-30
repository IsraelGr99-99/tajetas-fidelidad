import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MfaGate } from "@/components/staff/MfaGate";
import { safeNextPath } from "@/domain/staff/routes";
import { requireStaff } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Verificación en dos pasos" };

/**
 * Segundo paso obligatorio para owner/admin (ADR-032): sin factor, se inscribe;
 * con factor y sesión aal1, se confirma el código. Al terminar vuelve a `siguiente`.
 */
export default async function MfaPage({ searchParams }: { searchParams: Promise<{ siguiente?: string }> }) {
  const { membership } = await requireStaff({ allowPendingSecondFactor: true });
  const { siguiente } = await searchParams;
  const next = safeNextPath(siguiente);
  // Manager/barista no lo necesitan; owner/admin con sesión completa tampoco.
  if (!membership.mfa_pending) redirect(next);

  const enrolled = membership.mfa_enrolled;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="rounded-3xl bg-papel p-6">
        <p className="bitacora text-arcilla-texto">{membership.business_name}</p>
        <h1 className="mt-2 text-3xl text-tabaco">{enrolled ? "Confirma que eres tú" : "Activa la verificación en dos pasos"}</h1>
        <p className="mt-2 leading-7 text-tabaco/80">
          {enrolled
            ? "Escribe el código de 6 dígitos que muestra tu app de autenticación. Lo pedimos en cada inicio de sesión de propietarios y administración."
            : "Es obligatoria para propietarios y administración. Necesitas una app de autenticación en tu teléfono (por ejemplo Google Authenticator, Microsoft Authenticator o 1Password). Toma un par de minutos: escanea el código QR y escribe el código que te muestre la app."}
        </p>
      </div>
      <MfaGate enrolled={enrolled} next={next} />
      <p className="text-center text-sm text-tabaco/75">
        ¿Necesitas cambiar de negocio o salir? <Link href="/cuenta" className="font-semibold underline underline-offset-2">Ve a Mi cuenta</Link>.
      </p>
    </div>
  );
}
