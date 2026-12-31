import type { Metadata } from "next";
import Link from "next/link";
import { PlatformNav } from "@/components/platform/PlatformNav";
import { SignOutButton } from "@/components/staff/SignOutButton";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { requirePlatformAdmin } from "@/lib/platform/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: { default: "Plataforma", template: "%s · Plataforma Loyalty" }, robots: { index: false, follow: false } };

/** Marco del panel de iautomexa. No usa la sesión de personal: el administrador puede no tener ningún negocio. */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  // Aquí (y no solo en la página) para que quien no administra reciba un 404 real, antes de empezar a transmitir.
  const access = await requirePlatformAdmin({ allowPendingSecondFactor: true });
  const supabase = await createSupabaseServerClient();
  const own = await supabase?.from("staff_members").select("id").eq("user_id", access.userId).eq("active", true).limit(1);

  return (
    <div className="console-shell min-h-dvh">
      <header className="border-b border-slate-200/70 bg-[#fbfbfd]/80 print:hidden">
        <div className="mx-auto flex max-w-[72rem] flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 py-2 sm:gap-x-6 sm:gap-y-3 sm:py-3 sm:px-8">
          <Link href={PLATFORM_PATH} className="flex min-h-11 items-center gap-2.5 text-slate-950" aria-label="Loyalty, panel de plataforma">
            <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-[0.6rem] bg-gradient-to-br from-[#2949da] to-[#7c5cff] text-xl text-white">✳</span>
            <span className="font-extrabold tracking-tight sm:text-lg">Loyalty · Plataforma</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            {own?.data?.length ? <Link href="/cuenta" className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-slate-700 hover:bg-white">Mi cuenta de negocio</Link> : null}
            <SignOutButton className="min-h-11 rounded-full border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:border-slate-400 sm:px-4" />
          </div>
          {access.mfaPending ? null : <div className="w-full"><PlatformNav /></div>}
        </div>
      </header>
      <main id="contenido" className="mx-auto max-w-[72rem] px-4 py-8 print:p-0 sm:px-8">{children}</main>
    </div>
  );
}
