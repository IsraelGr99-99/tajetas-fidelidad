import { X509Certificate, createHash, createPrivateKey, generateKeyPairSync, randomBytes, webcrypto } from "node:crypto";
import { type Http2SecureServer, type IncomingHttpHeaders, type ServerHttp2Session, createSecureServer } from "node:http2";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";
import { BitString, Integer, ObjectIdentifier, OctetString, Sequence, Set as AsnSet, Utf8String } from "asn1js";
import { unzipSync } from "fflate";
import * as pkijs from "pkijs";

/**
 * Apple SIMULADO, solo para pruebas (ADR-053): una autoridad falsa que emite certificados como los de un Pass Type ID, un APNs
 * con HTTP/2 y certificado de cliente, y un iPhone que se comporta como dice la guía de Apple.
 * Nada de `src/` lo importa y la app rechaza APPLE_APNS_SIMULATOR_URL en producción. Las llaves se generan al vuelo.
 */
const engine = new pkijs.CryptoEngine({ name: "node", crypto: webcrypto as unknown as Crypto });
const OID = { cn: "2.5.4.3", ou: "2.5.4.11", o: "2.5.4.10", uid: "0.9.2342.19200300.100.1.1" };
type Subject = { cn: string; ou?: string; uid?: string };
const DAY = 86_400_000;

