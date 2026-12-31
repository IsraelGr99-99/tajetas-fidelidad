import { createVerify, generateKeyPairSync, randomBytes } from "node:crypto";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Google Wallet SIMULADO, solo para pruebas (ADR-048): OAuth de cuentas de servicio, Wallet Objects y la página de guardado.
 * Imita lo que dice la documentación oficial y es más estricto donde Google solo recomienda (largos y proporciones).
 * Nada de `src/` lo importa, y la app rechaza GOOGLE_WALLET_SIMULATOR_URL en producción (src/domain/wallet/config.ts).
 * La llave se genera al vuelo: ninguna queda escrita en el repositorio.
 */
type Obj = Record<string, unknown>;
type Kind = "loyaltyClass" | "loyaltyObject";
export type SimRequest = { method: string; path: string; status: number; body: Obj };
type Fault = { match: RegExp; times: number; status: number; retryAfter?: number };

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const bad = (message: string) => new ApiError(400, message);
const seconds = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const CLASS_FIELDS = new Set(["id", "issuerName", "programName", "localizedIssuerName", "localizedProgramName", "programLogo", "wideProgramLogo", "heroImage",
  "hexBackgroundColor", "reviewStatus", "countryCode", "textModulesData", "linksModuleData"]);
const OBJECT_FIELDS = new Set(["id", "classId", "state", "accountId", "accountName", "loyaltyPoints", "secondaryLoyaltyPoints", "textModulesData", "linksModuleData"]);
/** Medidas de los lineamientos de marca de Google para tarjetas de lealtad: proporción y alto mínimo. */
const IMAGES: Record<string, { ratio: number; minHeight: number }> = {
  programLogo: { ratio: 1, minHeight: 660 }, wideProgramLogo: { ratio: 16 / 5, minHeight: 400 }, heroImage: { ratio: 1032 / 812, minHeight: 0 },
};

export class WalletSimulator {
  readonly issuerId = `33880000${Math.floor(1e10 + Math.random() * 8e10)}`;
  readonly clientEmail = "wallet@simulado.test";
  private readonly keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  readonly classes = new Map<string, Obj>();
  readonly objects = new Map<string, Obj>();
  /** Objetos que alguien guardó en la página de Google simulada. */
  readonly saved = new Set<string>();
  readonly log: SimRequest[] = [];
  faults: Fault[] = [];
  /** Espera ANTES de aplicar el cambio: así una escritura vieja puede caer después de una nueva. */
  slow: { match: RegExp; ms: number; times: number } | null = null;
  tokenSeconds = 3600;
  tokensIssued = 0;
  private readonly tokens = new Map<string, number>();
  /** Google solo acepta HTTPS. La demostración local permite el Storage de este equipo, y entonces sí descarga y mide. */
  allowLoopbackImages = false;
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
  revokeTokens() {
    this.tokens.clear();
  }
  privateKeyPem() {
    return this.keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  }
  /** Peticiones de escritura, para contar. */
  writes(match: RegExp) {
    return this.log.filter((r) => match.test(`${r.method} ${r.path}`));
  }

