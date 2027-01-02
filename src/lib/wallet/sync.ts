import "server-only";
import { after } from "next/server";
import { type WalletConfig, renderKey, walletAppliesTo } from "@/domain/wallet/config";
import type { BusinessSnapshot, CardSnapshot } from "@/domain/wallet/content";
import { appleWalletConfig, pushAppleBusiness, pushAppleCard } from "./apple";
import { type WalletDb, createWalletDb } from "./db";
import { WalletError, buildLoyaltyClass, buildLoyaltyObject, googleWalletConfig, upsert } from "./google";

/**
 * Orden de los envíos a Google (ADR-048). Google no ordena escrituras simultáneas, así que lo hace la base:
 * quien envía aparta la tarjeta (o la clase); si otro sello llega mientras tanto, encuentra el apartado y no envía nada,
 * y quien lo tiene vuelve a leer al terminar hasta que no quede nada nuevo. El apartado caduca solo a los 60 s.
 * Nada de aquí corre antes de responder un sello, y un fallo solo deja el pase pendiente.
 */
type Deps = { config: WalletConfig; db: WalletDb };
type Outcome = "synced" | "current" | "busy" | "none" | "failed";

/** Menos que el apartado de 60 s, con margen para avisar a la base. */
const ROUND_MS = 40_000;
const MAX_ROUNDS = 5;

function deps(): Deps | null {
  const config = googleWalletConfig();
  const db = config ? createWalletDb() : null;
  return config && db ? { config, db } : null;
}
const messageOf = (e: unknown) => (e instanceof WalletError ? e.message : "error interno");

async function syncClass({ config, db }: Deps, businessId: string, { force = false, roundMs = ROUND_MS } = {}): Promise<Outcome> {
  const render = renderKey(config);
  const claim = await db("wallet_class_begin", { p_business_id: businessId, p_issuer: config.issuerId, p_render: render, p_force: force });
  if (!claim.ok) return claim.code === "current" || claim.code === "busy" ? claim.code : "none";
  let { source, business } = claim as unknown as { source: string; business: BusinessSnapshot };
  let exists = claim.exists === true;
  const finish = (error: string | null, more: boolean) =>
    db("wallet_class_finish", { p_business_id: businessId, p_token: claim.token, p_render: render, p_source: source, p_error: error, p_continue: more });
  for (let round = 1; ; round++) {
    try {
      await upsert(config, "loyaltyClass", buildLoyaltyClass(config, String(claim.class_id), business), { exists, create: true, deadline: Date.now() + roundMs });
    } catch (e) {
      await finish(messageOf(e), false);
      return "failed";
    }
    exists = true;
    const done = await finish(null, round < MAX_ROUNDS);
    if (!done.ok || !done.more || round >= MAX_ROUNDS) return "synced";
    ({ source, business } = done as unknown as { source: string; business: BusinessSnapshot });
  }
}

