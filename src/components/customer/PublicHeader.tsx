import Image from "next/image";
import type { ReactNode } from "react";
import type { CardTheme } from "@/domain/loyalty/branding";

/** Encabezado de la página pública. Lo usan `/c/[slug]` y la vista previa del diseño. */
export function PublicHeader({ theme, children }: { theme: CardTheme; children: ReactNode }) {
  return (
    <div className="border-b" style={{ backgroundColor: theme.background, color: theme.text, borderColor: `${theme.text}33` }}>
      <div className="mx-auto flex min-h-20 max-w-5xl items-center justify-between gap-4 px-5 py-3">
        {theme.wideLogoUrl
          ? <Image src={theme.wideLogoUrl} width={1280} height={400} alt={theme.businessName} unoptimized className="aspect-[16/5] h-auto w-40 min-w-0 object-contain object-left" />
          : <span className="flex min-w-0 items-center gap-3">
            {theme.logoUrl ? <Image src={theme.logoUrl} width={44} height={44} alt="" unoptimized className="h-11 w-11 shrink-0 rounded-xl bg-white object-contain p-1" /> : null}
            <span className="min-w-0 break-words text-lg font-bold">{theme.businessName}</span>
          </span>}
        {children}
      </div>
    </div>
  );
}
