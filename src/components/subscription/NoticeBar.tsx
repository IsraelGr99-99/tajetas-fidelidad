import Link from "next/link";
import type { SubscriptionNotice } from "@/domain/subscription/subscription";

const TONES = {
  info: "border-blue-200 bg-blue-50 text-blue-950",
  warn: "border-amber-300 bg-amber-50 text-amber-950",
  danger: "border-rose-300 bg-rose-50 text-rose-950",
} as const;

/** Franja de la consola. No es `alert`: se repite en cada página e interrumpiría al lector de pantalla. */
export function SubscriptionNoticeBar({ notice, href }: { notice: SubscriptionNotice; href?: string }) {
  return (
    <aside aria-label="Estado del programa" className={`border-b px-4 py-2.5 text-center text-sm leading-6 print:hidden ${TONES[notice.tone]}`}>
      <strong>{notice.title}.</strong> {notice.detail}
      {href ? <> <Link href={href} className="inline-flex min-h-6 items-center whitespace-nowrap font-bold underline underline-offset-4">Ver suscripción</Link></> : null}
    </aside>
  );
}
