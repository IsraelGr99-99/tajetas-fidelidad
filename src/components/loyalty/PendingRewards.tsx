import type { PendingReward } from "@/domain/loyalty/stamps";
import { countOf } from "@/domain/loyalty/stamps";
import { formatDate } from "@/lib/format";

/**
 * Recompensas ganadas y sin canjear, con el texto de la regla con que se ganó cada una.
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
