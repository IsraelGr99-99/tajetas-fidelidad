import { randomUUID } from "node:crypto";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Resend SIMULADO, solo para pruebas (ADR-050): `POST /emails` con sus errores y su idempotencia de 24 horas, según la
 * documentación oficial. Nada de `src/` lo importa, y la app rechaza EMAIL_SIMULATOR_URL en producción.
 */
type Obj = Record<string, unknown>;
export type SimEmail = { id: string; key: string; from: string; to: string[]; subject: string; text: string; html: string; reply_to?: string };
type Fault = { times: number; to?: RegExp; status?: number; name?: string; message?: string; retryAfter?: number;
  /** `lost`: lo acepta pero corta la conexión. `slow`: tarda esos milisegundos en contestar, ya aceptado. */
  lost?: boolean; slow?: number };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FIELDS = new Set(["from", "to", "subject", "text", "html", "reply_to"]);

export class EmailSimulator {
  readonly apiKey = randomUUID();
  /** Correos que de verdad «salieron». */
  readonly inbox: SimEmail[] = [];
  /** Peticiones recibidas, salgan o no. */
  requests = 0;
  faults: Fault[] = [];
  private readonly keys = new Map<string, { body: string; id: string; at: number }>();
  private readonly busy = new Set<string>();
  private server: ReturnType<typeof createServer> | null = null;
  origin = "";

  async start(port = 0): Promise<this> {
    this.server = createServer((req, res) => void this.route(req, res));
    await new Promise<void>((resolve) => this.server!.listen(port, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  async stop() {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }
  /** Como si pasaran las horas: el proveedor olvida las llaves a las 24. */
  age(hours: number) {
    for (const k of this.keys.values()) k.at -= hours * 3_600_000;
  }

  private async route(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString();
    this.requests++;
    const reply = (status: number, body: Obj, headers: Record<string, string> = {}) => {
      if (res.destroyed) return;
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    const fail = (status: number, name: string, message = name, headers = {}) => reply(status, { statusCode: status, name, message }, headers);

    if (req.method !== "POST" || req.url !== "/emails") return fail(404, "not_found");
    if (!req.headers["user-agent"]) return fail(403, "validation_error", "error code: 1010");
    const given = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (!given) return fail(401, "missing_api_key");
    if (given !== this.apiKey) return fail(400, "validation_error", "API key is invalid");
    const key = String(req.headers["idempotency-key"] ?? "");
    if (key.length < 1 || key.length > 256) return fail(400, "invalid_idempotency_key");
    const body = JSON.parse(raw) as Obj & Omit<SimEmail, "id" | "key">;
    for (const k of Object.keys(body)) if (!FIELDS.has(k)) return fail(422, "validation_error", `Campo desconocido: ${k}`);
    for (const k of ["from", "subject", "text", "html"] as const) if (typeof body[k] !== "string" || !body[k]) return fail(422, "missing_required_field");
    if (!Array.isArray(body.to) || body.to.length !== 1 || !/^[^@\s]+@[^@\s]+$/.test(body.to[0])) return fail(422, "validation_error", "Invalid `to` field");

    const fault = this.faults.find((f) => f.times > 0 && (!f.to || f.to.test(body.to[0])));
    if (fault) fault.times--;
    if (fault?.status) return fail(fault.status, fault.name ?? "application_error", fault.message, fault.retryAfter ? { "retry-after": String(fault.retryAfter) } : {});

    if (this.busy.has(key)) return fail(409, "concurrent_idempotent_requests");
    const known = this.keys.get(key);
    if (known && Date.now() - known.at < 86_400_000) return known.body === raw ? reply(200, { id: known.id }) : fail(409, "invalid_idempotent_request");
    this.busy.add(key);
    const id = randomUUID();
    this.inbox.push({ ...body, id, key });
    this.keys.set(key, { body: raw, id, at: Date.now() });
    if (fault?.slow) await sleep(fault.slow);
    this.busy.delete(key);
    if (fault?.lost) return void req.socket.destroy();
    reply(200, { id });
  }
}

/** Variables para arrancar la app contra este simulador. */
export const emailSimulatorEnv = (sim: EmailSimulator): Record<string, string> => ({
  RESEND_API_KEY: sim.apiKey, EMAIL_FROM: "Loyalty <avisos@correo.test>", EMAIL_SIMULATOR_URL: sim.origin,
});
