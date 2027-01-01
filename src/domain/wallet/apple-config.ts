import { type KeyObject, X509Certificate, createHash, createPrivateKey } from "node:crypto";
import { isStrictProduction } from "@/lib/security/deployment";
import { envText, isLocalUrl, trimSlash } from "./config";

/**
 * Configuración de Apple Wallet (ADR-053). Reglas puras, como las de Google: las usan el arranque, el servidor, el panel y
 * las pruebas. Los problemas nombran la variable, nunca su valor. Un dato malo solo apaga Apple Wallet; el simulador en
 * producción impide arrancar.
 */
type Env = Record<string, string | undefined>;

export type AppleWalletConfig = {
  teamId: string;
  passTypeId: string;
  /** El mismo certificado y la misma llave firman el pase y se identifican ante APNs. */
  certificate: X509Certificate;
  privateKey: KeyObject;
  /** Intermedio de Apple (WWDR) que emitió el certificado. */
  intermediate: X509Certificate;
  validFrom: number;
  /** Lo que venza primero: el certificado o el intermedio. */
  validTo: number;
  /** De aquí sale el token de cada pase. Cambiarlo deja sin actualizaciones a todos los pases ya guardados. */
  tokenSecret: string;
  appUrl: string;
  supabaseUrl: string | null;
  apnsUrl: string;
  simulated: boolean;
  /** Los únicos negocios que lo ofrecen. Null = todos. */
  onlyBusinesses: ReadonlySet<string> | null;
};
export type AppleWalletSetup = { status: "ready"; config: AppleWalletConfig } | { status: "off" } | { status: "incomplete"; problem: string } | { status: "invalid"; problem: string };

export const APNS_URL = "https://api.push.apple.com";
const REQUIRED = ["APPLE_TEAM_ID", "APPLE_PASS_TYPE_ID", "APPLE_PASS_CERT_BASE64", "APPLE_PASS_KEY_BASE64", "APPLE_WWDR_CERT_BASE64", "APPLE_WALLET_TOKEN_SECRET"] as const;
/** Otros secretos del servidor: compartir uno permitiría fabricar tokens de pases a quien conozca el otro. */
const OTHER_SECRETS = ["WALLET_CRON_SECRET", "BILLING_CRON_SECRET", "NOTICES_CRON_SECRET", "SUPABASE_SECRET_KEY", "APPLE_PASS_KEY_PASSPHRASE"];

const decode = (env: Env, name: string) => Buffer.from(envText(env, name), "base64");
/** Apple entrega los certificados en DER (.cer); también se aceptan en PEM. */
function certificate(env: Env, name: string): X509Certificate | null {
  try {
    return new X509Certificate(decode(env, name));
  } catch {
    return null;
  }
}
const subject = (cert: X509Certificate, field: string) => cert.subject.split("\n").filter((l) => l.startsWith(`${field}=`)).map((l) => l.slice(field.length + 1));

