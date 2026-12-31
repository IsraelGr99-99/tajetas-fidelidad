import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/staff/SignOutButton";
import { LOGIN_PATH, PLATFORM_PATH } from "@/domain/staff/routes";
import { isPlatformAdmin } from "@/lib/platform/session";
import { getSignupStatus } from "@/lib/signup";
import { getStaffSession } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Sin acceso" };

export default async function NoAccessPage() {
  const session = await getStaffSession();
  if (session.status === "anonymous" || session.status === "not_configured") redirect(LOGIN_PATH);
  if (session.status === "no_access" && (await isPlatformAdmin())) redirect(PLATFORM_PATH);

  const canSignUp = session.status === "no_access" && (await getSignupStatus()) === "open";

  return (
    <main id="contenido" className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center px-6 text-center text-tabaco">
      <span aria-hidden="true" className="grid h-16 w-16 place-items-center rounded-2xl bg-tabaco text-3xl font-black text-crema">L</span>
      <p className="bitacora mt-8 text-arcilla-texto">Acceso restringido</p>
      <h1 className="mt-3 text-4xl">Esta sección no está disponible para tu cuenta.</h1>
      <p className="mt-4 leading-7 text-tabaco/75">
        {session.status === "no_access"
          ? "Tu cuenta no está registrada como personal activo de ningún negocio. Si crees que es un error, pide a administración que revise tu alta."
          : "Tu rol no incluye este permiso. Si lo necesitas, pídelo a administración."}
      </p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        {session.status === "staff" ? (
          <Link href="/barra" className="btn btn-oscuro">
            Volver a la consola
          </Link>
        ) : null}
        {canSignUp ? <Link href="/registro" className="btn btn-oscuro">Registrar mi negocio</Link> : null}
        <SignOutButton className="btn min-h-12 border border-tabaco/30 px-6 text-tabaco hover:border-tabaco" />
      </div>
    </main>
  );
}