  // ---- HTTP ----
  private async route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString();
    const method = req.method ?? "GET";
    if (url.pathname.startsWith("/gp/v/save/")) return this.savePage(method, url, res);
    const line = `${method} ${url.pathname}`;
    let status = 200;
    let body: Obj;
    let parsed: Obj = {};
    const headers: Record<string, string> = { "content-type": "application/json" };
    try {
      if (url.pathname !== "/token" && raw) parsed = JSON.parse(raw) as Obj;
      if (this.slow && this.slow.times > 0 && this.slow.match.test(line)) {
        this.slow.times--;
        await sleep(this.slow.ms);
      }
      const fault = this.faults.find((f) => f.times > 0 && f.match.test(line));
      if (fault) {
        fault.times--;
        if (fault.retryAfter) headers["retry-after"] = String(fault.retryAfter);
        throw new ApiError(fault.status, "Falla simulada");
      }
      body = url.pathname === "/token" ? this.issueToken(method, raw) : await this.resource(method, url, parsed, req.headers.authorization);
    } catch (e) {
      status = e instanceof ApiError ? e.status : 500;
      body = { error: { code: status, message: e instanceof Error ? e.message : "error" } };
    }
    this.log.push({ method, path: decodeURIComponent(url.pathname), status, body: parsed });
    if (res.destroyed) return;
    res.writeHead(status, headers);
    res.end(JSON.stringify(body));
  }

  private verify(jwt: string): Obj {
    const [h, p, s, extra] = jwt.split(".");
    if (!h || !p || !s || extra !== undefined) throw bad("invalid_grant: JWT mal formado");
    const header = JSON.parse(Buffer.from(h, "base64url").toString()) as Obj;
    if (header.alg !== "RS256" || header.typ !== "JWT") throw bad("invalid_grant: encabezado");
    if (!createVerify("RSA-SHA256").update(`${h}.${p}`).verify(this.keys.publicKey, Buffer.from(s, "base64url"))) throw bad("invalid_grant: firma inválida");
    const payload = JSON.parse(Buffer.from(p, "base64url").toString()) as Obj;
    if (payload.iss !== this.clientEmail) throw bad("invalid_grant: iss");
    const iat = payload.iat;
    if (typeof iat !== "number" || !Number.isInteger(iat) || Math.abs(iat - seconds()) > 300) throw bad("invalid_grant: iat");
    return payload;
  }

  private issueToken(method: string, raw: string): Obj {
    const form = new URLSearchParams(raw);
    if (method !== "POST" || form.get("grant_type") !== "urn:ietf:params:oauth:grant-type:jwt-bearer") throw bad("unsupported_grant_type");
    const claims = this.verify(form.get("assertion") ?? "");
    if (claims.aud !== `${this.origin}/token`) throw bad("invalid_grant: aud");
    if (claims.scope !== "https://www.googleapis.com/auth/wallet_object.issuer") throw bad("invalid_scope");
    if (typeof claims.exp !== "number" || claims.exp <= seconds() || claims.exp - Number(claims.iat) > 3600) throw bad("invalid_grant: exp");
    const value = randomBytes(24).toString("hex");
    this.tokens.set(value, Date.now() + this.tokenSeconds * 1000);
    this.tokensIssued++;
    return { access_token: value, expires_in: this.tokenSeconds, token_type: "Bearer" };
  }

  private async resource(method: string, url: URL, body: Obj, authorization: string | undefined): Promise<Obj> {
    const bearer = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1] ?? "";
    if ((this.tokens.get(bearer) ?? 0) <= Date.now()) throw new ApiError(401, "Request had invalid authentication credentials.");
    const match = /^\/walletobjects\/v1\/(loyaltyClass|loyaltyObject)(?:\/([^/]+))?$/.exec(url.pathname);
    if (!match) throw new ApiError(404, "Not found");
    const kind = match[1] as Kind;
    const store = kind === "loyaltyClass" ? this.classes : this.objects;
    if (method === "POST" && !match[2]) {
      const id = String(body.id ?? "");
      if (Object.values(body).includes(null)) throw bad("null no se acepta al crear");
      await this.validate(kind, body);
      if (store.has(id)) throw new ApiError(409, `Resource with id '${id}' already exists.`);
      store.set(id, kind === "loyaltyClass" ? { ...body, reviewStatus: "APPROVED" } : body);
      return store.get(id)!;
    }
    const id = decodeURIComponent(match[2] ?? "");
    if (!id) throw new ApiError(405, "Method not allowed");
    const current = store.get(id);
    if (!current) throw new ApiError(404, `${kind === "loyaltyClass" ? "classNotFound" : "resourceNotFound"}: ${id}`);
    if (method === "GET") return current;
    if (method !== "PATCH") throw new ApiError(405, "Method not allowed");
    if (body.id !== undefined && body.id !== id) throw bad("id no coincide");
    if (kind === "loyaltyObject" && body.classId !== undefined && body.classId !== current.classId) throw bad("classId no puede cambiar");
    // Una clase ya aprobada solo se modifica reenviando UNDER_REVIEW.
    if (kind === "loyaltyClass" && !["UNDER_REVIEW", "DRAFT"].includes(String(body.reviewStatus))) throw bad("Invalid review status Optional[APPROVED]");
    const next = Object.fromEntries(Object.entries({ ...current, ...body }).filter(([, v]) => v !== null));
    await this.validate(kind, next);
    store.set(id, kind === "loyaltyClass" ? { ...next, reviewStatus: "APPROVED" } : next);
    return store.get(id)!;
  }

  // ---- Reglas ----
  private async validate(kind: Kind, body: Obj) {
    const allowed = kind === "loyaltyClass" ? CLASS_FIELDS : OBJECT_FIELDS;
    for (const key of Object.keys(body)) if (!allowed.has(key)) throw bad(`Unknown name "${key}"`);
    const id = String(body.id ?? "");
    if (!id.startsWith(`${this.issuerId}.`) || !/^[A-Za-z0-9._-]+$/.test(id)) throw bad("Invalid resource ID");
    const need = (key: string, max: number) => {
      const v = body[key];
      if (typeof v !== "string" || !v.trim()) throw bad(`Falta ${key}`);
      if ([...v].length > max) throw bad(`${key} pasa de ${max} caracteres`);
    };
    const modules = body.textModulesData;
    if (modules !== undefined && (!Array.isArray(modules) || modules.length > 10 || modules.some((m: Obj) => typeof m.header !== "string" || typeof m.body !== "string" || !m.body)))
      throw bad("textModulesData inválido");
    if (body.linksModuleData !== undefined) {
      const uris = isObj(body.linksModuleData) ? body.linksModuleData.uris : null;
      if (!Array.isArray(uris) || uris.some((u: Obj) => !URL.canParse(String(u.uri)))) throw bad("linksModuleData inválido");
    }
    if (kind === "loyaltyClass") {
      need("issuerName", 20);
      need("programName", 20);
      if (!["UNDER_REVIEW", "DRAFT", "APPROVED"].includes(String(body.reviewStatus))) throw bad("Falta reviewStatus");
      if (body.hexBackgroundColor !== undefined && !/^#[0-9a-f]{6}$/i.test(String(body.hexBackgroundColor))) throw bad("hexBackgroundColor inválido");
      if (!body.programLogo) throw bad("Falta programLogo");
      for (const [key, rule] of Object.entries(IMAGES)) if (body[key] !== undefined) await this.checkImage(key, body[key], rule);
      return;
    }
    need("classId", 200);
    need("accountId", 20);
    need("accountName", 20);
    if (!["ACTIVE", "INACTIVE", "COMPLETED", "EXPIRED"].includes(String(body.state))) throw bad("state inválido");
    if (!this.classes.has(String(body.classId))) throw new ApiError(404, `classNotFound: ${String(body.classId)}`);
    for (const key of ["loyaltyPoints", "secondaryLoyaltyPoints"]) {
      const points = body[key];
      if (!isObj(points) || typeof points.label !== "string" || !isObj(points.balance)) throw bad(`${key} inválido`);
      if (points.label.length > 9) throw bad(`${key}.label pasa de 9 caracteres`);
      const values = Object.values(points.balance);
      if (values.length !== 1 || String(values[0]).length > 7) throw bad(`${key}.balance inválido`);
    }
  }

  private async checkImage(key: string, value: unknown, rule: { ratio: number; minHeight: number }) {
    const uri = isObj(value) && isObj(value.sourceUri) ? String(value.sourceUri.uri) : "";
    if (!URL.canParse(uri)) throw bad(`${key}: imagen sin dirección`);
    const url = new URL(uri);
    if (url.protocol === "https:") return; // Las pruebas no salen a internet: solo se comprueba la dirección.
    if (!this.allowLoopbackImages || url.hostname !== "127.0.0.1") throw bad(`${key}: la imagen debe usar HTTPS`);
    const res = await fetch(url, { redirect: "error" }).catch(() => null);
    if (!res?.ok) throw bad(`${key}: Image cannot be loaded`);
    const png = Buffer.from(await res.arrayBuffer());
    if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) throw bad(`${key}: no es PNG`);
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    if (Math.abs(width / height / rule.ratio - 1) > 0.02 || height < rule.minHeight) throw bad(`${key}: medida ${width}×${height} fuera de los lineamientos`);
  }

  // ---- Página de guardado ----
  /** Lo que haría Google al abrir el enlace: verifica la firma y devuelve el pase. */
  openSaveLink(link: string): Obj {
    const jwt = new URL(link).pathname.replace("/gp/v/save/", "");
    if (jwt.length > 1800) throw bad("El JWT pasa de 1800 caracteres");
    const claims = this.verify(jwt);
    if (claims.aud !== "google" || claims.typ !== "savetowallet") throw bad("aud o typ inválido");
    if (!Array.isArray(claims.origins) || claims.origins.length === 0 || claims.origins.some((o) => /\//.test(String(o)))) throw bad("origins inválido");
    const listed = isObj(claims.payload) ? claims.payload.loyaltyObjects : null;
    const object = Array.isArray(listed) && listed.length === 1 ? this.objects.get(String((listed[0] as Obj).id)) : undefined;
    if (!object) throw new ApiError(404, "El objeto no existe");
    if (object.state !== "ACTIVE") throw bad("El pase no está activo");
    return object;
  }

  private savePage(method: string, url: URL, res: ServerResponse) {
    const esc = (v: unknown) => String(v).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    const page = (status: number, body: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="es"><meta name="viewport" content="width=device-width"><title>Google Wallet simulado</title><body style="font:16px system-ui;max-width:26rem;margin:1.5rem auto;padding:0 1rem"><h1 style="font-size:1.3rem">Google Wallet simulado</h1>${body}</body></html>`);
    };
    try {
      const o = this.openSaveLink(url.href);
      if (method === "POST") this.saved.add(String(o.id));
      const k = this.classes.get(String(o.classId))!;
      const src = (v: unknown) => (isObj(v) && isObj(v.sourceUri) ? esc(v.sourceUri.uri) : "");
      const text = (v: unknown) => (Array.isArray(v) ? v.map((m: Obj) => `<p><b>${esc(m.header)}</b><br>${esc(m.body).replaceAll("\n", "<br>")}</p>`).join("") : "");
      const points = (v: unknown) => (isObj(v) && isObj(v.balance) ? `<span><small>${esc(v.label)}</small><br><b>${esc(Object.values(v.balance)[0])}</b></span>` : "");
      const bg = String(k.hexBackgroundColor);
      const dark = [1, 3, 5].reduce((sum, i) => sum + parseInt(bg.slice(i, i + 2), 16), 0) < 382;
      page(200, `<article style="border-radius:20px;overflow:hidden;background:${esc(bg)};color:${dark ? "#fff" : "#111"};padding:1rem">
        ${k.wideProgramLogo ? `<img src="${src(k.wideProgramLogo)}" alt="" style="height:40px">` : `<img src="${src(k.programLogo)}" alt="" style="height:48px;border-radius:50%"> ${esc(k.issuerName)}`}
        <h2 style="font-size:1.2rem">${esc(k.programName)}</h2><p style="display:flex;gap:2rem">${points(o.loyaltyPoints)}${points(o.secondaryLoyaltyPoints)}</p><p>${esc(o.accountName)} · ${esc(o.accountId)}</p>
        ${k.heroImage ? `<img src="${src(k.heroImage)}" alt="" style="width:100%">` : ""}</article>${text(o.textModulesData)}${text(k.textModulesData)}
        ${method === "POST" ? "<p role=\"status\"><b>Guardada en Google Wallet.</b></p>" : `<form method="post"><button style="min-height:48px">Agregar</button></form>`}`);
    } catch (e) {
      page(e instanceof ApiError ? e.status : 500, `<p>Algo salió mal: ${esc(e instanceof Error ? e.message : e)}</p>`);
    }
  }
}

/** Variables para arrancar la app contra este simulador. */
export function walletSimulatorEnv(sim: WalletSimulator): Record<string, string> {
  const account = { type: "service_account", client_email: sim.clientEmail, private_key: sim.privateKeyPem() };
  return {
    GOOGLE_WALLET_ISSUER_ID: sim.issuerId, GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64: Buffer.from(JSON.stringify(account)).toString("base64"),
    GOOGLE_WALLET_MODE: "demo", GOOGLE_WALLET_SIMULATOR_URL: sim.origin,
  };
}
