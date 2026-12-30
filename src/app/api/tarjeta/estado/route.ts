import type { NextRequest } from "next/server";
import { z } from "zod";
import type { CardStatus } from "@/domain/customer/card-status";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Estado en vivo de la tarjeta (ADR-040). Es una ruta y no una Server Action porque se
 * consulta cada pocos segundos: no pasa por React ni hace cola con las demás acciones, y
 * queda fuera del proxy, así que cuesta una sola RPC. `my_card_status` comprueba con el JWT
 * que la tarjeta sea de quien pregunta; ajena e inexistente reciben la misma respuesta.
 * Es POST para que ni la tarjeta ni el hash del código queden en los registros de URL.
 */
const input = z.object({ cardId: z.uuid(), ref: z.string().regex(/^[a-f0-9]{64}$/).nullable() });

const row = z.object({
  ok: z.literal(true),
  version: z.coerce.number(),
  stamps_balance: z.number().int(),
  rewards_balance: z.number().int(),
  stamps_required: z.number().int().nullish(),
  token_state: z.enum(["active", "scanned", "expired", "unknown"]),
  next_reward_description: z.string().nullish(),
  last_change: z
    .object({ kind: z.string().nullable(), stamps_added: z.number().int(), reward_issued: z.boolean(), reward_description: z.string().nullable() })
    .nullish(),
});

const reply = (body: CardStatus | null, status: number) =>
  Response.json(body ?? { error: "unavailable" }, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest) {
  // Sin cookie de sesión no hay nada que consultar: se evita el viaje a la base.
  if (!request.cookies.getAll().some((c) => c.name.startsWith("sb-"))) return reply(null, 401);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply(null, 400);
  const supabase = await createSupabaseServerClient();
  if (!supabase) return reply(null, 503);

  const { data, error } = await supabase.rpc("my_card_status", { p_card_id: parsed.data.cardId, p_token_hash: parsed.data.ref });
  if (error) return reply(null, 503);
  const status = row.safeParse(data);
  if (!status.success) return reply(null, 404);
  const s = status.data;
  const change = s.last_change;
  return reply({
    version: s.version,
    stampsBalance: s.stamps_balance,
    rewardsBalance: s.rewards_balance,
    stampsRequired: s.stamps_required ?? null,
    tokenState: s.token_state,
    nextReward: s.next_reward_description ?? null,
    lastChange: change
      ? { kind: change.kind ?? "", stampsAdded: change.stamps_added, rewardIssued: change.reward_issued, rewardDescription: change.reward_description }
      : null,
  }, 200);
}
