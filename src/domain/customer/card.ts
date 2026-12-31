import { z } from "zod";
import { countOf } from "@/domain/loyalty/stamps";
import { formatDate } from "@/lib/format";
import { programStateSchema } from "@/domain/subscription/subscription";

/**
 * Recompensas ganadas y sin canjear, en el orden en que se descuentan. Los campos con valor por
 * omisión llegan con las migraciones 20270101110000 y 20270102100000; sin ellas la página sigue funcionando.
 */
export const pendingRewardsSchema = z
  .array(z.object({
    reward_description: z.string(),
    earned_at: z.string(),
    reward_conditions: z.string().nullable().default(null),
    reward_value_cap_cents: z.number().int().nullable().default(null),
  }).transform((r) => ({ description: r.reward_description, earnedAt: r.earned_at, conditions: r.reward_conditions, capCents: r.reward_value_cap_cents })))
  .default([]);

/** Contrato de `get_my_card()`: se valida la respuesta del servidor antes de usarla. */
export const historyEntrySchema = z.object({
  id: z.uuid(),
  event_type: z.enum(["earn", "reward_issued", "redeem", "reverse", "manual_adjustment"]),
  stamps_delta: z.number().int(),
  rewards_delta: z.number().int(),
  occurred_at: z.string(),
  branch_name: z.string().nullable(),
  reward_value_cap_cents: z.number().int().nullable(),
  /** Solo en una anulación: qué movimiento corrigió y de cuándo era. Llegan con la migración 20270106100000. */
  reversed_type: z.string().nullish(),
  reversed_at: z.string().nullish(),
});

export const myCardSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    /** ¿Se suman sellos, solo se canjea o está en pausa? Sin motivo: no es asunto del cliente. */
    program: programStateSchema.default("open"),
    card: z.object({
      id: z.uuid(),
      public_serial: z.string(),
      stamps_balance: z.number().int().nonnegative(),
      rewards_balance: z.number().int().nonnegative(),
      version: z.number().int().nullable().default(null),
    }),
    customer: z.object({
      display_name: z.string().nullable(),
      contact_channel: z.enum(["email", "phone"]),
      contact_masked: z.string().nullable(),
    }),
    campaign: z
      .object({
        name: z.string(),
        version: z.number().int(),
        stamps_required: z.number().int().positive(),
        reward_description: z.string(),
        stamp_conditions: z.string().nullable().default(null),
        reward_conditions: z.string().nullable().default(null),
        /** Solo en reglas publicadas antes de ADR-041. */
        reward_cap_max_cents: z.number().int().nullable().default(null),
        stamps_per_purchase: z.number().int().positive().nullable().default(null),
        max_earns_per_day: z.number().int().positive().nullable().default(null),
      })
      .nullable(),
    pending_rewards: pendingRewardsSchema,
    history: z.array(historyEntrySchema),
  }),
  z.object({ ok: z.literal(false), code: z.string() }),
]);

export type MyCard = Extract<z.infer<typeof myCardSchema>, { ok: true }>;
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

/** Qué cambió en la tarjeta con una corrección. De qué día era el original va en el detalle. */
function describeReversal({ stamps_delta: stamps, rewards_delta: rewards }: HistoryEntry): string {
  const phrase = (sign: number, one: string, many: string) => {
    const s = Math.sign(stamps) === sign ? Math.abs(stamps) : 0;
    const r = Math.sign(rewards) === sign ? Math.abs(rewards) : 0;
    if (!s && !r) return null;
    const things = [s ? countOf(s, "sello", "sellos") : null, r ? countOf(r, "recompensa", "recompensas") : null].filter(Boolean).join(" y ");
    return `${s + r === 1 ? one : many} ${things}`;
  };
  const text = [phrase(-1, "se quitó", "se quitaron"), phrase(1, "se devolvió", "se devolvieron")].filter(Boolean).join(" y ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Movimiento corregido";
}

/** «tu visita del 30 de diciembre de 2026» (QA-15). Sin el dato, no se inventa. */
function reversedRecord({ reversed_type: type, reversed_at: at }: HistoryEntry): string {
  if (!type || !at) return "un registro anterior";
  return `${type === "earn" ? "tu visita" : type === "redeem" ? "tu canje" : type === "manual_adjustment" ? "el ajuste" : "el registro"} del ${formatDate(at)}`;
}

/** Texto legible de un movimiento del historial. */
export function describeHistoryEntry(e: HistoryEntry): { title: string; detail: string | null; tone: "positive" | "reward" | "neutral" } {
  switch (e.event_type) {
    case "earn":
      return { title: e.stamps_delta === 1 ? "Sello por tu visita" : `${e.stamps_delta} sellos por tu visita`, detail: e.branch_name, tone: "positive" };
    case "reward_issued":
      return { title: "¡Recompensa desbloqueada!", detail: "Completaste tu tarjeta", tone: "reward" };
    case "redeem":
      return { title: "Recompensa canjeada", detail: e.branch_name, tone: "neutral" };
    case "reverse":
      return { title: describeReversal(e), detail: `El negocio corrigió ${reversedRecord(e)}. Si no lo reconoces, pregunta en el mostrador.`, tone: "neutral" };
    case "manual_adjustment":
      return {
        title: `Ajuste: ${e.stamps_delta > 0 ? "+" : ""}${e.stamps_delta} ${Math.abs(e.stamps_delta) === 1 ? "sello" : "sellos"}`,
        detail: "Realizado por el negocio",
        tone: e.stamps_delta > 0 ? "positive" : "neutral",
      };
  }
}
