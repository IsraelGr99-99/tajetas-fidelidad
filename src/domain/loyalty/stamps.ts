/**
 * Textos sobre sellos y recompensas. Las cantidades las calcula PostgreSQL
 * (`staff_claim_card`, `my_card_status`); aquí solo se redactan.
 */
export type PendingReward = {
  description: string;
  earnedAt: string;
  /** Condiciones de la versión con que se ganó. */
  conditions: string | null;
  /** Tope en dinero de las recompensas ganadas antes de ADR-041. */
  capCents: number | null;
};

/** Resultado de dar N sellos en una visita: la posición 0 es uno, la 1 es dos… hasta el máximo de la regla. */
export type EarnPreview = { stampsAdded: number; rewardIssued: boolean; stampsBalance: number };

export type EarnLimit = { maxPerDay: number; earnedToday: number; blocked: "too_soon" | "daily_limit" | null; retryAfterSeconds: number };

export const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const stampsText = (n: number) => countOf(n, "sello", "sellos");

/** Sellos que quedan después de completar una tarjeta. */
export function describeLeftover(balance: number, required: number): string {
  if (balance === 0) return "empieza una tarjeta nueva";
  const left = balance === 1 ? "queda 1 sello" : `quedan ${balance} sellos`;
  return balance >= required
    ? `${left}: la siguiente recompensa sale en la próxima visita con sello`
    : `${left} para la siguiente`;
}

export function describeEarnPreview(p: EarnPreview, balance: number, required: number): string {
  const adds = p.stampsAdded === 1 ? "se sumará 1 sello" : `se sumarán ${p.stampsAdded} sellos`;
  return p.rewardIssued
    ? `${adds} y completa su tarjeta: gana 1 recompensa y ${describeLeftover(p.stampsBalance, required)}`
    : `${adds} (${balance} → ${p.stampsBalance} de ${required})`;
}

export const describeWait = (seconds: number) =>
  `Acaba de sumar. Podrá volver a hacerlo en ${countOf(Math.max(1, Math.ceil(seconds / 60)), "minuto", "minutos")}.`;

/** Por qué la base rechazaría ahora el sello, o si esta es la última visita del día. */
export function describeEarnLimit(limit: EarnLimit): string | null {
  if (limit.blocked === "daily_limit") return `Hoy ya no suma: llegó al máximo de ${countOf(limit.maxPerDay, "visita", "visitas")} con sello por día.`;
  if (limit.blocked === "too_soon") return describeWait(limit.retryAfterSeconds);
  return limit.earnedToday + 1 === limit.maxPerDay && limit.maxPerDay > 1 ? "Con esta visita llega al máximo de hoy." : null;
}

/** Sellos por visita, para cliente y personal. */
export function describeStampRule(maxPerVisit: number): string {
  return maxPerVisit === 1 ? "Cada visita suma 1 sello" : `Cada visita suma de 1 a ${maxPerVisit} sellos`;
}
