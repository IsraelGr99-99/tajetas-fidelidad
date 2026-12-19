import { afterEach, describe, expect, test, vi } from "vitest";

/**
 * H-20: el build de producción y el arranque del servidor fallan si se exige CAPTCHA
 * (`REQUIRE_CAPTCHA=true`) y no hay Site Key de Turnstile.
 */
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function loadNextConfig() {
  vi.resetModules();
  // Ruta como URL: next.config.mjs es JavaScript sin tipos (allowJs está desactivado).
  const url = new URL("../next.config.mjs", import.meta.url).href;
  return import(/* @vite-ignore */ url);
}

async function startServer() {
  vi.resetModules();
  const { register } = await import("../src/instrumentation");
  return register();
}

describe("next.config.mjs (build)", () => {
  test("REQUIRE_CAPTCHA=true sin Site Key detiene el build", async () => {
    vi.stubEnv("REQUIRE_CAPTCHA", "true");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    await expect(loadNextConfig()).rejects.toThrow(/NEXT_PUBLIC_TURNSTILE_SITE_KEY/);
  });

  test("un valor mal escrito detiene el build", async () => {
    vi.stubEnv("REQUIRE_CAPTCHA", "si");
    await expect(loadNextConfig()).rejects.toThrow(/true o false/);
  });

  test("sin exigirlo (desarrollo, e2e, CI) o con la Site Key, compila", async () => {
    vi.stubEnv("REQUIRE_CAPTCHA", "");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    await expect(loadNextConfig()).resolves.toBeDefined();
    vi.stubEnv("REQUIRE_CAPTCHA", "true");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "1x00000000000000000000AA");
    await expect(loadNextConfig()).resolves.toBeDefined();
  });
});

describe("instrumentation (arranque del servidor)", () => {
  test("REQUIRE_CAPTCHA=true sin Site Key impide arrancar", async () => {
    vi.stubEnv("REQUIRE_CAPTCHA", "true");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    await expect(startServer()).rejects.toThrow(/NEXT_PUBLIC_TURNSTILE_SITE_KEY/);
  });

  test("con la Site Key arranca", async () => {
    vi.stubEnv("REQUIRE_CAPTCHA", "true");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "1x00000000000000000000AA");
    await expect(startServer()).resolves.toBeUndefined();
  });
});
