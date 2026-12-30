/**
 * Textos sobre sellos y recompensas. Las cantidades las calcula PostgreSQL
 * (`staff_claim_card`, `my_card_status`); aquí solo se redactan.
 */
export type PendingReward = { description: string; earnedAt: string };

/** Resultado de acreditar N productos elegibles: la posición 0 es uno, la 1 es dos… */
export type EarnPreview = { stampsAdded: number; rewardIssued: boolean; stampsBalance: number };

export type EarnLimit = { maxPerDay: number; earnedToday: number; blocked: "too_soon" | "daily_limit" | null; retryAfterSeconds: number };

export const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const stampsText = (n: number) => countOf(n, "sello", "sellos");

/** Lo que hará la base con esos productos; más productos que el máximo dan lo mismo que el máximo. */
export function previewFor(previews: EarnPreview[], eligibleUnits: number): EarnPreview | null {
  return eligibleUnits > 0 ? (previews[Math.min(eligibleUnits, previews.length) - 1] ?? null) : null;
}

/** Sellos que quedan después de completar una tarjeta. */
export function describeLeftover(balance: number, required: number): string {
  if (balance === 0) return "empieza una tarjeta nueva";
  const left = balance === 1 ? "queda 1 sello" : `quedan ${balance} sellos`;
  return balance >= required
    ? `${left}: la siguiente recompensa sale en la próxima compra con sello`
    : `${left} para la siguiente`;
}

export function describeEarnPreview(p: EarnPreview, balance: number, required: number): string {
  const adds = p.stampsAdded === 1 ? "se sumará 1 sello" : `se sumarán ${p.stampsAdded} sellos`;
  return p.rewardIssued
    ? `${adds} y completa su tarjeta: gana 1 recompensa y ${describeLeftover(p.stampsBalance, required)}`
    : `${adds} (${balance} → ${p.stampsBalance} de ${required})`;
}

/** Por qué la base rechazaría ahora la compra, o si esta es la última del día. */
export function describeEarnLimit(limit: EarnLimit): string | null {
  if (limit.blocked === "daily_limit") return `Hoy ya no suma: llegó al máximo de ${countOf(limit.maxPerDay, "compra", "compras")} con sello por día.`;
  if (limit.blocked === "too_soon") {
    return `Acaba de sumar. Podrá volver a hacerlo en ${countOf(Math.max(1, Math.ceil(limit.retryAfterSeconds / 60)), "minuto", "minutos")}.`;
  }
  return limit.earnedToday + 1 === limit.maxPerDay && limit.maxPerDay > 1 ? "Con esta compra llega al máximo de hoy." : null;
}

/** Regla de sellos por compra, para cliente y personal. */
export function describeStampRule(stampsPerPurchase: number): string {
  return stampsPerPurchase === 1
    ? "Cada compra elegible suma 1 sello"
    : `Cada producto elegible suma 1 sello, hasta ${stampsPerPurchase} por compra`;
}
