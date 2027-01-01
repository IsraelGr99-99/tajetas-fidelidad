import type { CardTheme } from "@/domain/loyalty/branding";

/** Distintivo pequeño del negocio: su logotipo cuadrado o, si no hay, su inicial con los colores de la tarjeta. Decorativo. */
export function BrandMark({ theme, className = "h-10 w-10 rounded-xl text-lg" }: { theme: CardTheme; className?: string }) {
  return theme.logoUrl
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={theme.logoUrl} alt="" width={40} height={40} className={`shrink-0 border border-slate-200 bg-white object-contain p-0.5 ${className}`} />
    : <span aria-hidden="true" className={`grid shrink-0 place-items-center border font-black ${className}`} style={{ backgroundColor: theme.background, color: theme.text, borderColor: `${theme.text}33` }}>{theme.businessName.slice(0, 1)}</span>;
}
