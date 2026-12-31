import Image from "next/image";
import Link from "next/link";
import { type BusinessProfile, publicTexts } from "@/domain/customer/business-profile";
import { type PublicRule, ruleText } from "@/domain/customer/public-rule";
import { SampleCard } from "./SampleCard";

/**
 * Presentación pública del programa de un negocio. La usan `/c/[slug]` y la vista previa
 * de `/negocio/marca`, para que lo que se previsualiza sea lo que se publica.
 * Los textos son datos del negocio: React los escapa; nunca se interpretan como HTML.
 */
export function ProgramIntro({ profile, accessHref, preview }: {
  profile: Pick<BusinessProfile, "theme" | "enrollmentOpen" | "configured"> & Partial<Pick<BusinessProfile, "program">> & { brand: Pick<BusinessProfile["brand"], "headline" | "description" | "cta" | "terms">; rule: PublicRule | null };
  accessHref?: string;
  /** Vista previa: una columna, sin enlaces y con el botón siempre visible. */
  preview?: boolean;
}) {
  const { theme, brand, rule } = profile;
  const texts = publicTexts(theme.businessName, brand);
  const Title = preview ? "p" : "h1";
  const button = "mt-8 inline-flex min-h-12 max-w-full items-center justify-center rounded-full border px-7 py-3 text-center font-bold";
  // El par fondo/texto cumple AA: lo exige la base al guardar los colores.
  const buttonStyle = { backgroundColor: theme.background, color: theme.text, borderColor: `${theme.text}33` };

  return (
    <div className={preview ? "grid gap-8" : `mx-auto grid max-w-5xl items-center gap-12 px-5 py-14 md:py-24 ${rule || theme.coverUrl ? "md:grid-cols-2" : ""}`}>
      <section aria-label="Programa de fidelidad" className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-slate-600">Programa de fidelidad</p>
        <Title className={`mt-3 break-words font-bold tracking-tight text-slate-950 ${preview ? "text-3xl" : "text-4xl sm:text-5xl"}`}>{texts.headline}</Title>
        <p className="mt-5 max-w-prose break-words text-lg leading-8 text-slate-600">{texts.description}</p>
        {rule ? <p className="mt-6 max-w-prose break-words border-l-4 pl-4 text-xl font-bold leading-8 text-slate-950" style={{ borderColor: theme.secondary }}>{ruleText(rule)}</p> : null}
        {rule ? <ol className="mt-8 space-y-3 text-sm leading-6 text-slate-700">
          <li><strong>1.</strong> Entra con un código de un solo uso.</li>
          <li><strong>2.</strong> Muestra tu QR al personal en cada visita.</li>
          <li><strong>3.</strong> Revisa tu avance y usa tus recompensas cuando estén disponibles.</li>
        </ol> : preview ? <p role="note" className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">No hay un programa activo: tu página no promete ninguna recompensa.</p> : null}
        {preview ? (
          <span className={button} style={buttonStyle}>{texts.cta}</span>
        ) : !profile.configured ? (
          <p role="status" className="mt-9 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-950"><strong>Tarjetas no disponibles.</strong> Este sitio todavía no está configurado para entregarlas.</p>
        ) : profile.enrollmentOpen && accessHref && (profile.program ?? "open") !== "open" ? (
          <>
            <p role="status" className="mt-9 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-950">Por ahora no hay tarjetas nuevas. Si ya tienes la tuya, tus sellos y recompensas siguen guardados.</p>
            <Link href={accessHref} className={button} style={buttonStyle}>Entrar a mi tarjeta</Link>
          </>
        ) : profile.enrollmentOpen && accessHref ? (
          <Link href={accessHref} className={button} style={buttonStyle}>{texts.cta}</Link>
        ) : (
          <p role="status" className="mt-9 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-950">El registro de clientes de este programa aún no está abierto.</p>
        )}
      </section>
      {rule ? <div className="min-w-0">
        <SampleCard theme={theme} rule={rule} />
        <p className="mt-3 text-center text-xs text-slate-600">Tarjeta de ejemplo. Cada persona empieza sin sellos.</p>
      </div> : theme.coverUrl ? <Image src={theme.coverUrl} width={1032} height={812} alt="" unoptimized className="aspect-[1032/812] w-full rounded-[2rem] object-cover" /> : null}
      {brand.terms ? (
        <section aria-label="Condiciones del programa" className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-6 ${preview || !(rule || theme.coverUrl) ? "" : "md:col-span-2"}`}>
          <p className="font-bold text-slate-950">Condiciones</p>
          <p className="mt-2 whitespace-pre-line break-words text-sm leading-6 text-slate-700">{brand.terms}</p>
        </section>
      ) : null}
    </div>
  );
}
