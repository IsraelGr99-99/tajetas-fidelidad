import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { PRIVACY_VERSION } from "@/domain/customer/contact";
import { formatDate } from "@/lib/format";

/** Marco común de los textos legales. Todos se muestran como borrador hasta que los apruebe un abogado. */
export function LegalDocument({ title, version, back, notice, children }: { title: string; version: string; back: { href: string; label: string }; notice?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-crema px-5 py-8 text-tabaco sm:py-12">
      <main id="contenido" className="mx-auto max-w-2xl rounded-3xl border border-tabaco/10 bg-papel p-6 sm:p-10">
        <Link href={back.href} className="text-sm font-bold text-arcilla-texto">← {back.label}</Link>
        <p className="bitacora mt-8 text-tabaco/75">Versión {formatDate(`${version.slice(0, 10)}T12:00:00-06:00`)}</p>
        <h1 className="mt-2 break-words text-3xl sm:text-4xl">{title}</h1>
        <p role="note" className="mt-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
          Borrador pendiente de revisión legal: un abogado debe revisarlo antes de usarlo con clientes reales.
        </p>
        {notice}
        <div className="mt-8 space-y-6 leading-7 text-tabaco/85 [&_h2]:text-2xl [&_h2]:text-tabaco [&_p]:mt-2 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6">{children}</div>
      </main>
    </div>
  );
}

/** Aviso de un negocio a sus clientes: lleva la versión que ellos aceptan. */
export function PrivacyDocument(props: Omit<ComponentProps<typeof LegalDocument>, "version">) {
  return <LegalDocument version={PRIVACY_VERSION} {...props} />;
}
