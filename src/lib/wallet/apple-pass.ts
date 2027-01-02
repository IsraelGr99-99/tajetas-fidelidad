import "server-only";
import { createHash, createHmac, timingSafeEqual, webcrypto } from "node:crypto";
import { ObjectIdentifier, OctetString, UTCTime } from "asn1js";
import { type Zippable, zipSync } from "fflate";
import * as pkijs from "pkijs";
import { customerPaths } from "@/domain/customer/business-route";
import { type CardColors, DEFAULT_CARD_THEME, contrastRatio, isHexColor, parseStampIcon } from "@/domain/loyalty/branding";
import type { AppleWalletConfig } from "@/domain/wallet/apple-config";
import { type BusinessSnapshot, type CardSnapshot, HOW_TO_USE, accountName, balanceText, pendingText, ruleText, shortText } from "@/domain/wallet/content";
import { type ImageSource, type PassImages, passImages } from "./apple-images";

/**
 * Pase de Apple Wallet (storeCard), ADR-053: pass.json, manifest con SHA-1, firma PKCS #7 separada y zip.
 * Nunca lleva código escaneable: uno fijo se podría copiar y repetir (ADR-017). El QR de un solo uso vive en la tarjeta web.
 */
export type AppleBusiness = BusinessSnapshot & { secondary_color: string; text_color: string; stamp_icon: string };
export type ApplePassContent = { serial: string; seq: number; card: CardSnapshot; business: AppleBusiness };

const SERIAL = /^[0-9a-f]{32}$/;
export const isPassSerial = (value: string) => SERIAL.test(value);

/** El token de cada pase se calcula; en la base no hay ninguno que robar. */
export const passToken = (config: AppleWalletConfig, serial: string) =>
  createHmac("sha256", config.tokenSecret).update(`apple-pass:${config.passTypeId}:${serial}`).digest("base64url");

const digest = (value: string) => createHash("sha256").update(value).digest();
/** `Authorization: ApplePass <token>`. Compara huellas del mismo largo, en tiempo constante. */
export function passAuthorized(config: AppleWalletConfig, passTypeId: string, serial: string, authorization: string | null): boolean {
  const given = /^ApplePass (\S{1,200})$/.exec(authorization ?? "")?.[1] ?? "";
  const matches = timingSafeEqual(digest(given), digest(passToken(config, serial)));
  return matches && passTypeId === config.passTypeId && isPassSerial(serial);
}

const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
function colors(b: AppleBusiness): CardColors {
  const pick = (value: string, fallback: string) => (isHexColor(value) ? value : fallback);
  return { background: pick(b.background_color, DEFAULT_CARD_THEME.background), secondary: pick(b.secondary_color, DEFAULT_CARD_THEME.secondary), text: pick(b.text_color, DEFAULT_CARD_THEME.text) };
}

export function buildPassJson(config: AppleWalletConfig, { serial, card, business: b }: ApplePassContent) {
  const c = colors(b);
  const active = card.customer_active;
  const cardUrl = `${config.appUrl}${customerPaths(b.business_slug).card}`;
  const pending = pendingText(card);
  const next = !active ? "Tarjeta dada de baja" : b.program !== "open" ? "Por ahora no suma sellos" : shortText(b.reward_description ?? "Programa en pausa", 40);
  // Sin detectores: el texto del negocio no se convierte en enlaces ni teléfonos por su cuenta.
  const back = (key: string, label: string, value: string, more: object = {}) => ({ key, label, value, dataDetectorTypes: [], ...more });
  return {
    formatVersion: 1,
    passTypeIdentifier: config.passTypeId,
    teamIdentifier: config.teamId,
    serialNumber: serial,
    webServiceURL: `${config.appUrl}/api/wallet/apple`,
    authenticationToken: passToken(config, serial),
    organizationName: b.business_name,
    description: `Tarjeta de sellos de ${b.business_name}`,
    // El logotipo ancho ya trae el nombre.
    ...(b.wide_logo_path ? {} : { logoText: shortText(b.business_name) }),
    backgroundColor: rgb(c.background),
    foregroundColor: rgb(c.text),
    // Las etiquetas son letra chica: el color de los sellos solo se usa si se lee (AA).
    labelColor: rgb(contrastRatio(c.background, c.secondary) >= 4.5 ? c.secondary : c.text),
    // El pase lleva el nombre y su token: se quita el botón de compartir.
    sharingProhibited: true,
    voided: !active,
    storeCard: {
      headerFields: [{ key: "sellos", label: "Sellos", value: balanceText(card.stamps_balance, card.stamps_required ?? 0), changeMessage: "Tus sellos: %@." }],
      secondaryFields: [
        { key: "siguiente", label: active && b.program === "open" ? "Tu próxima recompensa" : "Estado", value: next },
        { key: "recompensas", label: "Por canjear", value: card.rewards_balance, changeMessage: "Recompensas por canjear: %@." },
      ],
      auxiliaryFields: [
        { key: "cliente", label: "Cliente", value: accountName(card) },
        { key: "tarjeta", label: "Tarjeta", value: card.public_serial.slice(0, 8).toUpperCase() },
      ],
      backFields: [
        back("abrir", "Mi tarjeta y mi código", cardUrl, { attributedValue: `<a href="${cardUrl}">Abrir mi tarjeta y mostrar mi código</a>` }),
        ...(pending ? [back("por-canjear", "Recompensas por canjear", pending)] : []),
        back("regla", b.program_name ?? "Tarjeta de sellos", ruleText(b)),
        back("como-usar", "Cómo sumar sellos", HOW_TO_USE),
      ],
    },
  };
}

