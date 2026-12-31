import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiVersion } from "../../../node_modules/stripe/esm/apiVersion.js";
import { billingAppliesTo, billingConfigError, readBillingSetup, STRIPE_API_VERSION } from "./config";

/** Se arman al vuelo: el detector de secretos revisa el historial y una llave falsa escrita aquí lo activaría. */
const key = (kind: string, mode: string) => [kind, mode, "x".repeat(6)].join("_");
const whsec = ["whsec", "x"].join("_");
const env = (change: Record<string, string | undefined> = {}) => ({ STRIPE_MODE: "test", STRIPE_SECRET_KEY: key("sk", "test"), STRIPE_WEBHOOK_SECRET: whsec, STRIPE_PRICE_ID: "price_1", ...change });
const PRODUCTION = { NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://loyalty.example" };
const live = { STRIPE_MODE: "live", STRIPE_SECRET_KEY: key("rk", "live") };

afterEach(() => vi.unstubAllEnvs());

describe("configuración del cobro", () => {
  test("la versión de API es la que fija el paquete", () => expect(ApiVersion).toBe(STRIPE_API_VERSION));

  test("si falta algo queda apagado, sin impedir el arranque", () => {
    for (const name of ["STRIPE_MODE", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_ID"]) {
      expect(readBillingSetup(env({ [name]: " " }))).toEqual({ status: "off", reason: "missing" });
      expect(billingConfigError(env({ [name]: undefined }))).toBeNull();
    }
    expect(billingConfigError({})).toBeNull();
  });

  test("llaves mezcladas se rechazan en los dos sentidos, también con configuración a medias", () => {
    expect(billingConfigError(env({ STRIPE_SECRET_KEY: key("sk", "live") }))).toMatch(/mezcladas/);
    expect(billingConfigError(env({ STRIPE_MODE: "live", STRIPE_LIVE_AUTHORIZED: "true" }))).toMatch(/mezcladas/);
    expect(billingConfigError({ STRIPE_MODE: "test", STRIPE_SECRET_KEY: key("rk", "live") })).toMatch(/mezcladas/);
  });

  test("las llaves reales no cobran sin la autorización escrita", () => {
    expect(readBillingSetup(env(live))).toEqual({ status: "off", reason: "live_not_authorized" });
    expect(readBillingSetup(env({ ...live, STRIPE_LIVE_AUTHORIZED: "false" }))).toMatchObject({ status: "off" });
    expect(readBillingSetup(env({ ...live, STRIPE_LIVE_AUTHORIZED: "si" }))).toMatchObject({ status: "invalid" });
    expect(readBillingSetup(env({ ...live, ...PRODUCTION, STRIPE_LIVE_AUTHORIZED: "true" }))).toMatchObject({ status: "ready", config: { mode: "live", onlyBusinesses: null } });
  });

  test("el simulador: solo este equipo, nunca en producción ni con llaves reales, aunque falte lo demás", () => {
    const sim = { STRIPE_SIMULATOR_URL: "http://127.0.0.1:4000" };
    expect(readBillingSetup(env(sim))).toMatchObject({ status: "ready" });
    expect(billingConfigError({ ...PRODUCTION, ...sim })).toMatch(/producción/);
    // Aunque alguien defina CI o E2E en el hosting.
    for (const flag of ["CI", "E2E"]) expect(billingConfigError({ ...PRODUCTION, ...sim, [flag]: "true" })).toMatch(/NEXT_PUBLIC_APP_URL/);
    expect(billingConfigError(env({ ...live, ...sim, STRIPE_LIVE_AUTHORIZED: "true" }))).toMatch(/llaves reales/);
    for (const url of ["http://malo.test", "https://127.0.0.1", "http://127.0.0.1.malo.test", "x"]) expect(billingConfigError(env({ STRIPE_SIMULATOR_URL: url }))).not.toBeNull();
  });

  test("llaves de prueba en producción: solo los negocios anotados", () => {
    const setup = readBillingSetup(env({ ...PRODUCTION, STRIPE_TEST_BUSINESSES: "mi-prueba, otro" }));
    if (setup.status !== "ready") throw new Error(setup.status);
    expect(["mi-prueba", "otro", "cliente-real"].map((slug) => billingAppliesTo(setup.config, slug))).toEqual([true, true, false]);
  });

  test("valores mal copiados y secreto de cron corto; el mensaje nunca incluye el valor", () => {
    for (const change of [{ STRIPE_PRICE_ID: "prod_1" }, { STRIPE_PRICE_ID: "199" }, { STRIPE_ACCEPTED_PRICE_IDS: "price_1,x" }, { STRIPE_MODE: "real" }, { BILLING_CRON_SECRET: "corto" }])
      expect(billingConfigError(env(change))).not.toBeNull();
    const pasted = key("pk", "test");
    expect(billingConfigError(env({ STRIPE_SECRET_KEY: pasted }))).not.toContain(pasted);
  });

  test("el servidor no arranca con llaves mezcladas", async () => {
    vi.stubEnv("STRIPE_MODE", "live");
    vi.stubEnv("STRIPE_SECRET_KEY", key("sk", "test"));
    const { register } = await import("@/instrumentation");
    expect(() => register()).toThrow(/mezcladas/);
  });
});

test("el proxy de sesión no toca las rutas de Stripe, y solo esas", async () => {
  vi.doMock("server-only", () => ({}));
  const { config } = await import("@/proxy");
  const matcher = new RegExp(`^${config.matcher[0]}$`);
  expect(["/api/stripe/webhook", "/api/stripe/conciliar", "/api/stripe/otra", "/api/stripe/webhook/x", "/negocio/suscripcion/confirmacion"].map((p) => matcher.test(p))).toEqual([false, false, true, true, true]);
});
