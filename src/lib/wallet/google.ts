import "server-only";
import { createSign } from "node:crypto";
import { customerPaths } from "@/domain/customer/business-route";
import { stampsText } from "@/domain/loyalty/stamps";
import { type WalletConfig, readWalletSetup } from "@/domain/wallet/config";

/**
 * Adaptador de Google Wallet (tarjetas de lealtad), ADR-017 y ADR-048.
 * - Autentica con la cuenta de servicio (JWT RS256 → token OAuth) sin librerías externas.
 * - Construye y envía la LoyaltyClass del negocio y el LoyaltyObject de cada tarjeta.
 * - Firma el enlace para guardar la tarjeta.
 * Nunca se ejecuta en el navegador ni registra llaves, tokens o nombres. El orden de los envíos lo cuida `sync.ts`.
 */
const SCOPE = "https://www.googleapis.com/auth/wallet_object.issuer";
/** Google recomienda esperar hasta 10 s por petición (preguntas frecuentes de Wallet). */
const REQUEST_MS = 10_000;
const MAX_TRIES = 3;

export function googleWalletConfig(): WalletConfig | null {
  const setup = readWalletSetup(process.env);
  return setup.status === "ready" ? setup.config : null;
}

const b64url = (value: string) => Buffer.from(value).toString("base64url");

