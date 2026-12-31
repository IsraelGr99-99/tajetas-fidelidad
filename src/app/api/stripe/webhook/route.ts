import type Stripe from "stripe";
import { billingDeps } from "@/lib/billing/deps";
import { handleEvent } from "@/lib/billing/events";
import { logBilling } from "@/lib/billing/stripe";

/**
 * Avisos de Stripe (ADR-044). No usa sesión y queda fuera de `src/proxy.ts`: una redirección cuenta como error para
 * Stripe. Lee el cuerpo crudo, con límite, y no hace nada hasta comprobar la firma.
 */
const MAX_BYTES = 256 * 1024;
/** Diferencia máxima entre la hora firmada y la nuestra: detiene repeticiones viejas. */
const TOLERANCE_SECONDS = 300;

const reply = (status: number, code: string) => Response.json({ received: status === 200, code }, { status, headers: { "Cache-Control": "no-store" } });

async function readLimited(request: Request): Promise<Buffer | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Se cuenta al leer: la cabecera puede faltar o mentir.
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function POST(request: Request) {
  const deps = billingDeps();
  if (!deps) return reply(503, "not_configured");
  const signature = request.headers.get("stripe-signature");
  if (!signature) return reply(400, "bad_signature");
  const body = await readLimited(request);
  if (!body) return reply(413, "too_large");

  let event: Stripe.Event;
  try {
    event = deps.stripe.webhooks.constructEvent(body, signature, deps.config.webhookSecret, TOLERANCE_SECONDS);
  } catch {
    return reply(400, "bad_signature");
  }
  if (event.object !== "event" || typeof event.id !== "string" || typeof event.type !== "string" || !event.data?.object) return reply(400, "bad_payload");

  const outcome = await handleEvent(deps, event);
  if (outcome.status !== 200) logBilling("webhook", { code: outcome.code, event: event.id, type: event.type });
  return reply(outcome.status, outcome.code);
}
