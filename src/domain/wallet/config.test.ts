import { describe, expect, test } from "vitest";
import { readWalletSetup, renderKey, walletAppliesTo, walletConfigError } from "./config";
import { isAppleMobile } from "./device";

const account = (extra: object = {}) => Buffer.from(JSON.stringify({ client_email: "a@b.test", private_key: "PRIVATE KEY (prueba)", ...extra })).toString("base64");
const env = (extra: Record<string, string | undefined> = {}): Record<string, string | undefined> => ({ NEXT_PUBLIC_APP_URL: "https://loyalty.test", GOOGLE_WALLET_ISSUER_ID: "3388000000", GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64: account(), ...extra });
const ready = (e: Record<string, string | undefined>) => {
  const s = readWalletSetup(e);
  if (s.status !== "ready") throw new Error(s.status);
  return s.config;
};

describe("configuración de Google Wallet", () => {
  test("sin datos queda apagado; con datos a medias o mal escritos también, y nunca impide arrancar", () => {
    expect(readWalletSetup({})).toEqual({ status: "off" });
    for (const extra of [{ GOOGLE_WALLET_ISSUER_ID: "" }, { GOOGLE_WALLET_ISSUER_ID: "abc" }, { GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64: "x" },
      { GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64: account({ private_key: "nada" }) }, { GOOGLE_WALLET_MODE: "real" }]) {
      expect(readWalletSetup(env(extra)).status).toBe("incomplete");
      expect(walletConfigError(env(extra))).toBeNull();
    }
  });

  test("el simulador solo existe en este equipo, y en producción impide arrancar", () => {
    const local = { NEXT_PUBLIC_APP_URL: "http://localhost:3335", GOOGLE_WALLET_SIMULATOR_URL: "http://127.0.0.1:4000" };
    expect(ready(env(local))).toMatchObject({ simulated: true, tokenUrl: "http://127.0.0.1:4000/token", apiUrl: "http://127.0.0.1:4000/walletobjects/v1" });
    expect(walletConfigError({ ...env(local), NODE_ENV: "production" })).toMatch(/no puede existir en producción/);
    // También sin el resto de la configuración.
    expect(walletConfigError({ ...local, NODE_ENV: "production" })).not.toBeNull();
    // CI definida por error en el hosting no lo deja pasar en un sitio público.
    expect(walletConfigError({ ...env({ ...local, NEXT_PUBLIC_APP_URL: "https://loyalty.test" }), NODE_ENV: "production", CI: "true" })).not.toBeNull();
    for (const url of ["https://127.0.0.1", "http://malo.test", "http://127.0.0.1.malo.test", "x"]) expect(walletConfigError(env({ ...local, GOOGLE_WALLET_SIMULATOR_URL: url }))).not.toBeNull();
  });

  test("las direcciones de Google son fijas aunque el archivo diga otra cosa", () => {
    expect(ready(env({ GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64: account({ token_uri: "https://malo.test/token" }) }))).toMatchObject({
      tokenUrl: "https://oauth2.googleapis.com/token", apiUrl: "https://walletobjects.googleapis.com/walletobjects/v1", saveUrl: "https://pay.google.com/gp/v/save/", simulated: false,
    });
  });

  test("en producción y en modo de prueba solo lo ofrecen los negocios anotados", () => {
    const demo = ready(env({ NODE_ENV: "production", GOOGLE_WALLET_TEST_BUSINESSES: "cafe-uno, otro" }));
    expect([walletAppliesTo(demo, "cafe-uno"), walletAppliesTo(demo, "tercero")]).toEqual([true, false]);
    expect(walletAppliesTo(ready(env({ NODE_ENV: "production" })), "cafe-uno")).toBe(false);
    expect(walletAppliesTo(ready(env({ NODE_ENV: "production", GOOGLE_WALLET_MODE: "public" })), "tercero")).toBe(true);
  });

  test("el secreto de la tarea es largo y distinto al del cobro", () => {
    const a = "a".repeat(32);
    expect(walletConfigError({ WALLET_CRON_SECRET: "corto" })).toMatch(/32/);
    expect(walletConfigError({ WALLET_CRON_SECRET: a, BILLING_CRON_SECRET: a })).toMatch(/distinto/);
    expect(walletConfigError({ WALLET_CRON_SECRET: a, BILLING_CRON_SECRET: "b".repeat(32) })).toBeNull();
  });

  test("cambiar de dominio o de logotipo por omisión obliga a reenviar las clases", () => {
    expect(renderKey(ready(env()))).not.toBe(renderKey(ready(env({ NEXT_PUBLIC_APP_URL: "https://otro.test" }))));
  });
});

test("iPhone y iPad, incluido el que se presenta como Mac", () => {
  expect(isAppleMobile("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)")).toBe(true);
  expect(isAppleMobile("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe(true);
  expect(isAppleMobile("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe(false);
  expect(isAppleMobile("Mozilla/5.0 (Linux; Android 15; Pixel 7)", 5)).toBe(false);
  expect(isAppleMobile(null)).toBe(false);
});
