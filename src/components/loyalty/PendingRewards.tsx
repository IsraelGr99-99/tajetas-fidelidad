import type { PendingReward } from "@/domain/loyalty/stamps";
import { countOf } from "@/domain/loyalty/stamps";
import { formatDate, formatMxn } from "@/lib/format";

/**
 * Recompensas ganadas y sin canjear, con el texto y las condiciones de la regla con que se ganó cada una.
 * El orden viene de la base y es el mismo en que las descuenta. `total` es el saldo:
 * si hay más de las que se listan, se dice.
 */
export function PendingRewards({ rewards, total, className }: { rewards: PendingReward[]; total: number; className?: string }) {
  if (rewards.length === 0) return null;
  const more = total - rewards.length;
  return (
    <div className={className}>
      <ol className="divide-y divide-tabaco/10">
        {rewards.map((r, i) => (
          <li key={i} className="py-3 text-tabaco">
            <span className="block break-words font-semibold">{r.description}</span>
            <RewardTerms conditions={r.conditions} capCents={r.capCents} className="text-sm text-tabaco/80" />
            <span className="block text-sm text-tabaco/75">
              {i === 0 && total > 1 ? "Se canjea primero · " : ""}Ganada el {formatDate(r.earnedAt)}
            </span>
          </li>
        ))}
      </ol>
      {more > 0 ? <p className="border-t border-tabaco/10 pt-3 text-sm text-tabaco/75">Y {countOf(more, "recompensa más", "recompensas más")}.</p> : null}
    </div>
  );
}

/** Condiciones de una recompensa. Las ganadas con reglas anteriores conservan su valor máximo. */
export function RewardTerms({ conditions, capCents, className = "" }: { conditions: string | null; capCents: number | null; className?: string }) {
  if (!conditions && !capCents) return null;
  return (
    <span className={`block ${className}`}>
      {conditions ? <span className="block whitespace-pre-line break-words">{conditions}</span> : null}
      {capCents ? <span className="block">Valor máximo: {formatMxn(capCents)}</span> : null}
    </span>
  );
}
