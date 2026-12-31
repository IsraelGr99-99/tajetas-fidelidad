import { StampMark } from "@/components/loyalty/StampMark";
import { publicTexts } from "@/domain/customer/business-profile";
import { type PublicBusiness, inkOnPaper, ruleText } from "@/domain/customer/public-rule";

/**
 * Hoja del cartel (carta o A4), igual en la vista previa del diseño y al imprimir. Texto y bordes en tinta oscura sobre blanco:
 * se lee igual en blanco y negro o con la impresión de fondos apagada. El único fondo de color es el del logotipo ancho, que
 * suele ser claro; por eso el nombre va siempre también en tinta. El código QR es negro sobre blanco y nada lo tapa.
 * El acomodo depende del ancho de la hoja (`@container`), no del de la pantalla.
 */
export function PosterSheet({ profile, qr }: { profile: Pick<PublicBusiness, "theme" | "rule"> & { brand: Pick<PublicBusiness["brand"], "headline" | "description" | "cta"> }; qr: { svg: string; url: string } }) {
  const { theme, rule } = profile;
  const name = theme.businessName;
  const { headline } = publicTexts(name, profile.brand);
  const ink = inkOnPaper(theme);
  // Con textos largos o muchos sellos se cede espacio del código y del logotipo para no pasar de una hoja.
  const tight = name.length > 28 || (rule?.reward.length ?? 0) > 70 || (rule?.stampsRequired ?? 0) > 24;
  const stamps = rule?.stampsRequired ?? 0;
  const circle = stamps <= 10 ? "h-10 w-10 border-[3px]" : stamps <= 24 ? "h-7 w-7 border-2" : "h-5 w-5 border-2";
  return (
    <div className="@container mx-auto max-w-2xl break-inside-avoid print:max-w-none">
      <section aria-label="Vista previa del cartel" style={{ borderColor: ink }} className={`flex flex-col items-center gap-5 rounded-3xl border-[10px] bg-white px-5 py-8 text-center text-black ${tight ? "print:gap-2.5 print:py-4" : "print:gap-4 print:py-6"}`}>
        <div className="flex max-w-full flex-col items-center gap-3">
          {theme.wideLogoUrl ? (
            <span className="rounded-2xl px-6 py-3 [print-color-adjust:exact]" style={{ backgroundColor: theme.background }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={theme.wideLogoUrl} alt="" width={256} height={80} className={`aspect-[16/5] w-64 max-w-full object-contain ${tight ? "print:w-44" : ""}`} />
            </span>
          // eslint-disable-next-line @next/next/no-img-element
          ) : theme.logoUrl ? <img src={theme.logoUrl} alt="" width={96} height={96} className={`h-24 w-24 object-contain ${tight ? "print:h-16 print:w-16" : ""}`} /> : null}
          <p style={{ color: ink }} className={`max-w-full break-words font-bold leading-tight [overflow-wrap:anywhere] ${theme.wideLogoUrl ? "text-2xl" : size(name, "text-4xl @lg:text-5xl", "text-3xl", "text-2xl")}`}>{name}</p>
        </div>
        {rule ? (
          <div className="max-w-full space-y-3">
            <p className={`break-words font-bold leading-tight [overflow-wrap:anywhere] ${size(rule.reward, "text-3xl", "text-2xl", "text-xl")}`}>{ruleText(rule)}</p>
            <div aria-hidden="true" className="mx-auto flex max-w-lg flex-wrap justify-center gap-1.5">
              {Array.from({ length: stamps }, (_, i) => <span key={i} style={{ borderColor: ink, color: ink }} className={`grid place-items-center rounded-full ${circle}`}><StampMark icon={theme.stampIcon} /></span>)}
            </div>
          </div>
        ) : null}
        {!rule || profile.brand.headline ? <p className="max-w-lg break-words text-lg leading-7 [overflow-wrap:anywhere]">{headline}</p> : null}
        <div className={`flex w-full flex-col items-center justify-center gap-5 ${theme.coverUrl ? "@lg:flex-row" : ""}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {theme.coverUrl ? <img src={theme.coverUrl} alt="" width={1032} height={812} className="aspect-[1032/812] w-full max-w-80 rounded-2xl object-cover @lg:w-1/2 @lg:min-w-0 @lg:flex-1" /> : null}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr.svg} alt={`Código QR que abre la página de ${name}`} width={384} height={384} className={`aspect-square w-full max-w-80 bg-white ${theme.coverUrl ? "@lg:w-1/2 @lg:min-w-0 @lg:flex-1" : ""} ${tight ? "print:max-w-[66mm]" : "print:max-w-[84mm]"}`} />
        </div>
        <p className="text-2xl font-bold">{rule ? "Escanea y guarda tu tarjeta de sellos" : "Escanea y conoce nuestra página"}</p>
        <p className="max-w-lg text-lg leading-7">Abre la cámara de tu teléfono, apunta al código y toca el enlace.</p>
        <p className="max-w-full break-all text-sm">{qr.url}</p>
      </section>
    </div>
  );
}

/** Los textos largos bajan de tamaño para que el cartel no pase de una hoja. */
const size = (text: string, short: string, medium: string, long: string) => text.length <= 28 ? short : text.length <= 70 ? medium : long;
