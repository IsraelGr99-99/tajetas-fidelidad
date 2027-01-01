import "server-only";
import { createHash } from "node:crypto";
import { after } from "next/server";
import { type AppleWalletConfig, appleAppliesTo, appleCanSign, appleRenderKey, readAppleWalletSetup } from "@/domain/wallet/apple-config";
import { createLimiter } from "@/lib/security/limiter";
import { type ApplePassContent, buildApplePass, passAuthorized } from "./apple-pass";
import { sendPushes } from "./apns";
import { type WalletDb, type WalletRow, createWalletDb } from "./db";

/**
 * Apple Wallet (ADR-053): entrega de pases, servicio web que consulta el iPhone y avisos.
 * El aviso no lleva el saldo: solo pide al aparato que pregunte. Lo que recibe se arma en ese momento con la base, así que
 * avisos repetidos, cruzados o tardíos nunca dejan un saldo viejo encima de uno nuevo.
 */
type Deps = { config: AppleWalletConfig; db: WalletDb };

export function appleWalletConfig(): AppleWalletConfig | null {
  const setup = readAppleWalletSetup(process.env);
  return setup.status === "ready" ? setup.config : null;
}
function deps(): Deps | null {
  const config = appleWalletConfig();
  const db = config ? createWalletDb() : null;
  return config && db ? { config, db } : null;
}
const signing = (d: Deps | null): d is Deps => d !== null && appleCanSign(d.config);

// ---------------------------------------------------------------------
// Pase
// ---------------------------------------------------------------------
const reply = (status: number, headers: Record<string, string> = {}) => new Response(null, { status, headers: { "Cache-Control": "no-store", ...headers } });
const passReply = (pass: Uint8Array) => new Response(new Uint8Array(pass), {
  headers: { "Content-Type": "application/vnd.apple.pkpass", "Content-Disposition": 'attachment; filename="tarjeta.pkpass"', "Cache-Control": "private, no-store" },
});

async function deliver({ config, db }: Deps, row: WalletRow): Promise<Uint8Array> {
  const content = row as unknown as ApplePassContent;
  const pass = await buildApplePass(config, content);
  // Si esto falla, lo peor es un aviso de más. Si mientras se firmaba cambió la tarjeta, se avisa otra vez: esta copia es vieja.
  const served = await db("wallet_apple_served", { p_serial: content.serial, p_seq: content.seq }).catch(() => null);
  if (served?.stale === true) after(() => pushAppleCard(String(served.card_id)));
  return pass;
}

export type ApplePassResult = { ok: true; response: Response } | { ok: false; code: string };
/** Descarga desde la tarjeta web. Quien llama ya comprobó con la sesión que la tarjeta es de esa persona. */
export async function issueApplePass(cardId: string): Promise<ApplePassResult> {
  const d = deps();
  if (!signing(d)) return { ok: false, code: "not_configured" };
  const row = await d.db("wallet_apple_issue", { p_card_id: cardId, p_render: appleRenderKey(d.config) });
  if (!row.ok) return { ok: false, code: row.code ?? "db_unavailable" };
  return { ok: true, response: passReply(await deliver(d, row)) };
}

// ---------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------
type Target = { device: string; card: string; token: string; seq: number };
export type AppleRun = { ok: boolean; sent: number; gone: number; failed: number; remaining: number };
const AFTER_MS = 40_000;

async function push(d: Deps, scope: { cardId?: string; businessId?: string; limit: number }, until: number): Promise<AppleRun> {
  const due = await d.db("wallet_apple_push_due", { p_render: appleRenderKey(d.config), p_card_id: scope.cardId ?? null, p_business_id: scope.businessId ?? null, p_limit: scope.limit });
  const targets = due.targets as Target[];
  const results = await sendPushes(d.config, targets.map((t) => t.token), until);
  const done = results.flatMap((r, i) => (r ? [{ ...targets[i], outcome: r.outcome, error: r.outcome === "failed" ? r.error : null, gone_at: r.outcome === "gone" ? r.goneAt : null }] : []));
  if (done.length > 0) await d.db("wallet_apple_push_done", { p_results: done });
  const count = (outcome: string) => done.filter((r) => r.outcome === outcome).length;
  return { ok: count("failed") === 0, sent: count("sent"), gone: count("gone"), failed: count("failed"), remaining: Math.max(0, Number(due.total) - count("sent") - count("gone")) };
}

/** Avisa a los aparatos de una tarjeta. Nunca lanza: lo pendiente lo retoma la tarea programada. */
export async function pushAppleCard(cardId: string): Promise<void> {
  const d = deps();
  if (signing(d)) await push(d, { cardId, limit: 20 }, Date.now() + AFTER_MS).catch(() => undefined);
}

/** Cambió la marca, el diseño, la regla o el estado: avisa a un primer lote; el resto, por tandas en la tarea programada. */
export async function pushAppleBusiness(businessId: string): Promise<void> {
  const d = deps();
  if (signing(d)) await push(d, { businessId, limit: 200 }, Date.now() + AFTER_MS).catch(() => undefined);
}

/** Tarea programada. Null = Apple Wallet apagado o sin certificado vigente. */
export async function pushAppleDue(budgetMs = 60_000): Promise<AppleRun | null> {
  const d = deps();
  if (!signing(d)) return null;
  await d.db("wallet_apple_forget", {});
  return push(d, { limit: 500 }, Date.now() + budgetMs);
}