/** El objeto necesita que la clase exista. Si otro la está creando, se le espera. */
async function ensureClass(d: Deps, businessId: string, deadline: number, force = false) {
  for (;;) {
    const outcome = await syncClass(d, businessId, { force, roundMs: deadline - Date.now() });
    if (outcome === "synced" || outcome === "current") return;
    if (outcome !== "busy" || Date.now() + 400 >= deadline) throw new WalletError("Google Wallet: la clase del negocio no se pudo crear");
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

async function syncPass(d: Deps, cardId: string, { create = false, rounds = MAX_ROUNDS, roundMs = ROUND_MS } = {}): Promise<{ outcome: Outcome; code?: string; objectId?: string; more?: boolean }> {
  const { config, db } = d;
  const claim = await db("wallet_pass_begin", { p_card_id: cardId, p_issuer: config.issuerId, p_create: create });
  if (!claim.ok) return { outcome: claim.code === "busy" ? "busy" : "none", code: claim.code };
  const ids = { objectId: String(claim.object_id), classId: String(claim.class_id) };
  const businessId = String(claim.business_id);
  let card = claim.card as CardSnapshot;
  let exists = claim.exists === true;
  let classExists = claim.class_exists === true;
  for (let round = 1; ; round++) {
    const deadline = Date.now() + roundMs;
    const finish = (error: string | null) => db("wallet_pass_finish", {
      p_card_id: cardId, p_token: claim.token, p_version: card.version, p_required: card.stamps_required ?? 0, p_error: error, p_continue: round < rounds,
    });
    try {
      // Una baja nunca crea nada en Google: si no existe, no hay nombre que quitar.
      const options = { exists, create: card.customer_active, deadline };
      if (!classExists && card.customer_active) await ensureClass(d, businessId, deadline);
      classExists = true;
      const body = buildLoyaltyObject(ids, card);
      try {
        await upsert(config, "loyaltyObject", body, options);
      } catch (e) {
        // La base cree que la clase existe, pero Google no la tiene: se crea y se intenta una vez más.
        if (!(e instanceof WalletError) || e.status !== 404) throw e;
        await ensureClass(d, businessId, deadline, true);
        await upsert(config, "loyaltyObject", body, options);
      }
    } catch (e) {
      await finish(messageOf(e));
      return { outcome: "failed" };
    }
    exists = true;
    const done = await finish(null);
    if (!done.ok || !done.more || round >= rounds) return { outcome: "synced", objectId: ids.objectId, more: done.more === true };
    card = done.card as CardSnapshot;
  }
}

/** Actualiza el pase de una tarjeta, si tiene. Nunca lanza: lo pendiente lo retoma la tarea programada. */
export async function syncGoogleWallet(cardId: string): Promise<void> {
  const d = deps();
  if (d) await syncPass(d, cardId).catch(() => undefined);
}

/** Programa la actualización después de responder: ni la barra ni el cliente esperan a Google ni a Apple, ni uno al otro. */
export function syncWalletAfterResponse(cardId: string | null | undefined) {
  if (!cardId) return;
  if (googleWalletConfig()) after(() => syncGoogleWallet(cardId));
  if (appleWalletConfig()) after(() => pushAppleCard(cardId));
}

/** Pases que se corrigen enseguida al cambiar la regla; el resto, por tandas en la tarea programada. */
const REFRESH_PASSES = 20;

/**
 * Vuelve a enviar la clase del negocio si cambió su marca, colores, imágenes, regla o estado: un solo envío actualiza
 * todos los pases guardados. Después corrige solo los pases que muestran otro número de sellos necesarios.
 */
export async function refreshWalletDesign(businessId: string): Promise<void> {
  const d = deps();
  if (!d) return;
  try {
    await syncClass(d, businessId);
    await drain(d, REFRESH_PASSES, Date.now() + ROUND_MS, businessId);
  } catch {
    // Queda pendiente para la tarea programada.
  }
}

export function refreshWalletDesignAfterResponse(businessId: string) {
  if (googleWalletConfig()) after(() => refreshWalletDesign(businessId));
  if (appleWalletConfig()) after(() => pushAppleBusiness(businessId));
}

export type WalletRun = { ok: boolean; classes: number; passes: number; failed: number; remaining: number };
/** Tres fallos seguidos: Google está caído o la llave no sirve; insistir solo gasta tiempo. */
const GIVE_UP_AFTER = 3;

async function drain(d: Deps, limit: number, until: number, businessId: string | null): Promise<WalletRun> {
  const due = await d.db("wallet_due", { p_issuer: d.config.issuerId, p_render: renderKey(d.config), p_limit: limit, p_business_id: businessId });
  const run = { classes: 0, passes: 0, failed: 0 };
  let inARow = 0;
  const jobs = [
    ...(due.classes as string[]).map((id) => ({ kind: "classes" as const, work: () => syncClass(d, id, { roundMs: 15_000 }) })),
    ...(due.passes as string[]).map((id) => ({ kind: "passes" as const, work: async () => (await syncPass(d, id, { rounds: 2, roundMs: 15_000 })).outcome })),
  ];
  // De uno en uno: muy por debajo de las 20 peticiones por segundo que permite Google.
  for (const { kind, work } of jobs) {
    if (Date.now() >= until || inARow >= GIVE_UP_AFTER) break;
    const outcome = await work();
    if (outcome === "synced") run[kind]++;
    if (outcome === "failed") run.failed++;
    inARow = outcome === "failed" ? inARow + 1 : 0;
  }
  return { ok: run.failed === 0, ...run, remaining: Math.max(0, Number(due.total) - run.classes - run.passes) };
}

/** Pone al día clases y pases atrasados. La llama `/api/wallet/sincronizar`. Null = Wallet sin configurar. */
export async function syncStalePasses(limit = 100, budgetMs = 60_000): Promise<WalletRun | null> {
  const d = deps();
  return d && drain(d, limit, Date.now() + budgetMs, null);
}

/** Lo que espera el cliente frente a la pantalla, como máximo por intento. */
const INTERACTIVE_MS = 12_000;
export type CreateResult = { ok: true; objectId: string } | { ok: false; code: string };

/** Prepara el pase que pidió el cliente y devuelve el id del objeto. Lanza solo si la base no responde. */
export async function createGoogleWalletPass(cardId: string): Promise<CreateResult> {
  const d = deps();
  if (!d) return { ok: false, code: "not_configured" };
  const r = await syncPass(d, cardId, { create: true, rounds: 1, roundMs: INTERACTIVE_MS });
  if (r.outcome === "synced" && r.objectId) {
    if (r.more) after(() => syncGoogleWallet(cardId));
    return { ok: true, objectId: r.objectId };
  }
  return { ok: false, code: r.code ?? "google_unavailable" };
}

export type WalletStatus = { offered: boolean; testMode: boolean; hasGooglePass: boolean };

/** Qué mostrarle al cliente. Si su pase quedó atrasado, lo pone al día en segundo plano. */
export async function walletStatusForCard(cardId: string, businessSlug: string): Promise<WalletStatus> {
  const hidden = { offered: false, testMode: false, hasGooglePass: false };
  const d = deps();
  if (!d) return hidden;
  try {
    const s = await d.db("wallet_pass_status", { p_card_id: cardId, p_issuer: d.config.issuerId });
    if (s.due) after(() => syncGoogleWallet(cardId));
    const offered = walletAppliesTo(d.config, businessSlug) && s.open === true && (s.has_logo === true || d.config.logoUrl !== null);
    return { offered, testMode: d.config.mode === "demo", hasGooglePass: s.saved === true };
  } catch {
    return hidden;
  }
}
