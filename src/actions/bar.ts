"use server";

import { z } from "zod";
import { pendingRewardsSchema } from "@/domain/customer/card";
import { PROGRAM_LIMITS } from "@/domain/loyalty/campaign";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { type EarnLimit, type EarnPreview, type PendingReward, describeWait } from "@/domain/loyalty/stamps";
import { generateHoldToken, parseHoldToken, parseScanPayload } from "@/lib/scan-token";
import { getStaffSession } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { syncWalletAfterResponse } from "@/lib/wallet/sync";

/**
 * Operaciones de barra. Las Server Actions son invocables por POST directo, así que
 * cada una verifica sesión y sucursal; la autorización final la hace PostgreSQL.
 * El navegador nunca decide saldos ni límites: solo envía el código escaneado y
 * cuántos sellos eligió el personal.
 *
 * Flujo: escanear → `claimCardAction` (consume el QR del cliente y aparta la tarjeta
 * 5 min para esta persona y sucursal) → `addStampAction` o `redeemAction` con el apartado.
 */

type Failure = { ok: false; error: string; code?: string };

async function operatorContext() {
  const session = await getStaffSession();
  if (session.status !== "staff") return { error: { ok: false, error: rpcErrorMessage("not_authenticated"), code: "not_authenticated" } as Failure };
  if (!session.activeBranch) return { error: { ok: false, error: "Elige una sucursal antes de operar.", code: "no_branch" } as Failure };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: { ok: false, error: "El servicio no está disponible en este momento. Inténtalo más tarde.", code: "not_configured" } as Failure };
  return { session, branchId: session.activeBranch.id, supabase };
}

function fail(code: unknown): Failure {
  return { ok: false, error: rpcErrorMessage(code), code: typeof code === "string" ? code : undefined };
}

const networkFailure: Failure = { ok: false, error: "No hubo respuesta. Revisa tu internet y reintenta.", code: "network" };

// ---------------------------------------------------------------------
// Escanear y apartar la tarjeta
// ---------------------------------------------------------------------
export type ClaimResult =
  | {
      ok: true;
      purpose: "identify" | "redeem";
      hold: string;
      holdExpiresAt: string;
      displayName: string | null;
      contactMasked: string | null;
      stampsBalance: number;
      rewardsBalance: number;
      stampsRequired: number;
      /** En un canje, la recompensa que se descontará; en una visita, la de la regla vigente. */
      rewardDescription: string | null;
      rewardConditions: string | null;
      /** Qué compras suman sello, en palabras del negocio. */
      stampConditions: string | null;
      /** Ganadas y sin canjear, en el orden en que se descuentan. */
      pendingRewards: PendingReward[];
      /** Resultado de dar 1, 2… sellos, hasta el máximo por visita. */
      earnPreview: EarnPreview[];
      earnLimit: EarnLimit | null;
      /** Solo si lo autorizó con el texto vigente. Nunca la fecha. */
      birthdayThisMonth?: boolean;
    }
  | Failure;

const claimResponse = z.object({
  ok: z.literal(true),
  purpose: z.enum(["identify", "redeem"]),
  expires_at: z.string(),
  display_name: z.string().nullable(),
  contact_masked: z.string().nullable(),
  stamps_balance: z.number().int(),
  rewards_balance: z.number().int(),
  stamps_required: z.number().int(),
  reward_description: z.string().nullable(),
  reward_conditions: z.string().nullable().default(null),
  stamp_conditions: z.string().nullable().default(null),
  pending_rewards: pendingRewardsSchema,
  earn_preview: z.array(z.object({ stamps_added: z.number().int(), reward_issued: z.boolean(), stamps_balance: z.number().int() })).default([]),
  earn_limit: z
    .object({
      max_per_day: z.number().int(),
      earned_today: z.number().int(),
      blocked: z.enum(["too_soon", "daily_limit"]).nullable(),
      retry_after_seconds: z.number().int(),
      available_at: z.string().nullable().default(null),
      available_in_seconds: z.number().int().nullable().default(null),
    })
    .nullable()
    .default(null),
  birthday_this_month: z.boolean().default(false),
});

export async function claimCardAction(input: { payload: string }): Promise<ClaimResult> {
  const scan = parseScanPayload(String(input?.payload ?? "").slice(0, 200));
  if (!scan) return { ok: false, error: "Ese código no es una tarjeta válida de Loyalty.", code: "token_invalid" };

  const ctx = await operatorContext();
  if ("error" in ctx) return ctx.error!;

  const hold = generateHoldToken();
  const { data, error } = await ctx.supabase.rpc("staff_claim_card", {
    p_branch_id: ctx.branchId,
    p_token_hash: scan.hash,
    p_hold_hash: hold.hash,
  });
  if (error) return networkFailure;
  if (!data?.ok) return fail(data?.code);
  if (data.stamps_required === null) return fail("no_active_campaign");
  const r = claimResponse.parse(data);
  return {
    ok: true,
    purpose: r.purpose,
    hold: hold.token,
    holdExpiresAt: r.expires_at,
    displayName: r.display_name,
    contactMasked: r.contact_masked,
    stampsBalance: r.stamps_balance,
    rewardsBalance: r.rewards_balance,
    stampsRequired: r.stamps_required,
    rewardDescription: r.reward_description,
    rewardConditions: r.reward_conditions,
    stampConditions: r.stamp_conditions,
    pendingRewards: r.pending_rewards,
    earnPreview: r.earn_preview.map((p) => ({ stampsAdded: p.stamps_added, rewardIssued: p.reward_issued, stampsBalance: p.stamps_balance })),
    earnLimit: r.earn_limit && {
      maxPerDay: r.earn_limit.max_per_day,
      earnedToday: r.earn_limit.earned_today,
      blocked: r.earn_limit.blocked,
      retryAfterSeconds: r.earn_limit.retry_after_seconds,
      availableAt: r.earn_limit.available_at,
      availableInSeconds: r.earn_limit.available_in_seconds,
    },
    birthdayThisMonth: r.birthday_this_month,
  };
}