export type AppleWalletStatus = { offered: boolean; saved: boolean };
/** Qué mostrarle al cliente. Si su pase quedó atrasado, avisa otra vez en segundo plano. */
export async function appleStatusForCard(cardId: string, businessSlug: string): Promise<AppleWalletStatus> {
  const d = deps();
  if (!d) return { offered: false, saved: false };
  try {
    const s = await d.db("wallet_apple_status", { p_card_id: cardId, p_render: appleRenderKey(d.config) });
    if (s.due === true) after(() => pushAppleCard(cardId));
    return { offered: signing(d) && appleAppliesTo(d.config, businessSlug) && s.open === true, saved: s.saved === true };
  } catch {
    return { offered: false, saved: false };
  }
}

// ---------------------------------------------------------------------
// Servicio web que llama el iPhone. Códigos según la documentación de Apple; los demás son nuestros: 400 (mal formado),
// 429 (demasiadas peticiones) y 503 (apagado, certificado vencido o base caída).
// ---------------------------------------------------------------------
type PassPath = { passTypeId: string; serial: string };
type DevicePath = { deviceId: string; passTypeId: string };

const perPass = createLimiter(60, 60_000);
const perDevice = createLimiter(60, 60_000);
const perLog = createLimiter(20, 60_000);
const MAX_BODY = 16 * 1024;
const DEVICE = /^[\x21-\x7e]{8,200}$/;
/** El identificador del aparato autentica la consulta de cambios: se guarda su huella, como una contraseña. */
const deviceHash = (id: string) => createHash("sha256").update(`apple-device:${id}`).digest("hex");

async function readJson(request: Request): Promise<unknown> {
  if (!request.body || Number(request.headers.get("content-length")) > MAX_BODY) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

/** El token se comprueba sin tocar la base: quien adivina no le cuesta nada al servidor. */
function admit(request: Request, path: PassPath, needsSignature: boolean): Deps | Response {
  const d = deps();
  if (!d || (needsSignature && !signing(d))) return reply(503);
  if (!passAuthorized(d.config, path.passTypeId, path.serial, request.headers.get("authorization"))) return reply(401);
  return perPass(path.serial) ? d : reply(429, { "Retry-After": "60" });
}
const guarded = (work: () => Promise<Response>) => work().catch(() => reply(503));

export const registerDevice = (request: Request, path: PassPath & DevicePath) => guarded(async () => {
  const d = admit(request, path, false);
  if (d instanceof Response) return d;
  const body = (await readJson(request)) as { pushToken?: unknown } | null;
  const token = typeof body?.pushToken === "string" ? body.pushToken.toLowerCase() : "";
  if (!DEVICE.test(path.deviceId) || !/^[0-9a-f]{32,400}$/.test(token)) return reply(400);
  const r = await d.db("wallet_apple_register", { p_device: deviceHash(path.deviceId), p_serial: path.serial, p_push_token: token });
  if (!r.ok) return r.code === "no_pass" ? reply(401) : r.code === "rate_limited" ? reply(429, { "Retry-After": "3600" }) : reply(400);
  // Entre la descarga y el registro pudo entrar un sello: el primer aviso hace que el aparato pregunte.
  after(() => pushAppleCard(String(r.card_id)));
  return reply(r.code === "created" ? 201 : 200);
});

export const unregisterDevice = (request: Request, path: PassPath & DevicePath) => guarded(async () => {
  const d = admit(request, path, false);
  if (d instanceof Response) return d;
  if (!DEVICE.test(path.deviceId)) return reply(400);
  await d.db("wallet_apple_unregister", { p_device: deviceHash(path.deviceId), p_serial: path.serial });
  return reply(200);
});

/** Un aparato desconocido recibe lo mismo que uno sin cambios. */
export const listUpdates = (request: Request, path: DevicePath) => guarded(async () => {
  const d = deps();
  // Sin poder firmar no se anuncia nada: el aparato avanzaría su etiqueta sin poder descargar.
  if (!signing(d)) return reply(503);
  if (path.passTypeId !== d.config.passTypeId || !DEVICE.test(path.deviceId)) return reply(204);
  const device = deviceHash(path.deviceId);
  if (!perDevice(device)) return reply(429, { "Retry-After": "60" });
  const since = new URL(request.url).searchParams.get("passesUpdatedSince") ?? "";
  // Una etiqueta que no es nuestra vale como ninguna: se le ofrecen todos.
  const r = await d.db("wallet_apple_updates", { p_device: device, p_since: /^\d{1,18}$/.test(since) ? since : null, p_render: appleRenderKey(d.config) });
  const serials = r.serials as string[];
  return serials.length === 0 ? reply(204) : Response.json({ serialNumbers: serials, lastUpdated: String(r.last) }, { headers: { "Cache-Control": "no-store" } });
});

export const sendPass = (request: Request, path: PassPath) => guarded(async () => {
  const d = admit(request, path, true);
  if (d instanceof Response) return d;
  const row = await d.db("wallet_apple_pass", { p_serial: path.serial, p_render: appleRenderKey(d.config) });
  return row.ok ? passReply(await deliver(d, row)) : reply(401);
});

/** Mensajes de error del iPhone. Cualquiera puede llamar: se acotan y se les quita lo que parezca token, serie o correo. */
export function cleanLog(value: unknown): string[] {
  const logs = (value as { logs?: unknown } | null)?.logs;
  if (!Array.isArray(logs)) return [];
  return logs.filter((l): l is string => typeof l === "string").slice(0, 5)
    .map((l) => l.slice(0, 2_000).replace(/\S+@\S+/g, "…").replace(/[A-Za-z0-9+/_=-]{16,}/g, "…").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").slice(0, 300));
}
export const logMessages = (request: Request) => guarded(async () => {
  if (!appleWalletConfig()) return reply(503);
  if (perLog("log")) for (const line of cleanLog(await readJson(request))) console.warn("Apple Wallet, mensaje del aparato:", line);
  return reply(200);
});
