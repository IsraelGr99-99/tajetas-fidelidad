import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { customerPaths } from "@/domain/customer/business-route";
import { getMyBusinesses } from "@/lib/customer/my-cards";

export const metadata: Metadata = { title: "Mis tarjetas", robots: { index: false } };

/** Entrada sin negocio: cada tarjeta vive en /c/[slug]/tarjeta. */
export default async function MyCardsPage() {
  const businesses = await getMyBusinesses();
  if (businesses.length === 1) redirect(customerPaths(businesses[0].slug).card);

  return (
    <main id="contenido" className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-6 py-12 text-tabaco">
      <Link href="/" className="self-start text-sm font-bold text-arcilla-texto">Loyalty de iautomexa</Link>
      {businesses.length > 1 ? (
        <>
          <h1 className="mt-6 text-4xl">Tus tarjetas</h1>
          <p className="mt-3 leading-7 text-tabaco/75">Elige el negocio que quieres abrir.</p>
          <ul className="mt-6 grid gap-3">
            {businesses.map((business) => (
              <li key={business.slug}>
                <Link href={customerPaths(business.slug).card} className="flex min-h-14 items-center justify-between gap-4 rounded-2xl border border-tabaco/15 bg-papel px-5 py-3 font-semibold hover:border-arcilla">
                  <span className="min-w-0 break-words">{business.name}</span> <span aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <h1 className="mt-6 text-4xl">Abre el enlace de tu negocio</h1>
          <p className="mt-4 leading-7 text-tabaco/75">
            Cada negocio tiene su propia tarjeta. Escanea el código QR que tienen a la vista o abre el enlace que te compartieron para entrar o crear la tuya.
          </p>
          <p className="mt-4 rounded-2xl border border-tabaco/15 bg-papel p-4 text-sm leading-6 text-tabaco/75">
            ¿Ya tienes tarjeta y no encuentras el enlace? Pídelo al personal del negocio. Tus sellos siguen guardados.
          </p>
        </>
      )}
    </main>
  );
}
