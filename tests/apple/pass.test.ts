import { execFileSync } from "node:child_process";
import { createPrivateKey, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { appleCanSign, appleRenderKey, appleWalletConfigError, readAppleWalletSetup } from "@/domain/wallet/apple-config";
import { readWalletSetup } from "@/domain/wallet/config";
import { AppleSimulator, PASS_TYPE_ID, TEAM_ID, fieldOf, issueCertificate, openPass } from "./simulator";

/** ADR-053: pase, firma y configuración. La firma la comprueba OpenSSL, que no comparte código con la que la hace. */
vi.mock("server-only", () => ({}));
const { buildApplePass, buildPassJson, passAuthorized, passToken, signManifest } = await import("@/lib/wallet/apple-pass");
const { stampsSvg } = await import("@/lib/wallet/apple-images");
const { cleanLog } = await import("@/lib/wallet/apple");

const OPENSSL = ["openssl", "C:/Program Files/Git/usr/bin/openssl.exe", "C:/Program Files/Git/mingw64/bin/openssl.exe"].find((bin) => {
  try { return Boolean(execFileSync(bin, ["version"], { stdio: "pipe" })); } catch { return false; }
});
const sim = new AppleSimulator();
let dir: string;
let env: Record<string, string>;
beforeAll(async () => {
  await sim.init();
  env = { ...sim.env(), NEXT_PUBLIC_APP_URL: "http://localhost:3350" };
  dir = mkdtempSync(path.join(tmpdir(), "pase-"));
  writeFileSync(path.join(dir, "ca.pem"), sim.ca.pem);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const config = (change: Record<string, string> = {}) => {
  const setup = readAppleWalletSetup({ ...env, ...change });
  if (setup.status !== "ready") throw new Error(JSON.stringify(setup));
  return setup.config;
};
const serial = "0123456789abcdef0123456789abcdef";
const business = {
  business_slug: "estudio-uno", business_name: "Panadería Uno", program_name: "Tarjeta de sellos", background_color: "#0b3d2e", secondary_color: "#f6bb54", text_color: "#ffffff", stamp_icon: "coffee",
  logo_path: null as string | null, wide_logo_path: null as string | null, cover_path: null as string | null, stamps_required: 9 as number | null, reward_description: "Un café de la casa" as string | null, program: "open" as "open" | "redeem_only" | "closed",
};
const card = { public_serial: "fedcba9876543210fedcba9876543210", version: 3, stamps_balance: 4, rewards_balance: 1, display_name: "Lucía" as string | null, customer_active: true, stamps_required: 9 as number | null, pending_rewards: [{ reward_description: "Un pan dulce" }] };
const content = (b: Partial<typeof business> = {}, c: Partial<typeof card> = {}) => ({ serial, seq: 1, business: { ...business, ...b }, card: { ...card, ...c } });
const json = (b = {}, c = {}) => buildPassJson(config(), content(b, c)) as unknown as Parameters<typeof fieldOf>[0];

function verify(manifest: Uint8Array, signature: Uint8Array): { ok: boolean; out: string } {
  const at = (name: string) => path.join(dir, name);
  writeFileSync(at("manifest.json"), manifest);
  writeFileSync(at("signature"), signature);
  try {
    execFileSync(OPENSSL!, ["cms", "-verify", "-binary", "-inform", "DER", "-in", at("signature"), "-content", at("manifest.json"), "-CAfile", at("ca.pem"), "-purpose", "any", "-out", at("salida")], { stdio: "pipe" });
    return { ok: true, out: execFileSync(OPENSSL!, ["cms", "-cmsout", "-print", "-inform", "DER", "-in", at("signature")], { stdio: "pipe" }).toString() };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: Buffer }).stderr) };
  }
}

