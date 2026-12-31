import { countOf, describeBalance, describeLeftover, stampsText } from "@/domain/loyalty/stamps";

/** Respuesta de `/api/tarjeta/estado`. */
export type CardStatus = {
  version: number;
  stampsBalance: number;
  rewardsBalance: number;
  /** `null` si el programa está en pausa. */
  stampsRequired: number | null;
  tokenState: "active" | "scanned" | "expired" | "unknown";
  /** Texto de la recompensa que se canjea primero. */
  nextReward: string | null;
  lastChange: { kind: string; stampsAdded: number; rewardIssued: boolean; rewardDescription: string | null } | null;
};

/** Qué se le dice al cliente cuando su tarjeta cambia. */
export function describeCardChange(s: CardStatus): { title: string; detail: string } {
  const change = s.lastChange;
  const required = s.stampsRequired;
  const progress = required ? (s.stampsBalance >= required ? `${describeBalance(s.stampsBalance, required)}.` : `Llevas ${describeBalance(s.stampsBalance, required)}.`) : `Llevas ${stampsText(s.stampsBalance)}.`;
  const pending = s.rewardsBalance > 0 ? ` Tienes ${countOf(s.rewardsBalance, "recompensa lista", "recompensas listas")} para canjear.` : "";

  if (change?.rewardIssued) {
    const added = change.stampsAdded > 0 ? `Sumaste ${stampsText(change.stampsAdded)} y ganaste` : "Ganaste";
    const leftover = required && s.stampsBalance > 0 ? ` Te ${describeLeftover(s.stampsBalance, required)}.` : "";
    return { title: "¡Completaste tu tarjeta!", detail: `${added}: ${change.rewardDescription ?? "tu recompensa"}.${leftover}${s.rewardsBalance > 1 ? pending : ""}` };
  }
  if (change?.kind === "earn") {
    return { title: change.stampsAdded === 1 ? "¡Sello registrado!" : `¡${change.stampsAdded} sellos registrados!`, detail: progress + pending };
  }
  if (change?.kind === "redeem") {
    const left = s.rewardsBalance === 0 ? "Ya no tienes recompensas pendientes." : `Te ${s.rewardsBalance === 1 ? "queda" : "quedan"} ${countOf(s.rewardsBalance, "recompensa", "recompensas")}.`;
    return { title: "¡Disfruta tu recompensa!", detail: change.rewardDescription ? `Canjeaste: ${change.rewardDescription}. ${left}` : left };
  }
  // Correcciones y ajustes del negocio: no se celebran como si fueran un sello.
  return { title: "Tu tarjeta se actualizó", detail: progress + pending };
}
