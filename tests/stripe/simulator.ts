import { createHash, createHmac, randomBytes } from "node:crypto";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Stripe SIMULADO, solo para pruebas (ADR-044). Imita lo que la documentación oficial dice de los puntos que usa la
 * app: llaves de idempotencia, reglas de Checkout, estados de suscripción, firma y reentrega de avisos.
 * Nada de `src/` lo importa, y la app rechaza STRIPE_SIMULATOR_URL en producción (src/domain/billing/config.ts).
 * Las llaves se generan al vuelo: ninguna queda escrita en el repositorio.
 */
const API_VERSION = "2026-12-16.endive";
const DAY = 86_400;
type Obj = Record<string, unknown>;
export type SimSubscription = Obj & {
  id: string; status: string; customer: string; created: number; metadata: Record<string, string>; livemode: boolean;
  items: { object: "list"; data: { id: string; price: { id: string }; current_period_start: number; current_period_end: number }[]; has_more: false };
  cancel_at: number | null; cancel_at_period_end: boolean; ended_at: number | null; trial_end: number | null; latest_invoice: string; pause_collection: { behavior: string } | null;
};
type Session = Obj & { id: string; status: string; url: string | null; customer: string; metadata: Record<string, string>; expires_at: number; created: number; subscription: string | null };
export type SimEvent = Obj & { id: string; type: string; livemode: boolean; created: number; data: { object: Obj } };
type Fault = { match: RegExp; kind: "timeout" | "drop" | "drop_after" | "status"; status?: number; times: number };