export function signJwt(payload: Record<string, unknown>, privateKey: string): string {
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(payload))}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(privateKey).toString("base64url")}`;
}

// ---------------------------------------------------------------------
// Peticiones
// ---------------------------------------------------------------------
export class WalletError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Una petición con tiempo límite. Repite solo ante errores pasajeros (429, 5xx o conexión cortada), con espera
 * creciente y sin pasar de `deadline`. Un tiempo agotado no se repite: lo retoma la tarea programada.
 */
async function send(url: string, init: () => RequestInit, deadline: number): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const left = deadline - Date.now();
    if (left <= 0) throw new WalletError("Google Wallet: se agotó el tiempo");
    let wait = 400 * 2 ** (attempt - 1) * (1 + Math.random());
    try {
      const res = await fetch(url, { ...init(), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(Math.min(REQUEST_MS, left)) });
      if (res.status !== 429 && res.status < 500) return res;
      if (attempt >= MAX_TRIES) return res;
      const asked = Number(res.headers.get("retry-after"));
      if (asked > 0) wait = asked * 1000;
      if (Date.now() + wait >= deadline) return res;
      await res.body?.cancel();
    } catch (e) {
      if (e instanceof Error && e.name === "TimeoutError") throw new WalletError("Google Wallet: no respondió a tiempo");
      if (attempt >= MAX_TRIES || Date.now() + wait >= deadline) throw new WalletError("Google Wallet: sin conexión");
    }
    await sleep(wait);
  }
}

/** Un solo token por cuenta, compartido por todas las peticiones simultáneas. */
let token: { account: string; expiresAt: number; value: Promise<string> } | null = null;

function accessToken(config: WalletConfig, deadline: number): Promise<string> {
  const account = `${config.clientEmail} ${config.tokenUrl}`;
  if (token?.account === account && token.expiresAt > Date.now() + 60_000) return token.value;
  const entry = { account, expiresAt: Date.now() + 3_600_000, value: Promise.resolve("") };
  entry.value = (async () => {
    const now = Math.floor(Date.now() / 1000);
    const assertion = signJwt({ iss: config.clientEmail, scope: SCOPE, aud: config.tokenUrl, iat: now, exp: now + 3600 }, config.privateKey);
    const res = await send(config.tokenUrl, () => ({
      method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    }), deadline);
    if (!res.ok) throw new WalletError(`Google no aceptó la cuenta de servicio (${res.status})`, res.status);
    const data = (await res.json()) as { access_token: string; expires_in: number };
    entry.expiresAt = Date.now() + data.expires_in * 1000;
    return data.access_token;
  })();
  token = entry;
  entry.value.catch(() => { if (token === entry) token = null; });
  return entry.value;
}

type Kind = "loyaltyClass" | "loyaltyObject";
type Resource = { id: string } & Record<string, unknown>;

async function api(config: WalletConfig, method: "POST" | "PATCH", kind: Kind, body: Resource, deadline: number): Promise<Response> {
  const url = `${config.apiUrl}/${kind}${method === "PATCH" ? `/${encodeURIComponent(body.id)}` : ""}`;
  const attempt = async () => {
    const bearer = await accessToken(config, deadline);
    return send(url, () => ({ method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: JSON.stringify(body) }), deadline);
  };
  const res = await attempt();
  if (res.status !== 401) return res;
  // Token vencido o retirado antes de tiempo: uno nuevo, una sola vez.
  token = null;
  return attempt();
}

async function failure(res: Response, kind: Kind): Promise<WalletError> {
  // El mensaje de Google ayuda a corregir una imagen o un texto del negocio. El de una tarjeta podría repetir el nombre: solo el código.
  const detail = kind === "loyaltyClass"
    ? await res.json().then((j: { error?: { message?: string } }) => j.error?.message ?? "").catch(() => "")
    : "";
  return new WalletError(`Google Wallet ${kind} → ${res.status} ${detail}`.trim().slice(0, 280), res.status);
}

/** Al crear, Google no espera `null`; al modificar, `null` borra lo que ya no va. */
const withoutNulls = (body: Resource) => Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null)) as Resource;

/**
 * Crea o modifica sin leer antes: empieza por lo más probable y corrige si Google dice que ya existe (409) o que no (404).
 * Devuelve `missing` si no existe y no se pidió crearlo.
 */
export async function upsert(config: WalletConfig, kind: Kind, body: Resource, options: { exists: boolean; create: boolean; deadline: number }): Promise<"saved" | "missing"> {
  let method: "POST" | "PATCH" = options.exists || !options.create ? "PATCH" : "POST";
  for (let turn = 0; ; turn++) {
    const res = await api(config, method, kind, method === "POST" ? withoutNulls(body) : body, options.deadline);
    if (res.ok) {
      await res.body?.cancel();
      return "saved";
    }
    if (method === "PATCH" && res.status === 404 && !options.create) return "missing";
    if (turn === 0 && method === "PATCH" && res.status === 404) method = "POST";
    else if (turn < 2 && method === "POST" && res.status === 409) method = "PATCH";
    else throw await failure(res, kind);
  }
}

// ---------------------------------------------------------------------
// Construcción de clase y objeto
// ---------------------------------------------------------------------
export type BusinessSnapshot = {
  business_slug: string;
  business_name: string;
  program_name: string | null;
  background_color: string;
  logo_path: string | null;
  /** Opcionales: logotipo ancho y portada del diseño de la tarjeta. */
  wide_logo_path?: string | null;
  cover_path?: string | null;
  stamps_required: number | null;
  /** Regla vigente: lo que se gana con los sellos nuevos. */
  reward_description: string | null;
  program: "open" | "redeem_only" | "closed";
};

export type CardSnapshot = {
  public_serial: string;
  version: number;
  stamps_balance: number;
  rewards_balance: number;
  display_name: string | null;
  customer_active: boolean;
  stamps_required: number | null;
  /** Recompensas ya ganadas, en orden de canje (20270101110000_recompensas_y_sellos_visibles.sql). */
  pending_rewards?: { reward_description: string }[];
};

/** Google recomienda 20 caracteres para estos textos; más largos se cortan en pantallas chicas. */
export const shortText = (value: string, max = 20) => {
  const chars = [...value.trim()];
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
};

const es = (value: string) => ({ defaultValue: { language: "es-MX", value } });

/** Google descarga las imágenes por HTTPS. Solo con el simulador se acepta el Storage local. */
function image(config: WalletConfig, url: string | null, description: string) {
  if (!url || !(url.startsWith("https://") || config.simulated)) return null;
  return { sourceUri: { uri: url }, contentDescription: es(description) };
}
const stored = (config: WalletConfig, path: string | null | undefined) =>
  path && config.supabaseUrl ? `${config.supabaseUrl}/storage/v1/object/public/business-logos/${path}` : null;

function ruleText(b: BusinessSnapshot): string {
  if (b.program !== "open") return "Este programa no está sumando sellos por ahora. Los que ya tienes siguen guardados.";
  return b.stamps_required && b.reward_description ? `Al juntar ${stampsText(b.stamps_required)}: ${b.reward_description}.` : "Programa en pausa.";
}

/**
 * Todo lo que es igual para los clientes del negocio va en la clase: un solo envío lo cambia en todos los pases guardados.
 */
export function buildLoyaltyClass(config: WalletConfig, classId: string, b: BusinessSnapshot) {
  const programLogo = image(config, stored(config, b.logo_path) ?? config.logoUrl, `Logotipo de ${b.business_name}`);
  if (!programLogo) throw new WalletError("Falta el logotipo del negocio (o GOOGLE_WALLET_LOGO_URL) con dirección HTTPS.");
  const issuerName = shortText(b.business_name);
  const programName = shortText(b.program_name ?? "Tarjeta de sellos");
  return {
    id: classId,
    issuerName,
    programName,
    localizedIssuerName: es(issuerName),
    localizedProgramName: es(programName),
    programLogo,
    wideProgramLogo: image(config, stored(config, b.wide_logo_path), `Logotipo de ${b.business_name}`),
    heroImage: image(config, stored(config, b.cover_path), `Portada de ${b.business_name}`),
    hexBackgroundColor: b.background_color,
    // Google exige UNDER_REVIEW (o DRAFT) también al modificar una clase ya aprobada.
    reviewStatus: "UNDER_REVIEW",
    countryCode: "MX",
    textModulesData: [
      { id: "regla", header: "Tu próxima recompensa", body: ruleText(b) },
      { id: "como-usar", header: "Cómo sumar sellos", body: "Abre tu tarjeta desde el enlace y muestra el código QR al pagar. El código cambia cada 2 minutos por seguridad." },
    ],
    linksModuleData: { uris: [{ id: "tarjeta", uri: `${config.appUrl}${customerPaths(b.business_slug).card}`, description: "Abrir mi tarjeta y mostrar mi código" }] },
  };
}

/** Recompensas que se listan en el pase; el resto se resume. */
const WALLET_REWARDS = 3;
const ANONYMOUS = "Cliente";

/** Nombre opcional del cliente. Si escribió ahí un correo o un teléfono, no sale de Loyalty. */
function accountName(card: CardSnapshot) {
  const name = card.customer_active ? (card.display_name?.trim() ?? "") : "";
  return !name || name.includes("@") || name.replace(/\D/g, "").length >= 7 ? ANONYMOUS : shortText(name);
}

function balanceText(balance: number, required: number) {
  if (!required) return String(balance);
  const shown = Math.min(balance, required);
  const long = `${shown} de ${required}`;
  return long.length <= 7 ? long : `${shown}/${required}`;
}

/** Solo lo que es de esta tarjeta: número corto, nombre opcional, sellos y recompensas. Nunca contacto ni código escaneable. */
export function buildLoyaltyObject(ids: { objectId: string; classId: string }, card: CardSnapshot) {
  const pending = card.customer_active ? (card.pending_rewards ?? []).slice(0, WALLET_REWARDS) : [];
  const more = card.rewards_balance - pending.length;
  return {
    id: ids.objectId,
    classId: ids.classId,
    state: card.customer_active ? "ACTIVE" : "INACTIVE",
    accountId: card.public_serial.slice(0, 8).toUpperCase(),
    accountName: accountName(card),
    loyaltyPoints: { label: "Sellos", balance: { string: balanceText(card.stamps_balance, card.stamps_required ?? 0) } },
    // «Recompensas» no cabe: Google recomienda 9 caracteres.
    secondaryLoyaltyPoints: { label: "Premios", balance: { int: card.rewards_balance } },
    // Lo ya ganado conserva el texto de su versión aunque el negocio cambie la regla.
    textModulesData: pending.length > 0
      ? [{
          id: "por-canjear",
          header: "Por canjear",
          body: [...pending.map((r, i) => `${i + 1}. ${r.reward_description}`), ...(more > 0 ? [`Y ${more} más.`] : [])].join("\n"),
        }]
      : [],
    // Los pases anteriores lo llevaban aquí; ahora va en la clase.
    linksModuleData: null,
  };
}

/** Enlace firmado para guardar un objeto que ya existe: solo lleva su identificador, así queda muy por debajo de los 1800 caracteres. */
export function saveUrl(config: WalletConfig, objectId: string): string {
  return config.saveUrl + signJwt(
    {
      iss: config.clientEmail,
      aud: "google",
      typ: "savetowallet",
      iat: Math.floor(Date.now() / 1000),
      origins: [new URL(config.appUrl).host],
      payload: { loyaltyObjects: [{ id: objectId }] },
    },
    config.privateKey,
  );
}
