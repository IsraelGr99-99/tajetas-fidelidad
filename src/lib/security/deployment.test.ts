import { describe, expect, test } from "vitest";
import { captchaConfigError, isStrictProduction, resolveClientIp } from "./deployment";

const headers = (values: Record<string, string>) => (name: string) => values[name] ?? null;
const prod = { NODE_ENV: "production" };

describe("producción estricta", () => {
  test("solo un build de producción fuera de CI y e2e", () => {
    expect(isStrictProduction(prod)).toBe(true);
    expect(isStrictProduction({ NODE_ENV: "development" })).toBe(false);
    expect(isStrictProduction({ ...prod, CI: "true" })).toBe(false);
    expect(isStrictProduction({ ...prod, CI: "1" })).toBe(false);
    expect(isStrictProduction({ ...prod, E2E: "true" })).toBe(false);
    expect(isStrictProduction({ ...prod, CI: "false", E2E: "0" })).toBe(true);
  });
});

describe("IP de confianza para el acceso del personal (H-19)", () => {
  test("en producción sin TRUSTED_IP_HEADER rechaza, aunque llegue la cabecera de Vercel", () => {
    expect(resolveClientIp(prod, headers({ "x-vercel-forwarded-for": "203.0.113.7" }))).toEqual({ ok: false, reason: "header_not_configured" });
  });

  test("en producción sin la cabecera rechaza en lugar de usar un cubo compartido", () => {
    const env = { ...prod, TRUSTED_IP_HEADER: "cf-connecting-ip" };
    expect(resolveClientIp(env, headers({}))).toEqual({ ok: false, reason: "ip_missing" });
    expect(resolveClientIp(env, headers({ "cf-connecting-ip": "no-es-ip<script>" }))).toEqual({ ok: false, reason: "ip_missing" });
  });

  test("usa solo la cabecera configurada (normalizada) y la primera IP de la lista", () => {
    const env = { ...prod, TRUSTED_IP_HEADER: " CF-Connecting-IP " };
    const h = headers({ "cf-connecting-ip": "203.0.113.7, 10.0.0.1", "x-forwarded-for": "198.51.100.1" });
    expect(resolveClientIp(env, h)).toEqual({ ok: true, ip: "203.0.113.7" });
    expect(resolveClientIp(env, headers({ "cf-connecting-ip": "2001:DB8::1" }))).toEqual({ ok: true, ip: "2001:db8::1" });
  });

  test("un nombre de cabecera inválido nunca se usa", () => {
    expect(resolveClientIp({ TRUSTED_IP_HEADER: "x-ip: 1" }, headers({}))).toEqual({ ok: false, reason: "header_invalid" });
    expect(resolveClientIp({ ...prod, TRUSTED_IP_HEADER: "x_ip" }, headers({}))).toEqual({ ok: false, reason: "header_invalid" });
  });

  test("desarrollo y e2e siguen funcionando sin proxy delante", () => {
    expect(resolveClientIp({ NODE_ENV: "development" }, headers({}))).toEqual({ ok: true, ip: "desconocido" });
    expect(resolveClientIp({ ...prod, E2E: "true" }, headers({}))).toEqual({ ok: true, ip: "desconocido" });
    expect(resolveClientIp({ ...prod, CI: "true" }, headers({ "x-vercel-forwarded-for": "203.0.113.9" }))).toEqual({ ok: true, ip: "203.0.113.9" });
  });
});

describe("CAPTCHA obligatorio en producción (H-20)", () => {
  test("REQUIRE_CAPTCHA=true sin Site Key es un error de despliegue", () => {
    expect(captchaConfigError({ REQUIRE_CAPTCHA: "true" })).toMatch(/NEXT_PUBLIC_TURNSTILE_SITE_KEY/);
    expect(captchaConfigError({ REQUIRE_CAPTCHA: "true", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "  " })).toMatch(/NEXT_PUBLIC_TURNSTILE_SITE_KEY/);
  });

  test("con la Site Key, o sin exigirlo (desarrollo, e2e, CI), no hay error", () => {
    expect(captchaConfigError({ REQUIRE_CAPTCHA: "true", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAAAAAAAAAAAAAAAAAAA" })).toBeNull();
    expect(captchaConfigError({})).toBeNull();
    expect(captchaConfigError({ REQUIRE_CAPTCHA: "false" })).toBeNull();
    expect(captchaConfigError({ REQUIRE_CAPTCHA: "" })).toBeNull();
  });

  test("un valor mal escrito no se toma como falso en silencio", () => {
    expect(captchaConfigError({ REQUIRE_CAPTCHA: "TRUE" })).toMatch(/true o false/);
    expect(captchaConfigError({ REQUIRE_CAPTCHA: "si" })).toMatch(/true o false/);
  });
});