describe("archivo", () => {
  test("hay OpenSSL para comprobar la firma", () => expect(OPENSSL).toBeTruthy());

  test("zip, manifest y firma separada con intermedio y hora; alterar un byte falla", async () => {
    const { files, json: pass } = openPass(await buildApplePass(config(), content()));
    expect(Object.keys(files).sort()).toEqual(["icon.png", "icon@2x.png", "icon@3x.png", "manifest.json", "pass.json", "signature", "strip@2x.png", "strip@3x.png"]);
    expect(pass).toMatchObject({ formatVersion: 1, passTypeIdentifier: PASS_TYPE_ID, teamIdentifier: TEAM_ID, serialNumber: serial });
    const good = verify(files["manifest.json"], files.signature);
    expect(good).toMatchObject({ ok: true });
    expect(good.out).toMatch(/eContent: <ABSENT>/);
    for (const part of ["signingTime", "messageDigest", "contentType", "sha256", "Apple Worldwide Developer Relations (FALSO)", `Pass Type ID: ${PASS_TYPE_ID}`]) expect(good.out).toContain(part);

    const touched = Uint8Array.from(files["manifest.json"]);
    touched[10] ^= 1;
    expect(verify(touched, files.signature).ok).toBe(false);
    const broken = Uint8Array.from(files.signature);
    broken[broken.length - 20] ^= 1;
    expect(verify(files["manifest.json"], broken).ok).toBe(false);
  });

  test("una firma de otra autoridad no pasa", async () => {
    const other = await new AppleSimulator().init();
    const manifest = Buffer.from("{}");
    expect(verify(manifest, await signManifest(config(other.env()), manifest)).ok).toBe(false);
  });

  test("imágenes en las medidas de Apple; las del negocio si las tiene", async () => {
    const png = (width: number, height: number) => sharp({ create: { width, height, channels: 4, background: "#c03030" } }).png().toBuffer();
    const stored: Record<string, Buffer> = { "n/logo.png": await png(660, 660), "n/ancho.png": await png(1280, 400), "n/portada.png": await png(1032, 812) };
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const file = stored[String(url).split("business-logos/")[1]];
      return file ? new Response(new Uint8Array(file)) : new Response(null, { status: String(url).includes("caida") ? 503 : 404 });
    });
    const c = config({ NEXT_PUBLIC_SUPABASE_URL: "https://storage.test" });
    const sizes = async (b: Partial<typeof business>) => {
      const { files } = openPass(await buildApplePass(c, content(b)));
      return Object.fromEntries(await Promise.all(Object.entries(files).filter(([n]) => n.endsWith(".png")).map(async ([n, data]) => { const m = await sharp(data).metadata(); return [n, `${m.width}x${m.height}`]; })));
    };
    try {
      expect(await sizes({ logo_path: "n/logo.png", wide_logo_path: "n/ancho.png", cover_path: "n/portada.png" })).toEqual({
        "icon.png": "38x38", "icon@2x.png": "76x76", "icon@3x.png": "114x114", "logo@2x.png": "320x100", "logo@3x.png": "480x150", "strip@2x.png": "750x288", "strip@3x.png": "1125x432" });
      expect(await sizes({ logo_path: "n/logo.png" })).toMatchObject({ "logo@2x.png": "100x100" });
      // Borrada: sale sin ella. Storage caído: no se entrega un pase incompleto, y la falla no se recuerda.
      expect(await sizes({ logo_path: "n/borrada.png" })).not.toHaveProperty("logo@2x.png");
      await expect(buildApplePass(c, content({ logo_path: "n/caida.png" }))).rejects.toThrow();
      stored["n/caida.png"] = stored["n/logo.png"];
      expect(await sizes({ logo_path: "n/caida.png" })).toHaveProperty("logo@2x.png");
      const calls = fetched.mock.calls.length;
      await sizes({ logo_path: "n/caida.png" });
      expect(fetched.mock.calls.length).toBe(calls);
    } finally {
      fetched.mockRestore();
    }
  });

  test("la franja dibuja un círculo por sello y siempre cabe", async () => {
    for (const required of [1, 2, 5, 7, 9, 10, 12, 20, 37, 50]) {
      const svg = stampsSvg({ background: "#0b3d2e", secondary: "#f6bb54", icon: "check", stamps: 1, required });
      const circles = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
      expect(circles).toHaveLength(required);
      for (const [x, y, r] of circles) expect(x - r >= 0 && x + r <= 375 && y - r >= 0 && y + r <= 144).toBe(true);
    }
    for (const icon of ["check", "star", "heart", "coffee", "food", "cake", "scissors", "paw", "flower", "bag"] as const)
      await expect(sharp(Buffer.from(stampsSvg({ background: "#0b3d2e", secondary: "#f6bb54", icon, stamps: 3, required: 9 }))).metadata()).resolves.toMatchObject({ width: 1125 });
  });
});