type Issued = { pem: string; der: Buffer; keyPem: string; name: Subject };
export async function issueCertificate(subject: Subject, options: { issuer?: Issued; ca?: boolean; from?: Date; to?: Date; loopback?: boolean } = {}): Promise<Issued> {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pkcs8 = (pem: string) => createPrivateKey(pem).export({ type: "pkcs8", format: "der" });
  const keyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const cert = new pkijs.Certificate();
  cert.version = 2;
  cert.serialNumber = new Integer({ valueHex: new Uint8Array([1, ...randomBytes(12)]).buffer });
  // Un componente por dato, como los certificados reales; pkijs los juntaría todos en uno.
  const name = (s: Subject) => pkijs.RelativeDistinguishedNames.fromBER(new Sequence({
    value: ([[OID.uid, s.uid], [OID.cn, s.cn], [OID.ou, s.ou], [OID.o, "Autoridad falsa de prueba"]] as const).flatMap(([type, value]) =>
      value ? [new AsnSet({ value: [new Sequence({ value: [new ObjectIdentifier({ value: type }), new Utf8String({ value })] })] })] : []),
  }).toBER(false));
  cert.subject = name(subject);
  cert.issuer = name(options.issuer?.name ?? subject);
  cert.notBefore.value = options.from ?? new Date(Date.now() - DAY);
  cert.notAfter.value = options.to ?? new Date(Date.now() + 365 * DAY);
  const spki = await webcrypto.subtle.importKey("spki", new Uint8Array(pair.publicKey.export({ type: "spki", format: "der" })), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, true, ["verify"]);
  await cert.subjectPublicKeyInfo.importKey(spki as unknown as CryptoKey, engine);
  cert.extensions = [new pkijs.Extension({ extnID: "2.5.29.19", critical: true, extnValue: new pkijs.BasicConstraints({ cA: options.ca ?? false }).toSchema().toBER(false) })];
  if (options.ca) cert.extensions.push(new pkijs.Extension({ extnID: "2.5.29.15", critical: true, extnValue: new BitString({ valueHex: new Uint8Array([0x06]).buffer, unusedBits: 1 }).toBER(false) }));
  if (options.loopback) cert.extensions.push(new pkijs.Extension({ extnID: "2.5.29.17", extnValue: new pkijs.GeneralNames({ names: [
    new pkijs.GeneralName({ type: 2, value: "localhost" }), new pkijs.GeneralName({ type: 7, value: new OctetString({ valueHex: new Uint8Array([127, 0, 0, 1]).buffer }) })] }).toSchema().toBER(false) }));
  const signer = await webcrypto.subtle.importKey("pkcs8", new Uint8Array(pkcs8(options.issuer?.keyPem ?? keyPem)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  await cert.sign(signer as unknown as CryptoKey, "SHA-256", engine);
  const der = Buffer.from(cert.toSchema(true).toBER(false));
  return { der, pem: new X509Certificate(der).toString(), keyPem, name: subject };
}

export const TEAM_ID = "E6PRUEBA00";
export const PASS_TYPE_ID = "pass.test.loyalty.sellos";
const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64");

type Answer = { status: number; reason?: string; timestamp?: number };
export type SimPush = { token: string; topic: string; body: string; status: number; headers: IncomingHttpHeaders };

export class AppleSimulator {
  ca!: Issued;
  pass!: Issued;
  private tls!: Issued;
  private server: Http2SecureServer | null = null;
  private readonly sessions = new Set<ServerHttp2Session>();
  origin = "";
  readonly pushes: SimPush[] = [];
  readonly tokenSecret = randomBytes(24).toString("hex");
  /** Aparatos encendidos, por token. El aviso les llega después de responderle al servidor. */
  readonly phones = new Map<string, Phone>();
  /** Qué contestar a cada aviso; sin nada, 200. */
  answer: (token: string) => Answer | null = () => null;
  delayMs = 0;
  /** Se pierde el aviso: Apple lo acepta y nunca llega. */
  lose = false;
  private delivering: Promise<unknown>[] = [];

  async init(dates: { from?: Date; to?: Date } = {}): Promise<this> {
    this.ca = await issueCertificate({ cn: "Apple Worldwide Developer Relations (FALSO)", ou: "G4" }, { ca: true });
    this.pass = await issueCertificate({ uid: PASS_TYPE_ID, cn: `Pass Type ID: ${PASS_TYPE_ID}`, ou: TEAM_ID }, { issuer: this.ca, ...dates });
    this.tls = await issueCertificate({ cn: "localhost" }, { issuer: this.ca, loopback: true });
    return this;
  }
  async start(port = 0): Promise<this> {
    this.server = createSecureServer({ cert: this.tls.pem, key: this.tls.keyPem, ca: this.ca.pem, requestCert: true, rejectUnauthorized: true });
    this.server.on("session", (s) => { this.sessions.add(s); s.on("close", () => this.sessions.delete(s)); s.on("error", () => undefined); });
    this.server.on("stream", (stream, headers) => {
      stream.on("error", () => undefined);
      let body = "";
      stream.setEncoding("utf8");
      stream.on("data", (c: string) => { body += c; });
      stream.on("end", () => void (async () => {
        if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
        const token = /^\/3\/device\/([0-9a-f]+)$/.exec(String(headers[":path"]))?.[1] ?? "";
        const peer = (stream.session?.socket as TLSSocket | undefined)?.getPeerCertificate?.();
        const topic = String(headers["apns-topic"] ?? "");
        const a: Answer = headers[":method"] !== "POST" ? { status: 405, reason: "MethodNotAllowed" }
          : !token ? { status: 404, reason: "BadPath" }
          : topic !== PASS_TYPE_ID || (peer && !JSON.stringify(peer.subject).includes(PASS_TYPE_ID)) ? { status: 400, reason: "TopicDisallowed" }
          : body !== "{}" ? { status: 400, reason: "PayloadEmpty" }
          : this.answer(token) ?? { status: 200 };
        this.pushes.push({ token, topic, body, status: a.status, headers });
        if (stream.destroyed) return;
        stream.respond({ ":status": a.status });
        stream.end(a.status === 200 ? "" : JSON.stringify({ reason: a.reason, ...(a.timestamp ? { timestamp: a.timestamp } : {}) }));
        const phone = this.phones.get(token);
        if (a.status === 200 && phone && !this.lose) this.delivering.push(phone.refresh().catch(() => undefined));
      })());
    });
    await new Promise<void>((resolve) => this.server!.listen(port, "127.0.0.1", resolve));
    this.origin = `https://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  async stop() {
    for (const s of this.sessions) s.destroy();
    await new Promise((resolve) => (this.server ? this.server.close(resolve) : resolve(null)));
    this.server = null;
  }
  /** Espera a que los teléfonos avisados terminen de preguntar y descargar. */
  async settled() {
    while (this.delivering.length) await Promise.all(this.delivering.splice(0));
  }
  /** Variables para arrancar la app contra este simulador. */
  env(): Record<string, string> {
    return {
      APPLE_TEAM_ID: TEAM_ID, APPLE_PASS_TYPE_ID: PASS_TYPE_ID, APPLE_PASS_CERT_BASE64: b64(this.pass.der), APPLE_PASS_KEY_BASE64: b64(this.pass.keyPem),
      APPLE_WWDR_CERT_BASE64: b64(this.ca.der), APPLE_WALLET_TOKEN_SECRET: this.tokenSecret, APPLE_APNS_SIMULATOR_URL: this.origin || "https://127.0.0.1:4351",
    };
  }
}

export type PassJson = {
  serialNumber: string; passTypeIdentifier: string; authenticationToken: string; webServiceURL: string; voided: boolean; organizationName: string; backgroundColor: string;
  storeCard: Record<"headerFields" | "secondaryFields" | "auxiliaryFields" | "backFields", { key: string; label: string; value: string | number }[]>;
};
/** Abre un .pkpass y comprueba el manifest: cada archivo con su SHA-1, sin faltantes ni sobrantes. */
export function openPass(bytes: Uint8Array): { files: Record<string, Uint8Array>; json: PassJson } {
  const files = unzipSync(bytes);
  const manifest = JSON.parse(Buffer.from(files["manifest.json"]).toString("utf8")) as Record<string, string>;
  const names = Object.keys(files).filter((n) => n !== "manifest.json" && n !== "signature").sort();
  if (JSON.stringify(Object.keys(manifest).sort()) !== JSON.stringify(names) || !files.signature) throw new Error("manifest incompleto");
  for (const name of names) if (createHash("sha1").update(files[name]).digest("hex") !== manifest[name]) throw new Error(`huella incorrecta: ${name}`);
  return { files, json: JSON.parse(Buffer.from(files["pass.json"]).toString("utf8")) as PassJson };
}
export const fieldOf = (pass: PassJson, key: string) => Object.values(pass.storeCard).flat().find((f) => f.key === key)?.value;

export type Send = (url: string, init?: RequestInit) => Promise<Response>;
/** iPhone: guarda pases, se registra, y con cada aviso pregunta qué cambió y lo descarga. */
export class Phone {
  readonly id = randomBytes(16).toString("hex");
  readonly pushToken = randomBytes(32).toString("hex");
  readonly passes = new Map<string, PassJson>();
  tag: string | null = null;
  readonly log: string[] = [];
  private readonly send: Send;
  constructor(send: Send) {
    this.send = send;
  }
  private async call(method: string, url: string, token?: string, body?: unknown): Promise<Response> {
    const res = await this.send(url, { method, headers: { ...(token ? { authorization: ["ApplePass", token].join(" ") } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    this.log.push(`${method} ${res.status}`);
    return res;
  }
  private registration(p: PassJson) {
    return `${p.webServiceURL}/v1/devices/${this.id}/registrations/${p.passTypeIdentifier}/${p.serialNumber}`;
  }
  async add(bytes: Uint8Array): Promise<number> {
    const { json } = openPass(bytes);
    this.passes.set(json.serialNumber, json);
    return (await this.call("POST", this.registration(json), json.authenticationToken, { pushToken: this.pushToken })).status;
  }
  async remove(serial: string): Promise<number> {
    const pass = this.passes.get(serial)!;
    this.passes.delete(serial);
    return (await this.call("DELETE", this.registration(pass), pass.authenticationToken)).status;
  }
  private turn: Promise<void> = Promise.resolve();
  /** Un aviso a la vez, como una fila: dos seguidos no se cruzan dentro del teléfono. */
  refresh(): Promise<void> {
    return (this.turn = this.turn.catch(() => undefined).then(() => this.ask()));
  }
  private async ask(): Promise<void> {
    const any = [...this.passes.values()][0];
    if (!any) return;
    const list = await this.call("GET", `${any.webServiceURL}/v1/devices/${this.id}/registrations/${any.passTypeIdentifier}${this.tag ? `?passesUpdatedSince=${this.tag}` : ""}`);
    if (list.status !== 200) return;
    const { serialNumbers, lastUpdated } = (await list.json()) as { serialNumbers: string[]; lastUpdated: string };
    this.tag = lastUpdated;
    for (const serial of serialNumbers) await this.download(serial);
  }
  async download(serial: string): Promise<number> {
    const old = this.passes.get(serial);
    if (!old) return 0;
    const res = await this.call("GET", `${old.webServiceURL}/v1/passes/${old.passTypeIdentifier}/${serial}`, old.authenticationToken);
    if (res.ok) this.passes.set(serial, openPass(new Uint8Array(await res.arrayBuffer())).json);
    return res.status;
  }
  field(serial: string, key: string) {
    return fieldOf(this.passes.get(serial)!, key);
  }
}