// ---------------------------------------------------------------------
// Firma y archivo
// ---------------------------------------------------------------------
const bytes = (b: Uint8Array) => new Uint8Array(b);
const OID = { data: "1.2.840.113549.1.7.1", signedData: "1.2.840.113549.1.7.2", contentType: "1.2.840.113549.1.9.3", messageDigest: "1.2.840.113549.1.9.4", signingTime: "1.2.840.113549.1.9.5" };

/**
 * PKCS #7 separada, con el intermedio de Apple adentro y la hora de firma, como pide su guía. La arma y firma pkijs con
 * WebCrypto de Node. Los atributos van en orden DER: la firma se calcula sobre ese orden.
 */
export async function signManifest(config: AppleWalletConfig, manifest: Uint8Array, now = new Date()): Promise<Uint8Array> {
  const engine = new pkijs.CryptoEngine({ name: "node", crypto: webcrypto as unknown as Crypto });
  const [signer, intermediate] = [config.certificate, config.intermediate].map((c) => pkijs.Certificate.fromBER(bytes(c.raw)));
  const key = await webcrypto.subtle.importKey("pkcs8", bytes(config.privateKey.export({ type: "pkcs8", format: "der" })), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const cms = new pkijs.SignedData({
    version: 1,
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: OID.data }),
    signerInfos: [new pkijs.SignerInfo({
      version: 1,
      sid: new pkijs.IssuerAndSerialNumber({ issuer: signer.issuer, serialNumber: signer.serialNumber }),
      signedAttrs: new pkijs.SignedAndUnsignedAttributes({
        type: 0,
        attributes: [
          new pkijs.Attribute({ type: OID.contentType, values: [new ObjectIdentifier({ value: OID.data })] }),
          new pkijs.Attribute({ type: OID.signingTime, values: [new UTCTime({ valueDate: now })] }),
          new pkijs.Attribute({ type: OID.messageDigest, values: [new OctetString({ valueHex: bytes(createHash("sha256").update(manifest).digest()) })] }),
        ],
      }),
    })],
    certificates: [signer, intermediate],
  });
  await cms.sign(key as unknown as CryptoKey, 0, "SHA-256", bytes(manifest), engine);
  return new Uint8Array(new pkijs.ContentInfo({ contentType: OID.signedData, content: cms.toSchema(true) }).toSchema().toBER(false));
}

export async function packPass(config: AppleWalletConfig, passJson: object, images: PassImages): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = { "pass.json": Buffer.from(JSON.stringify(passJson)), ...images };
  const manifest = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, createHash("sha1").update(data).digest("hex")]))));
  const all = { ...files, "manifest.json": manifest, signature: await signManifest(config, manifest) };
  // Los PNG ya vienen comprimidos.
  const zip: Zippable = Object.fromEntries(Object.entries(all).map(([name, data]) => [name, [bytes(data), { level: name.endsWith(".png") ? 0 : 6 }]]));
  return zipSync(zip);
}

export async function buildApplePass(config: AppleWalletConfig, content: ApplePassContent): Promise<Uint8Array> {
  const { business: b, card } = content;
  const stored = (path: string | null | undefined) => (path && config.supabaseUrl ? `${config.supabaseUrl}/storage/v1/object/public/business-logos/${path}` : null);
  const source: ImageSource = {
    ...colors(b), icon: parseStampIcon(b.stamp_icon), logoUrl: stored(b.logo_path), wideLogoUrl: stored(b.wide_logo_path), coverUrl: stored(b.cover_path),
    stamps: card.stamps_balance, required: card.stamps_required ?? 0,
  };
  return packPass(config, buildPassJson(config, content), await passImages(source));
}