describe("contenido", () => {
  test("mismos datos y reglas que Google; sin contacto ni código escaneable", () => {
    const pass = json();
    expect([fieldOf(pass, "sellos"), fieldOf(pass, "recompensas"), fieldOf(pass, "cliente"), fieldOf(pass, "tarjeta"), fieldOf(pass, "siguiente")]).toEqual(["4 de 9", 1, "Lucía", "FEDCBA98", "Un café de la casa"]);
    expect(fieldOf(pass, "regla")).toBe("Al juntar 9 sellos: Un café de la casa.");
    expect(fieldOf(pass, "por-canjear")).toBe("1. Un pan dulce");
    expect(pass).toMatchObject({ backgroundColor: "rgb(11, 61, 46)", labelColor: "rgb(246, 187, 84)", sharingProhibited: true, voided: false, webServiceURL: "http://localhost:3350/api/wallet/apple" });
    for (const key of ["barcode", "barcodes", "nfc"]) expect(pass).not.toHaveProperty(key);
    for (const display_name of ["ana@correo.test", "222 123 4567", null]) expect(fieldOf(json({}, { display_name }), "cliente")).toBe("Cliente");
  });
  test("baja: sin nombre, marcado como no válido; negocio cerrado o en solo canje: no promete sellos", () => {
    const gone = json({}, { customer_active: false });
    expect(gone.voided).toBe(true);
    expect(JSON.stringify(gone)).not.toMatch(/Lucía|pan dulce/);
    for (const program of ["closed", "redeem_only"] as const) {
      const pass = json({ program });
      expect([fieldOf(pass, "siguiente"), fieldOf(pass, "regla"), pass.voided]).toEqual(["Por ahora no suma sellos", expect.stringContaining("no está sumando sellos"), false]);
    }
    expect(fieldOf(json({ stamps_required: null, reward_description: null }, { stamps_required: null }), "sellos")).toBe("4");
  });
  test("una etiqueta que no se lee usa el color del texto", () => {
    expect(json({ background_color: "#ffffff", secondary_color: "#e08a00", text_color: "#1c1917" })).toMatchObject({ labelColor: "rgb(28, 25, 23)" });
  });
});

describe("token del pase", () => {
  test("distinto por pase y por secreto; solo vale con su pase y su tipo", () => {
    const c = config();
    const token = passToken(c, serial);
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(new Set([token, passToken(c, serial.replace("0", "1")), passToken(config({ APPLE_WALLET_TOKEN_SECRET: randomBytes(24).toString("hex") }), serial)]).size).toBe(3);
    const header = (t: string) => ["ApplePass", t].join(" ");
    expect(passAuthorized(c, PASS_TYPE_ID, serial, header(token))).toBe(true);
    for (const [type, s, h] of [[PASS_TYPE_ID, serial, null], [PASS_TYPE_ID, serial, header("")], [PASS_TYPE_ID, serial, token], [PASS_TYPE_ID, serial, header(`${token}x`)], [PASS_TYPE_ID, serial.replace("0", "1"), header(token)],
      ["pass.otro", serial, header(token)], [PASS_TYPE_ID, "../x", header(passToken(c, "../x"))]] as const) expect(passAuthorized(c, type, s, h)).toBe(false);
  });
});