class ApiError extends Error {
  status: number;
  type: string;
  constructor(status: number, type: string, message: string) {
    super(message);
    this.status = status;
    this.type = type;
  }
}
const invalid = (message: string) => new ApiError(400, "invalid_request_error", message);
const seconds = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${randomBytes(12).toString("hex")}`;
const random = (prefix: string) => [prefix, randomBytes(24).toString("hex")].join("_");

/** `a[b][0]=c` → { a: { b: { 0: "c" } } } */
function parseForm(body: string): Obj {
  const out: Obj = {};
  for (const [key, value] of new URLSearchParams(body)) {
    const path = key.replaceAll("]", "").split("[");
    let at = out;
    for (const part of path.slice(0, -1)) at = (at[part] ??= {}) as Obj;
    at[path.at(-1)!] = value;
  }
  return out;
}
const CHECKOUT_PARAMS = new Set(["mode", "customer", "client_reference_id", "line_items", "allowed_payment_method_types", "adaptive_pricing", "payment_method_collection",
  "locale", "success_url", "cancel_url", "expires_at", "metadata", "subscription_data"]);

export class StripeSimulator {
  readonly secretKey = random("sk_" + "test");
  readonly webhookSecret = random("wh" + "sec");
  readonly priceId = id("price");
  price: Obj = { id: this.priceId, object: "price", active: true, livemode: false, type: "recurring", currency: "mxn", unit_amount: 12_345, tax_behavior: "unspecified", billing_scheme: "per_unit", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } };
  readonly customers = new Map<string, Obj>();
  readonly sessions = new Map<string, Session>();
  readonly subscriptions = new Map<string, SimSubscription>();
  readonly invoices = new Map<string, Obj>();
  readonly charges = new Map<string, Obj>();
  readonly events: SimEvent[] = [];
  /** Peticiones recibidas: «POST /v1/customers». */
  readonly log: string[] = [];
  faults: Fault[] = [];
  /** Con dirección, cada aviso se entrega solo al ocurrir (como `stripe listen`). */
  webhookUrl: string | null = null;
  /** Espera antes de contestar una lectura, después de tomar los datos: simula una respuesta que llega tarde. */
  slowReads: { match: RegExp; ms: number; times: number } | null = null;
  private readonly idempotency = new Map<string, { hash: string; response?: { status: number; body: Obj } }>();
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

  // ---- HTTP ----
  private async route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString();
    if (!url.pathname.startsWith("/v1/")) return this.page(req, res, url, raw);

    const line = `${req.method} ${url.pathname}`;
    this.log.push(line);
    const send = (status: number, body: Obj) => {
      res.writeHead(status, { "Content-Type": "application/json", "Request-Id": id("req") });
      res.end(JSON.stringify(body));
    };
    const fault = this.faults.find((f) => f.times > 0 && f.match.test(line));
    if (fault) {
      fault.times -= 1;
      if (fault.kind === "timeout") return; // nunca contesta
      if (fault.kind === "drop") return req.socket.destroy();
      if (fault.kind === "status") return send(fault.status!, { error: { type: "api_error", message: "Fallo simulado" } });
    }
    if (req.headers.authorization !== `Bearer ${this.secretKey}`) return send(401, { error: { type: "invalid_request_error", message: "Invalid API Key provided" } });
    if (req.headers["stripe-version"] !== API_VERSION) return send(400, { error: { type: "invalid_request_error", message: "Versión de API inesperada" } });

    const key = req.method === "POST" ? req.headers["idempotency-key"] as string | undefined : undefined;
    const hash = createHash("sha256").update(url.pathname + raw).digest("hex");
    if (key) {
      const seen = this.idempotency.get(key);
      if (seen && seen.hash !== hash) return send(400, { error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters they were first used with." } });
      if (seen && !seen.response) return send(409, { error: { type: "idempotency_error", code: "idempotency_key_in_use", message: "There is currently another in-progress request using this Idempotent Key." } });
      if (seen?.response) return send(seen.response.status, seen.response.body);
      this.idempotency.set(key, { hash });
    }
    let status = 200;
    let body: Obj;
    try {
      body = structuredClone(this.api(req.method!, url.pathname.slice(4), req.method === "GET" ? parseForm(url.search.slice(1)) : parseForm(raw)));
      await new Promise((resolve) => setTimeout(resolve, 5));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      status = error.status;
      body = { error: { type: error.type, message: error.message } };
    }
    // «No se guarda si falla la validación».
    if (key) {
      if (status === 400) this.idempotency.delete(key);
      else this.idempotency.set(key, { hash, response: { status, body } });
    }
    if (fault?.kind === "drop_after") return req.socket.destroy();
    if (this.slowReads && this.slowReads.times > 0 && this.slowReads.match.test(line)) {
      this.slowReads.times -= 1;
      await new Promise((resolve) => setTimeout(resolve, this.slowReads!.ms));
    }
    send(status, body);
  }

  private api(method: string, path: string, p: Obj): Obj {
    const at = path.split("/");
    const need = <T>(map: Map<string, T>, key: string): T => {
      const found = map.get(key);
      if (!found) throw new ApiError(404, "invalid_request_error", `No such object: '${key}'`);
      return found;
    };
    const listOf = (rows: Obj[], limit: number) => ({ object: "list", data: rows.slice(0, limit), has_more: rows.length > limit });

    if (method === "GET" && at[0] === "prices") {
      if (at[1] !== this.price.id) throw new ApiError(404, "invalid_request_error", "No such price");
      return this.price;
    }
    if (at[0] === "customers" && method === "POST" && !at[1]) {
      const customer = { id: id("cus"), object: "customer", livemode: false, created: seconds(), ...p };
      this.customers.set(customer.id, customer);
      return customer;
    }
    if (method === "GET" && at[0] === "charges") return need(this.charges, at[1]);
    if (path === "billing_portal/sessions" && method === "POST") {
      need(this.customers, String(p.customer));
      return { id: id("bps"), object: "billing_portal.session", url: `${this.origin}/portal?${new URLSearchParams({ cliente: String(p.customer), regreso: String(p.return_url) })}` };
    }
    if (at[0] === "checkout") {
      for (const s of this.sessions.values()) if (s.status === "open" && s.expires_at <= seconds()) this.close(s, "expired");
      if (method === "POST" && !at[2]) return this.createSession(p);
      if (method === "POST" && at[3] === "expire") {
        const session = need(this.sessions, at[2]);
        if (session.status !== "open") throw invalid(`Only Checkout Sessions with a status in ["open"] can be expired. This Checkout Session has a status of ${session.status}.`);
        return this.close(session, "expired");
      }
      if (method === "GET" && at[2]) return need(this.sessions, at[2]);
      return listOf([...this.sessions.values()].filter((s) => s.customer === p.customer && (!p.status || s.status === p.status)).reverse(), Number(p.limit ?? 10));
    }
    if (at[0] === "subscriptions") {
      const expand = Object.values((p.expand ?? {}) as Obj).some((v) => String(v).endsWith("latest_invoice"));
      const view = (s: SimSubscription) => (expand ? { ...s, latest_invoice: this.invoices.get(s.latest_invoice) } : s);
      if (method === "POST" && at[1]) {
        const sub = need(this.subscriptions, at[1]);
        if (sub.status === "canceled") throw invalid("A canceled subscription can only update its cancellation_details and metadata.");
        if ("pause_collection" in p) sub.pause_collection = p.pause_collection ? p.pause_collection as { behavior: string } : null;
        for (const [k, v] of Object.entries((p.metadata ?? {}) as Record<string, string>)) {
          if (v) sub.metadata[k] = v;
          else delete sub.metadata[k];
        }
        void this.emit("customer.subscription.updated", sub);
        return view(sub);
      }
      let rows = [...this.subscriptions.values()].reverse().filter((s) => (!p.customer || s.customer === p.customer) && (p.status === "all" || s.status !== "canceled"));
      if (p.starting_after) {
        const from = rows.findIndex((s) => s.id === p.starting_after);
        if (from < 0) throw invalid("No such subscription");
        rows = rows.slice(from + 1);
      }
      return listOf(rows.map(view), Number(p.limit ?? 10));
    }
    throw new ApiError(404, "invalid_request_error", `Unrecognized request URL (${method}: /v1/${path}).`);
  }

  private createSession(p: Obj): Session {
    // `payment_method_types` ya no existe en 2026-09-30.endive.
    for (const name of Object.keys(p)) if (!CHECKOUT_PARAMS.has(name)) throw invalid(`Received unknown parameter: ${name}`);
    if (p.mode !== "subscription" || !this.customers.has(String(p.customer))) throw invalid("Cliente o modo inválido");
    if ((p.line_items as { 0: Obj })[0].price !== this.price.id) throw invalid("No such price");
    const now = seconds();
    const expires = Number(p.expires_at ?? now + DAY);
    if (expires < now + 1800 || expires > now + DAY) throw invalid("The `expires_at` timestamp must be between 30 minutes and 24 hours from Checkout Session creation.");
    const data = (p.subscription_data ?? {}) as { trial_end?: string; metadata?: Record<string, string> };
    if (data.trial_end && Number(data.trial_end) < now + 2 * DAY) throw invalid("The `trial_end` date has to be at least 2 days in the future.");
    const session: Session = {
      id: id("cs_test"), object: "checkout.session", livemode: false, created: now, status: "open", payment_status: "unpaid", subscription: null, customer: String(p.customer),
      client_reference_id: p.client_reference_id, metadata: (p.metadata ?? {}) as Record<string, string>, expires_at: expires, success_url: p.success_url, cancel_url: p.cancel_url,
      url: null, _data: data, _params: p,
    };
    session.url = `${this.origin}/pagar/${session.id}`;
    this.sessions.set(session.id, session);
    return session;
  }
  private close(session: Session, status: string): Session {
    session.status = status;
    session.url = null;
    return session;
  }

  // ---- Lo que pasa en Stripe ----
  /** El cliente termina la página de pago. */
  pay(sessionId: string): SimSubscription {
    const session = this.sessions.get(sessionId)!;
    if (session.status !== "open" || session.expires_at <= seconds()) throw new Error("La página ya no está abierta");
    const data = session._data as { trial_end?: string; metadata?: Record<string, string> };
    const sub = this.addSubscription(session.customer, { metadata: { ...data.metadata }, trialEnd: data.trial_end ? Number(data.trial_end) : null });
    this.close(session, "complete");
    session.subscription = sub.id;
    session.payment_status = data.trial_end ? "no_payment_required" : "paid";
    void this.emit("checkout.session.completed", session);
    void this.emit("customer.subscription.created", sub);
    void this.emit("invoice.paid", this.invoices.get(sub.latest_invoice)!);
    return sub;
  }
  addSubscription(customer: string, o: { metadata?: Record<string, string>; trialEnd?: number | null; status?: string; price?: string } = {}): SimSubscription {
    const now = seconds();
    const end = o.trialEnd ?? now + 30 * DAY;
    const sub: SimSubscription = {
      id: id("sub"), object: "subscription", livemode: false, customer, created: now, status: o.status ?? (o.trialEnd ? "trialing" : "active"), metadata: o.metadata ?? {},
      items: { object: "list", has_more: false, data: [{ id: id("si"), price: { id: o.price ?? String(this.price.id) }, current_period_start: now, current_period_end: end }] },
      cancel_at: null, cancel_at_period_end: false, canceled_at: null, ended_at: null, trial_end: o.trialEnd ?? null, latest_invoice: "", pause_collection: null,
    };
    this.subscriptions.set(sub.id, sub);
    this.invoice(sub, "paid", now);
    return sub;
  }
  private invoice(sub: SimSubscription, status: string, created: number) {
    const charge = { id: id("ch"), object: "charge", customer: sub.customer, livemode: sub.livemode, amount: this.price.unit_amount, amount_refunded: 0 };
    this.charges.set(charge.id, charge);
    const invoice = { id: id("in"), object: "invoice", status, created, customer: sub.customer, livemode: sub.livemode, charge: charge.id, parent: { type: "subscription_details", subscription_details: { subscription: sub.id } } };
    this.invoices.set(invoice.id, invoice);
    sub.latest_invoice = invoice.id;
    return invoice;
  }
  /** Renovación: empieza otro periodo y el cobro sale bien o falla. `at` fecha la factura. */
  renew(sub: SimSubscription, ok: boolean, at = seconds()) {
    const item = sub.items.data[0];
    item.current_period_start = at;
    item.current_period_end = at + 30 * DAY;
    if (sub.pause_collection) { // `void`: la factura se anula y el estado no cambia
      this.invoice(sub, "void", at);
      return void this.emit("customer.subscription.updated", sub);
    }
    const invoice = this.invoice(sub, ok ? "paid" : "open", at);
    sub.status = ok ? "active" : "past_due";
    void this.emit(ok ? "invoice.paid" : "invoice.payment_failed", invoice);
    void this.emit("customer.subscription.updated", sub);
  }
  payOpenInvoice(sub: SimSubscription) {
    const invoice = this.invoices.get(sub.latest_invoice)!;
    invoice.status = "paid";
    sub.status = "active";
    void this.emit("invoice.paid", invoice);
    void this.emit("customer.subscription.updated", sub);
  }
  /** Portal con facturación flexible: la cancelación queda en `cancel_at`. */
  cancelAtPeriodEnd(sub: SimSubscription) {
    sub.cancel_at = sub.items.data[0].current_period_end;
    void this.emit("customer.subscription.updated", sub);
  }
  end(sub: SimSubscription, at = seconds()) {
    sub.status = "canceled";
    sub.ended_at = at;
    void this.emit("customer.subscription.deleted", sub);
  }
  set(sub: SimSubscription, change: Partial<SimSubscription>, type = "customer.subscription.updated") {
    Object.assign(sub, change);
    return this.emit(type, sub);
  }

  // ---- Avisos ----
  emit(type: string, object: Obj): Promise<SimEvent> {
    const event: SimEvent = { id: id("evt"), object: "event", api_version: API_VERSION, created: seconds(), livemode: false, pending_webhooks: 1, type, data: { object: structuredClone(object) } };
    this.events.push(event);
    return (this.webhookUrl ? this.deliver(event).catch(() => 0) : Promise.resolve(0)).then(() => event);
  }
  sign(body: string, options: { at?: number; secret?: string } = {}): string {
    const t = options.at ?? seconds();
    const v1 = createHmac("sha256", options.secret ?? this.webhookSecret).update(`${t}.${body}`).digest("hex");
    return `t=${t},v1=${v1},v0=${"0".repeat(64)}`;
  }
  /** Una entrega. Cada reintento lleva firma y hora nuevas, como en Stripe. */
  async deliver(event: SimEvent): Promise<number> {
    const body = JSON.stringify(event);
    const response = await fetch(this.webhookUrl!, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/json; charset=utf-8", "Stripe-Signature": this.sign(body) }, body });
    return response.status;
  }

  // ---- Páginas alojadas (para el recorrido en navegador) y control ----
  private page(req: IncomingMessage, res: ServerResponse, url: URL, raw: string) {
    const html = (body: string) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="es"><meta name="viewport" content="width=device-width"><title>Stripe simulado</title><body><h1>Stripe simulado</h1>${body}</body></html>`);
    };
    const go = (to: string) => {
      res.writeHead(303, { Location: to });
      res.end();
    };
    const form = (action: string, label: string) => `<form method="post" action="${action}"><button>${label}</button></form>`;
    if (url.pathname === "/_control" && req.method === "POST") {
      const { action, args } = JSON.parse(raw) as { action: string; args: unknown[] };
      const real = args.map((arg) => (typeof arg === "string" && this.subscriptions.get(arg)) || arg);
      const result = action === "state" ? { subscriptions: [...this.subscriptions.values()], sessions: [...this.sessions.values()], events: this.events }
        : (this[action as "renew"] as (...a: unknown[]) => unknown)(...real);
      return void Promise.resolve(result).then((r) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(r ?? null));
      });
    }
    const pay = /^\/pagar\/(\w+)(?:\/(si))?$/.exec(url.pathname);
    if (pay) {
      const session = this.sessions.get(pay[1]);
      if (!session || session.status !== "open") return html("<p>Esta página de pago ya no está disponible.</p>");
      if (!pay[2]) return html(`${form(`/pagar/${session.id}/si`, "Pagar")}<a href="${String(session.cancel_url)}">Volver sin pagar</a>`);
      this.pay(session.id);
      return go(String(session.success_url));
    }
    if (url.pathname === "/portal") {
      const customer = url.searchParams.get("cliente")!;
      const back = url.searchParams.get("regreso")!;
      const sub = [...this.subscriptions.values()].find((s) => s.customer === customer && s.status !== "canceled");
      if (req.method === "POST" && sub) {
        if (url.searchParams.get("hacer") === "cancelar") this.cancelAtPeriodEnd(sub);
        else this.payOpenInvoice(sub);
        return go(back);
      }
      const link = (what: string) => `/portal?${new URLSearchParams({ cliente: customer, regreso: back, hacer: what })}`;
      return html(`${sub?.status === "past_due" ? form(link("pagar"), "Pagar factura con otra tarjeta") : ""}${sub ? form(link("cancelar"), "Cancelar suscripción") : ""}<a href="${back}">Volver</a>`);
    }
    res.writeHead(404);
    res.end();
  }
}

/** Variables para arrancar la app contra este simulador. */
export function simulatorEnv(sim: StripeSimulator): Record<string, string> {
  return { STRIPE_MODE: "test", STRIPE_SECRET_KEY: sim.secretKey, STRIPE_WEBHOOK_SECRET: sim.webhookSecret, STRIPE_PRICE_ID: sim.priceId, STRIPE_SIMULATOR_URL: sim.origin };
}
