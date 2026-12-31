import Link from "next/link";
import { publicTexts } from "@/domain/customer/business-profile";
import { type PublicBusiness, inkOnPaper, ruleText } from "@/domain/customer/public-rule";
import { businessQr } from "@/lib/business-qr";
import { PrintButton } from "./PrintButton";

/** Código QR del enlace público: vista previa, descargas y cartel. Lo usan el panel de plataforma y Marca y textos. */
export async function BusinessQrPanel({ slug, name, enrollmentOpen, posterHref }: { slug: string; name: string; enrollmentOpen: boolean; posterHref: string }) {
  const qr = await businessQr(slug);
  return (
    <section aria-labelledby="codigo-qr" className="workspace-card p-5 sm:p-7">
      <h2 id="codigo-qr" className="text-xl font-bold text-slate-950">Código QR</h2>
      <div className="mt-5 grid items-start gap-6 sm:grid-cols-[14rem_minmax(0,1fr)]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr.svg} alt={`Código QR que abre la página de ${name}`} width={224} height={224} className="h-56 w-56 max-w-full rounded-2xl border border-slate-200 bg-white" />
        <div className="min-w-0 space-y-4">
          <p className="leading-7 text-slate-700">Abre la página de {name}. No caduca y funciona mientras no cambie el enlace.</p>
          <p className="break-all text-sm font-semibold text-slate-950">{qr.url}</p>
          <QrWarnings local={qr.local} enrollmentOpen={enrollmentOpen} />
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <a href={qr.png} download={`qr-${slug}.png`} className="workspace-action-secondary">Descargar PNG</a>
            <a href={qr.svg} download={`qr-${slug}.svg`} className="workspace-action-secondary">Descargar SVG</a>
            <Link href={posterHref} className="workspace-action-secondary">Ver cartel para imprimir</Link>
          </div>
          <p className="text-sm leading-6 text-slate-600">PNG para redes y documentos; SVG para una imprenta, porque no pierde calidad al agrandarlo.</p>
        </div>
      </div>
    </section>
  );
}

function QrWarnings({ local, enrollmentOpen }: { local: boolean; enrollmentOpen: boolean }) {
  return <>
    {local ? <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">Este entorno usa una dirección local: el código no funcionará en otros teléfonos. No lo imprimas desde aquí.</p> : null}
    {enrollmentOpen ? null : <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">El registro está cerrado: quien lo escanee verá la página, pero no podrá sacar su tarjeta.</p>}
  </>;
}

/**
 * Cartel de una hoja (carta o A4). En papel solo sale la hoja; los avisos y botones son para la pantalla. Texto y bordes en
 * tinta oscura sobre blanco, sin fondos: se lee igual en blanco y negro o con la impresión de fondos apagada.
 */
export async function BusinessPoster({ slug, profile, backHref }: { slug: string; profile: PublicBusiness; backHref: string }) {
  const qr = await businessQr(slug);
  const { theme, rule } = profile;
  const name = theme.businessName;
  const { headline } = publicTexts(name, profile.brand);
  const ink = inkOnPaper(theme);
  // Con textos largos o muchos sellos se cede espacio del código y del logotipo para no pasar de una hoja.
  const tight = name.length > 28 || (rule?.reward.length ?? 0) > 70 || (rule?.stampsRequired ?? 0) > 24;
  const stamps = rule?.stampsRequired ?? 0;
  const circle = stamps <= 10 ? "h-10 w-10 border-[3px]" : stamps <= 24 ? "h-7 w-7 border-2" : "h-5 w-5 border-2";
  return (
    <div className="space-y-6">
      <style>{"@page { margin: 10mm; }"}</style>
      <div className="space-y-4 print:hidden">
        <Link href={backHref} className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 underline underline-offset-4">← Volver</Link>
        <h1 className="text-3xl font-bold text-slate-950">Cartel para imprimir</h1>
        <QrWarnings local={qr.local} enrollmentOpen={profile.enrollmentOpen} />
        {rule ? null : <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">No hay un programa activo, así que el cartel no anuncia ninguna recompensa. Imprímelo cuando el programa esté publicado.</p>}
        <PrintButton />
        <p className="text-sm leading-6 text-slate-600">Antes de imprimir muchos, haz una prueba y escanéala con tu teléfono. {rule ? "Si después cambias la regla del programa, vuelve a imprimirlo." : ""}</p>
      </div>
      <section aria-label="Vista previa del cartel" style={{ borderColor: ink }} className={`mx-auto flex max-w-2xl break-inside-avoid flex-col items-center gap-5 rounded-3xl border-[10px] bg-white px-5 py-8 text-center text-black print:max-w-none ${tight ? "print:gap-2.5 print:py-4" : "print:gap-4 print:py-6"}`}>
        <div className="flex max-w-full flex-col items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {theme.logoUrl ? <img src={theme.logoUrl} alt="" width={96} height={96} className={`h-24 w-24 object-contain ${tight ? "print:h-16 print:w-16" : ""}`} /> : null}
          <p style={{ color: ink }} className={`max-w-full break-words font-bold leading-tight [overflow-wrap:anywhere] ${size(name, "text-4xl sm:text-5xl print:text-5xl", "text-3xl", "text-2xl")}`}>{name}</p>
        </div>
        {rule ? (
          <div className="max-w-full space-y-3">
            <p className={`break-words font-bold leading-tight [overflow-wrap:anywhere] ${size(rule.reward, "text-3xl", "text-2xl", "text-xl")}`}>{ruleText(rule)}</p>
            <div aria-hidden="true" className="mx-auto flex max-w-lg flex-wrap justify-center gap-1.5">
              {Array.from({ length: stamps }, (_, i) => <span key={i} style={{ borderColor: ink }} className={`rounded-full ${circle}`} />)}
            </div>
          </div>
        ) : null}
        {!rule || profile.brand.headline ? <p className="max-w-lg break-words text-lg leading-7 [overflow-wrap:anywhere]">{headline}</p> : null}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr.svg} alt={`Código QR que abre la página de ${name}`} width={384} height={384} className={`aspect-square w-full max-w-80 ${tight ? "print:w-[66mm]" : "print:w-[84mm]"}`} />
        <p className="text-2xl font-bold">{rule ? "Escanea y guarda tu tarjeta de sellos" : "Escanea y conoce nuestra página"}</p>
        <p className="max-w-lg text-lg leading-7">Abre la cámara de tu teléfono, apunta al código y toca el enlace.</p>
        <p className="max-w-full break-all text-sm">{qr.url}</p>
      </section>
    </div>
  );
}

/** Los textos largos bajan de tamaño para que el cartel no pase de una hoja. */
const size = (text: string, short: string, medium: string, long: string) => text.length <= 28 ? short : text.length <= 70 ? medium : long;
