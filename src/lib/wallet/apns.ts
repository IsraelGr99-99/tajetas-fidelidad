import "server-only";
import { type ClientHttp2Session, connect } from "node:http2";
import type { AppleWalletConfig } from "@/domain/wallet/apple-config";

/**
 * Avisos de Apple (APNs) para pases, ADR-053. Según la guía: el mismo certificado y llave del pase, el token del aparato y un
 * JSON vacío. El aviso no lleva datos; el iPhone viene después por el pase.
 */
export type PushResult = { outcome: "sent" } | { outcome: "gone"; goneAt: string | null } | { outcome: "failed"; error: string; offline?: true };
const REQUEST_MS = 10_000;
const AT_ONCE = 20;
/** Tres fallos seguidos: APNs está caído o rechaza el certificado. Insistir solo gasta tiempo, y Apple castiga los errores. */
const GIVE_UP_AFTER = 3;
/** Apple guarda el aviso de un aparato apagado hasta 30 días. */
const KEEP_SECONDS = 30 * 86_400;
/** «No lo repitas»: el token no sirve para este pase. */
const DEAD_TOKEN = new Set(["BadDeviceToken", "DeviceTokenNotForTopic", "ExpiredToken", "Unregistered"]);

function push(session: ClientHttp2Session, config: AppleWalletConfig, token: string): Promise<PushResult> {
  return new Promise((resolve) => {
    const failed = (error: string) => resolve({ outcome: "failed", error });
    const offline = (error = "APNs: sin conexión") => resolve({ outcome: "failed", error, offline: true });
    if (session.closed || session.destroyed) return offline();
    // Sin `apns-push-type`: la guía de pases no indica ninguno y uno equivocado puede hacer que Apple lo descarte.
    const req = session.request({ ":method": "POST", ":path": `/3/device/${token}`, "apns-topic": config.passTypeId, "apns-expiration": String(Math.floor(Date.now() / 1000) + KEEP_SECONDS) });
    let status = 0;
    let body = "";
    req.setEncoding("utf8");
    req.setTimeout(REQUEST_MS, () => { offline("APNs: no respondió a tiempo"); req.close(); });
    req.on("response", (h) => { status = Number(h[":status"]); });
    req.on("data", (chunk: string) => { if (body.length < 1000) body += chunk; });
    req.on("error", () => offline());
    req.on("close", () => offline());
    req.on("end", () => {
      if (status === 200) return resolve({ outcome: "sent" });
      if (!status) return offline();
      let answer: { reason?: unknown; timestamp?: unknown } = {};
      try {
        answer = JSON.parse(body) ?? {};
      } catch {
        // Sin motivo: queda el número.
      }
      const reason = typeof answer.reason === "string" && /^[A-Za-z]{1,40}$/.test(answer.reason) ? answer.reason : "";
      if (status === 410 || (status === 400 && DEAD_TOKEN.has(reason)))
        return resolve({ outcome: "gone", goneAt: typeof answer.timestamp === "number" && answer.timestamp > 0 && answer.timestamp < 8.64e15 ? new Date(answer.timestamp).toISOString() : null });
      failed(`APNs ${status} ${reason}`.trim());
    });
    req.end("{}");
  });
}

/** Una conexión para todo el lote. Devuelve un resultado por token, o null si no se intentó. Nunca lanza. */
export async function sendPushes(config: AppleWalletConfig, tokens: string[], until: number): Promise<(PushResult | null)[]> {
  const results: (PushResult | null)[] = tokens.map(() => null);
  if (tokens.length === 0) return results;
  const session = connect(config.apnsUrl, {
    cert: config.certificate.toString(), key: config.privateKey.export({ type: "pkcs8", format: "pem" }), minVersion: "TLSv1.2",
    // El simulador usa un certificado de la autoridad falsa de la prueba; con Apple valen las autoridades del sistema.
    ...(config.simulated ? { ca: config.intermediate.toString() } : {}),
  });
  session.on("error", () => undefined);
  const attempt = (i: number) => push(session, config, tokens[i]).catch((): PushResult => ({ outcome: "failed", error: "APNs: sin conexión", offline: true }));
  let next = 1;
  let inARow = 0;
  const worker = async () => {
    while (next < tokens.length && inARow < GIVE_UP_AFTER && Date.now() < until) {
      const i = next++;
      const r = await attempt(i);
      results[i] = r;
      inARow = r.outcome === "failed" ? inARow + 1 : 0;
    }
  };
  // El primero va solo: sin conexión, los demás tampoco saldrían, y quedan sin intento ni espera.
  const first = await attempt(0);
  results[0] = first;
  if (first.outcome === "failed") inARow = 1;
  if (!(first.outcome === "failed" && first.offline)) await Promise.all(Array.from({ length: Math.min(AT_ONCE, tokens.length) }, worker));
  session.destroy();
  return results;
}
