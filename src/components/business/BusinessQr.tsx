import Link from "next/link";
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

/** Cartel de una hoja. En papel solo sale la hoja; los avisos y botones son para la pantalla. */
export async function BusinessPoster({ slug, name, headline, enrollmentOpen, backHref }: { slug: string; name: string; headline: string; enrollmentOpen: boolean; backHref: string }) {
  const qr = await businessQr(slug);
  return (
    <div className="space-y-6">
      <div className="space-y-4 print:hidden">
        <Link href={backHref} className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 underline underline-offset-4">← Volver</Link>
        <h1 className="text-3xl font-bold text-slate-950">Cartel para imprimir</h1>
        <QrWarnings local={qr.local} enrollmentOpen={enrollmentOpen} />
        <PrintButton />
        <p className="text-sm leading-6 text-slate-600">Antes de imprimir muchos, haz una prueba y escanéala con tu teléfono.</p>
      </div>
      <section aria-label="Vista previa del cartel" className="mx-auto flex max-w-2xl flex-col items-center gap-6 rounded-3xl border border-slate-300 bg-white px-6 py-12 text-center text-black print:max-w-none print:rounded-none print:border-0 print:p-0">
        <p className="max-w-full break-words text-4xl font-bold sm:text-5xl">{name}</p>
        <p className="max-w-lg break-words text-xl leading-8">{headline}</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr.svg} alt={`Código QR que abre la página de ${name}`} width={384} height={384} className="aspect-square w-full max-w-96" />
        <p className="text-2xl font-bold">Escanea y guarda tu tarjeta de sellos</p>
        <p className="max-w-lg text-lg leading-7">Abre la cámara de tu teléfono, apunta al código y toca el enlace.</p>
        <p className="max-w-full break-all text-sm">{qr.url}</p>
      </section>
    </div>
  );
}
