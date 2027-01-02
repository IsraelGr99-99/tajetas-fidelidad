import { stampsText } from "@/domain/loyalty/stamps";

/** Lo que dicen los pases, igual en Google y en Apple (ADR-048 y 053). Los datos los arma PostgreSQL; aquí solo se redactan. */
export type BusinessSnapshot = {
  business_slug: string;
  business_name: string;
  program_name: string | null;
  background_color: string;
  logo_path: string | null;
  /** Opcionales: logotipo ancho y portada del diseño de la tarjeta. */
  wide_logo_path?: string | null;
  cover_path?: string | null;
  stamps_required: number | null;
  /** Regla vigente: lo que se gana con los sellos nuevos. */
  reward_description: string | null;
  program: "open" | "redeem_only" | "closed";
};

export type CardSnapshot = {
  public_serial: string;
  version: number;
  stamps_balance: number;
  rewards_balance: number;
  display_name: string | null;
  customer_active: boolean;
  stamps_required: number | null;
  /** Recompensas ya ganadas, en orden de canje (20270101110000_recompensas_y_sellos_visibles.sql). */
  pending_rewards?: { reward_description: string }[];
};

/** Google recomienda 20 caracteres para estos textos; más largos se cortan en pantallas chicas. */
export const shortText = (value: string, max = 20) => {
  const chars = [...value.trim()];
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
};

export const HOW_TO_USE = "Abre tu tarjeta desde el enlace y muestra el código QR al pagar. El código cambia cada 2 minutos por seguridad.";

export function ruleText(b: BusinessSnapshot): string {
  if (b.program !== "open") return "Este programa no está sumando sellos por ahora. Los que ya tienes siguen guardados.";
  return b.stamps_required && b.reward_description ? `Al juntar ${stampsText(b.stamps_required)}: ${b.reward_description}.` : "Programa en pausa.";
}

/** Recompensas que se listan en el pase; el resto se resume. */
const WALLET_REWARDS = 3;
const ANONYMOUS = "Cliente";

/** Nombre opcional del cliente. Si escribió ahí un correo o un teléfono, no sale de Loyalty. */
export function accountName(card: CardSnapshot) {
  const name = card.customer_active ? (card.display_name?.trim() ?? "") : "";
  return !name || name.includes("@") || name.replace(/\D/g, "").length >= 7 ? ANONYMOUS : shortText(name);
}

export function balanceText(balance: number, required: number) {
  if (!required) return String(balance);
  const shown = Math.min(balance, required);
  const long = `${shown} de ${required}`;
  return long.length <= 7 ? long : `${shown}/${required}`;
}

/** Lo ya ganado, con el texto de su versión. Null si no hay nada o si la tarjeta se dio de baja. */
export function pendingText(card: CardSnapshot): string | null {
  const pending = card.customer_active ? (card.pending_rewards ?? []).slice(0, WALLET_REWARDS) : [];
  if (pending.length === 0) return null;
  const more = card.rewards_balance - pending.length;
  return [...pending.map((r, i) => `${i + 1}. ${r.reward_description}`), ...(more > 0 ? [`Y ${more} más.`] : [])].join("\n");
}