function read(env: Env): AppleWalletSetup {
  const invalid = (problem: string): AppleWalletSetup => ({ status: "invalid", problem });
  const incomplete = (problem: string): AppleWalletSetup => ({ status: "incomplete", problem });
  const appUrl = trimSlash(envText(env, "NEXT_PUBLIC_APP_URL") || "http://localhost:3000");
  const simulator = trimSlash(envText(env, "APPLE_APNS_SIMULATOR_URL"));
  if (simulator) {
    if (isStrictProduction(env)) return invalid("APPLE_APNS_SIMULATOR_URL no puede existir en producción: es solo para pruebas locales.");
    if (!isLocalUrl(simulator) || new URL(simulator).protocol !== "https:") return invalid("APPLE_APNS_SIMULATOR_URL solo puede apuntar a este mismo equipo, con https.");
    if (!isLocalUrl(appUrl)) return invalid("APPLE_APNS_SIMULATOR_URL solo se acepta si NEXT_PUBLIC_APP_URL también es de este equipo.");
  }

  const missing = REQUIRED.filter((name) => !envText(env, name));
  if (missing.length === REQUIRED.length) return { status: "off" };
  if (missing.length > 0) return incomplete(`Falta ${missing.join(", ")}.`);

  const teamId = envText(env, "APPLE_TEAM_ID");
  const passTypeId = envText(env, "APPLE_PASS_TYPE_ID");
  if (!/^[A-Z0-9]{10}$/.test(teamId)) return incomplete("APPLE_TEAM_ID debe tener 10 letras mayúsculas o números.");
  if (!/^pass(\.[A-Za-z0-9-]+)+$/.test(passTypeId) || passTypeId.length > 100) return incomplete("APPLE_PASS_TYPE_ID debe empezar con «pass.».");
  const tokenSecret = envText(env, "APPLE_WALLET_TOKEN_SECRET");
  if (tokenSecret.length < 32) return incomplete("APPLE_WALLET_TOKEN_SECRET debe tener al menos 32 caracteres.");
  if (OTHER_SECRETS.some((name) => envText(env, name) === tokenSecret)) return incomplete("APPLE_WALLET_TOKEN_SECRET debe ser distinto de los demás secretos.");
  if (!simulator && !appUrl.startsWith("https://")) return incomplete("NEXT_PUBLIC_APP_URL debe usar https: el iPhone solo actualiza pases por una conexión segura.");

  const cert = certificate(env, "APPLE_PASS_CERT_BASE64");
  if (!cert) return incomplete("APPLE_PASS_CERT_BASE64 no es un certificado en base64.");
  const wwdr = certificate(env, "APPLE_WWDR_CERT_BASE64");
  if (!wwdr) return incomplete("APPLE_WWDR_CERT_BASE64 no es un certificado en base64.");
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({ key: decode(env, "APPLE_PASS_KEY_BASE64"), passphrase: envText(env, "APPLE_PASS_KEY_PASSPHRASE") });
  } catch {
    return incomplete("APPLE_PASS_KEY_BASE64 no es una llave PEM en base64, o APPLE_PASS_KEY_PASSPHRASE no la abre.");
  }
  if (privateKey.asymmetricKeyType !== "rsa") return incomplete("APPLE_PASS_KEY_BASE64 debe ser una llave RSA.");
  if (!cert.checkPrivateKey(privateKey)) return incomplete("APPLE_PASS_KEY_BASE64 no es la llave de APPLE_PASS_CERT_BASE64.");
  if (!subject(cert, "UID").includes(passTypeId)) return incomplete("APPLE_PASS_CERT_BASE64 es de otro Pass Type ID.");
  if (!subject(cert, "OU").includes(teamId)) return incomplete("APPLE_PASS_CERT_BASE64 es de otro equipo de Apple.");
  if (!wwdr.ca || !cert.checkIssued(wwdr) || !cert.verify(wwdr.publicKey)) return incomplete("APPLE_WWDR_CERT_BASE64 no es el intermedio que emitió tu certificado: revisa la generación (G4).");

  const only = envText(env, "APPLE_WALLET_TEST_BUSINESSES").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    status: "ready",
    config: {
      teamId, passTypeId, certificate: cert, privateKey, intermediate: wwdr, tokenSecret, appUrl,
      validFrom: Math.max(Date.parse(cert.validFrom), Date.parse(wwdr.validFrom)), validTo: Math.min(Date.parse(cert.validTo), Date.parse(wwdr.validTo)),
      supabaseUrl: trimSlash(envText(env, "NEXT_PUBLIC_SUPABASE_URL")) || null, apnsUrl: simulator || APNS_URL, simulated: Boolean(simulator),
      onlyBusinesses: only.length > 0 ? new Set(only) : null,
    },
  };
}

/** Abrir llaves y certificados cuesta: se repite solo si cambia alguna variable. La memoria guarda la huella, no los valores. */
let last: { key: string; setup: AppleWalletSetup } | null = null;
export function readAppleWalletSetup(env: Env): AppleWalletSetup {
  const names = [...REQUIRED, ...OTHER_SECRETS, "APPLE_APNS_SIMULATOR_URL", "APPLE_WALLET_TEST_BUSINESSES", "NEXT_PUBLIC_APP_URL", "NEXT_PUBLIC_SUPABASE_URL", "NODE_ENV", "CI", "E2E"];
  const key = createHash("sha256").update(JSON.stringify(names.map((n) => env[n] ?? null))).digest("hex");
  if (last?.key !== key) last = { key, setup: read(env) };
  return last.setup;
}

/** Problema que impide arrancar, o null. */
export function appleWalletConfigError(env: Env): string | null {
  const setup = readAppleWalletSetup(env);
  return setup.status === "invalid" ? `${setup.problem} (docs/apple-wallet.md)` : null;
}

/** Con el certificado vencido, los pases guardados siguen sirviendo, pero Apple no acepta pases nuevos ni actualizaciones. */
export const appleCanSign = (config: AppleWalletConfig, now = Date.now()) => now >= config.validFrom && now < config.validTo;
export const appleAppliesTo = (config: AppleWalletConfig, slug: string) => config.onlyBusinesses === null || config.onlyBusinesses.has(slug);

/** Súbelo si cambia lo que se dibuja en el pase: obliga a reenviar todos. Renovar el certificado no los reenvía. */
const RENDER_VERSION = 1;
export const appleRenderKey = (config: AppleWalletConfig) =>
  createHash("sha256").update(JSON.stringify(["apple", RENDER_VERSION, config.passTypeId, config.appUrl, config.supabaseUrl])).digest("hex").slice(0, 16);