/** Cancela el apartado: el cliente tendrá que mostrar un código nuevo. */
export async function releaseHoldAction(input: { hold: string }): Promise<{ ok: boolean }> {
  const hold = parseHoldToken(input?.hold);
  if (!hold) return { ok: false };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false };
  const { error } = await supabase.rpc("staff_release_hold", { p_hold_hash: hold.hash });
  return { ok: !error };
}

// ---------------------------------------------------------------------
// Sumar sellos
// ---------------------------------------------------------------------
const idempotencyKey = z.string().regex(/^[A-Za-z0-9:_-]{8,100}$/);

const stampInput = z.object({ hold: z.string().max(200), quantity: z.number().int().min(1).max(PROGRAM_LIMITS.perVisit), idempotencyKey });

export type StampResult =
  | { ok: true; replayed: boolean; stampsAdded: number; rewardsIssued: number; stampsBalance: number; rewardsBalance: number; stampsRequired: number }
  | (Failure & { retryAfterSeconds?: number });

const stampResponse = z.object({
  ok: z.literal(true),
  replayed: z.boolean(),
  card_id: z.uuid(),
  stamps_added: z.number().int(),
  rewards_issued: z.number().int(),
  stamps_balance: z.number().int(),
  rewards_balance: z.number().int(),
  stamps_required: z.number().int(),
});

/** La cantidad la decide el personal; la base la valida contra la regla vigente. */
export async function addStampAction(input: z.input<typeof stampInput>): Promise<StampResult> {
  const parsed = stampInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Revisa los datos.", code: "invalid_request" };
  const hold = parseHoldToken(parsed.data.hold);
  if (!hold) return { ok: false, error: "Vuelve a escanear el código del cliente.", code: "token_invalid" };

  const ctx = await operatorContext();
  if ("error" in ctx) return ctx.error!;

  const { data, error } = await ctx.supabase.rpc("add_stamp", {
    p_branch_id: ctx.branchId,
    p_hold_hash: hold.hash,
    p_quantity: parsed.data.quantity,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error) return networkFailure;
  if (!data?.ok) {
    const failure = fail(data?.code);
    // El mismo apartado sirve al terminar la espera: se dice cuánto falta.
    return data?.code === "too_soon" && typeof data.retry_after_seconds === "number"
      ? { ...failure, error: describeWait(data.retry_after_seconds), retryAfterSeconds: data.retry_after_seconds }
      : failure;
  }
  const r = stampResponse.parse(data);
  syncWalletAfterResponse(r.card_id);
  return {
    ok: true,
    replayed: r.replayed,
    stampsAdded: r.stamps_added,
    rewardsIssued: r.rewards_issued,
    stampsBalance: r.stamps_balance,
    rewardsBalance: r.rewards_balance,
    stampsRequired: r.stamps_required,
  };
}

// ---------------------------------------------------------------------
// Canjear una recompensa (el QR de canje es la confirmación del cliente)
// ---------------------------------------------------------------------
const redeemInput = z.object({ hold: z.string().max(200), idempotencyKey });

export type RedeemResult =
  | { ok: true; replayed: boolean; rewardValueCapCents: number | null; rewardDescription: string | null; rewardConditions: string | null; rewardsBalance: number }
  | Failure;

export async function redeemAction(input: z.input<typeof redeemInput>): Promise<RedeemResult> {
  const parsed = redeemInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Revisa los datos.", code: "invalid_request" };
  const hold = parseHoldToken(parsed.data.hold);
  if (!hold) return { ok: false, error: "Vuelve a escanear el código de canje.", code: "token_invalid" };

  const ctx = await operatorContext();
  if ("error" in ctx) return ctx.error!;

  const { data, error } = await ctx.supabase.rpc("redeem_reward", {
    p_branch_id: ctx.branchId,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_scan_token_hash: hold.hash,
  });
  if (error) return networkFailure;
  if (!data?.ok) return fail(data?.code);
  syncWalletAfterResponse(data.card_id);
  return {
    ok: true,
    replayed: Boolean(data.replayed),
    rewardValueCapCents: typeof data.reward_value_cap_cents === "number" ? data.reward_value_cap_cents : null,
    rewardDescription: typeof data.reward_description === "string" ? data.reward_description : null,
    rewardConditions: typeof data.reward_conditions === "string" ? data.reward_conditions : null,
    rewardsBalance: Number(data.rewards_balance),
  };
}
