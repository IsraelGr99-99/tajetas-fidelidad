import { z } from "zod";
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
      return { title: "Movimiento corregido", detail: "Se anuló un registro anterior", tone: "neutral" };
    case "manual_adjustment":
      return {
        title: `Ajuste: ${e.stamps_delta > 0 ? "+" : ""}${e.stamps_delta} ${Math.abs(e.stamps_delta) === 1 ? "sello" : "sellos"}`,
        detail: "Realizado por el negocio",
        tone: e.stamps_delta > 0 ? "positive" : "neutral",
      };
  }
}
