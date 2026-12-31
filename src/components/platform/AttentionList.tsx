import Link from "next/link";
import { type Attention, type AttentionReason, attentionView, REASON_LABELS } from "@/domain/platform/overview";
import { PLATFORM_BUSINESSES_PATH } from "@/domain/staff/routes";

const EDGE = { danger: "border-l-rose-700", warn: "border-l-amber-500", neutral: "border-l-slate-400" };

export type AttentionItem = Attention & { id: string; name: string; others: AttentionReason[] };

/** Un renglón por negocio, con su pendiente más urgente y el botón que lleva a resolverlo. */
export function AttentionList({ items, now }: { items: AttentionItem[]; now: number }) {
  return (
    <ol className="space-y-3">
      {items.map((item) => {
        const view = attentionView(item, now);
        const href = `${PLATFORM_BUSINESSES_PATH}/${item.id}`;
        return (
          <li key={item.id} className={`flex flex-col gap-3 rounded-2xl border border-l-4 border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-5 ${EDGE[view.tone]}`}>
            <div className="min-w-0">
              <p className="break-words text-sm font-semibold text-slate-700">{item.name}</p>
              <p className="font-bold text-slate-950">{view.title}</p>
              <p className="text-sm leading-6 text-slate-700">{view.detail}</p>
              {item.others.length ? <p className="text-sm leading-6 text-slate-700">También: {item.others.map((r) => REASON_LABELS[r].toLowerCase()).join(", ")}.</p> : null}
            </div>
            <Link prefetch={false} href={`${href}#${view.hash}`} className="workspace-action-secondary shrink-0">{view.action}<span className="sr-only"> de {item.name}</span></Link>
          </li>
        );
      })}
    </ol>
  );
}

/** Los pendientes de un solo negocio, arriba de su detalle. */
export function BusinessAttention({ attention, now }: { attention: Attention[]; now: number }) {
  if (!attention.length) return null;
  return (
    <section aria-labelledby="pendientes" className="rounded-3xl border border-amber-300 bg-amber-50 p-5 text-amber-950 sm:p-6">
      <h2 id="pendientes" className="text-lg font-bold">{attention.length === 1 ? "1 pendiente" : `${attention.length} pendientes`}</h2>
      <ul className="mt-2 space-y-3">
        {attention.map((a) => {
          const view = attentionView(a, now);
          return (
            <li key={a.reason} className="text-sm leading-6">
              <p className="font-bold">{view.title}</p>
              <p>{view.detail}</p>
              <a href={`#${view.hash}`} className="inline-flex min-h-11 items-center font-bold underline underline-offset-4">{view.action}</a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