describe("configuración", () => {
  const status = (change: Record<string, string | undefined>) => readAppleWalletSetup({ ...env, ...change });
  test("apagada sin variables; a medias dice cuál falta, sin valores", () => {
    expect(readAppleWalletSetup({})).toEqual({ status: "off" });
    expect(status({ APPLE_PASS_KEY_BASE64: "" })).toEqual({ status: "incomplete", problem: "Falta APPLE_PASS_KEY_BASE64." });
  });
  test("llave, certificado, equipo o intermedio que no corresponden", async () => {
    const other = await new AppleSimulator().init();
    const o = other.env();
    const cases: [Record<string, string>, RegExp][] = [
      [{ APPLE_PASS_KEY_BASE64: o.APPLE_PASS_KEY_BASE64 }, /no es la llave/], [{ APPLE_WWDR_CERT_BASE64: o.APPLE_WWDR_CERT_BASE64 }, /no es el intermedio/],
      [{ APPLE_PASS_TYPE_ID: "pass.otro" }, /otro Pass Type ID/], [{ APPLE_PASS_TYPE_ID: "com.otro" }, /pass\./], [{ APPLE_TEAM_ID: "ABCDEFGHIJ" }, /otro equipo/], [{ APPLE_TEAM_ID: "abc" }, /10 letras/],
      [{ APPLE_PASS_CERT_BASE64: "bm8=" }, /no es un certificado/], [{ APPLE_WWDR_CERT_BASE64: "bm8=" }, /no es un certificado/], [{ APPLE_PASS_KEY_BASE64: "bm8=" }, /no es una llave/],
      [{ APPLE_WALLET_TOKEN_SECRET: "corto" }, /32 caracteres/], [{ WALLET_CRON_SECRET: env.APPLE_WALLET_TOKEN_SECRET }, /distinto/],
    ];
    for (const [change, problem] of cases) {
      const s = status(change);
      expect(s).toEqual({ status: "incomplete", problem: expect.stringMatching(problem) });
      for (const value of Object.values(change)) if (value.length > 8) expect(JSON.stringify(s)).not.toContain(value);
    }
    expect(status({ APPLE_APNS_SIMULATOR_URL: "" })).toMatchObject({ status: "incomplete", problem: expect.stringContaining("https") });
  });
  test("acepta PEM y llave con contraseña", () => {
    const phrase = randomBytes(8).toString("hex");
    const locked = createPrivateKey(sim.pass.keyPem).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: phrase });
    const pem = { APPLE_PASS_CERT_BASE64: Buffer.from(sim.pass.pem).toString("base64"), APPLE_PASS_KEY_BASE64: Buffer.from(locked).toString("base64") };
    expect(status({ ...pem, APPLE_PASS_KEY_PASSPHRASE: phrase }).status).toBe("ready");
    expect(status(pem)).toMatchObject({ status: "incomplete", problem: expect.stringContaining("PASSPHRASE") });
  });
  test("el simulador solo en este equipo y nunca en producción", () => {
    expect(appleWalletConfigError({ ...env, NODE_ENV: "production" })).toMatch(/no puede existir en producción/);
    expect(appleWalletConfigError({ APPLE_APNS_SIMULATOR_URL: "https://127.0.0.1:1", NODE_ENV: "production" })).toMatch(/producción/);
    expect(appleWalletConfigError({ ...env, NODE_ENV: "production", E2E: "true" })).toBeNull();
    for (const change of [{ APPLE_APNS_SIMULATOR_URL: "https://otro.test" }, { APPLE_APNS_SIMULATOR_URL: "http://127.0.0.1:1" }, { NEXT_PUBLIC_APP_URL: "https://loyalty.test" }]) expect(status(change).status).toBe("invalid");
    expect(appleWalletConfigError({ ...env, APPLE_PASS_KEY_BASE64: "" })).toBeNull();
  });
  test("en producción: dirección fija de Apple y lista opcional", () => {
    const c = config({ NODE_ENV: "production", APPLE_APNS_SIMULATOR_URL: "", NEXT_PUBLIC_APP_URL: "https://loyalty.test/", APPLE_WALLET_TEST_BUSINESSES: "uno, dos" });
    expect(c).toMatchObject({ apnsUrl: "https://api.push.apple.com", simulated: false, appUrl: "https://loyalty.test" });
    expect([...c.onlyBusinesses!]).toEqual(["uno", "dos"]);
    expect(config().onlyBusinesses).toBeNull();
  });
  test("vigencia: la que venza primero; renovar no reenvía los pases", async () => {
    const soon = new Date(Date.now() + 5 * 86_400_000);
    const renewed = await issueCertificate({ uid: PASS_TYPE_ID, cn: "renovado", ou: TEAM_ID }, { issuer: sim.ca, to: soon });
    const c = config({ APPLE_PASS_CERT_BASE64: renewed.der.toString("base64"), APPLE_PASS_KEY_BASE64: Buffer.from(renewed.keyPem).toString("base64") });
    expect(Math.abs(c.validTo - soon.getTime())).toBeLessThan(1000);
    expect([appleCanSign(c), appleCanSign(c, soon.getTime() + 1000), appleCanSign(c, 0)]).toEqual([true, false, false]);
    expect(appleRenderKey(c)).toBe(appleRenderKey(config()));
  });
  test("Google no depende de Apple", () => expect(readWalletSetup(env)).toEqual({ status: "off" }));
});

test("mensajes del aparato: acotados y sin tokens, series ni correos", () => {
  const token = randomBytes(16).toString("hex");
  expect(cleanLog({ logs: [`falló ${token}\n de ana@correo.test`, 5, "x".repeat(5000), "a", "b", "c", "d"] })).toEqual(["falló … de …", "…", "a", "b", "c"]);
  for (const bad of [null, {}, { logs: "x" }, []]) expect(cleanLog(bad)).toEqual([]);
});
