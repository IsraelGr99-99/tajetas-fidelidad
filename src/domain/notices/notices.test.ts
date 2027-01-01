import { describe, expect, test } from "vitest";
import type { BillingConfig } from "@/domain/billing/config";
import { type NoticesConfig, noticeAudience, noticesConfigError, readNoticesSetup } from "./config";
import { NOTICE_KINDS, type TrialNotice, buildTrialEmail } from "./trial-email";

type Env = Record<string, string | undefined>;
const env = (extra: Env = {}): Env => ({ NEXT_PUBLIC_APP_URL: "https://loyalty.test", RESEND_API_KEY: "valor-de-prueba", EMAIL_FROM: "Loyalty <avisos@correo.test>", ...extra });

describe("a quién se le puede escribir", () => {
  const audience = (mine: string[] | null, paying: string[] | null) => noticeAudience({ onlyBusinesses: mine } as NoticesConfig, { status: "ready", config: { onlyBusinesses: paying && new Set(paying) } as BillingConfig });
  test("a nadie si no puede contratar; si hay dos listas, solo quien está en ambas", () => {
    expect(noticeAudience({ onlyBusinesses: null } as NoticesConfig, { status: "off", reason: "missing" })).toEqual([]);
    expect(audience(null, null)).toBeNull();
    expect(audience(["a"], null)).toEqual(["a"]);
    expect(audience(null, ["b"])).toEqual(["b"]);
    expect(audience(["a", "b"], ["b", "c"])).toEqual(["b"]);
    expect(audience(["a"], ["b"])).toEqual([]);
  });
});

describe("configuración de los avisos", () => {
  test("sin variables queda apagado; a medias o mal escrito también, y no impide arrancar", () => {
    expect(readNoticesSetup({})).toEqual({ status: "off" });
    for (const extra of [{ RESEND_API_KEY: "" }, { EMAIL_FROM: "" }, { RESEND_API_KEY: "con espacio" }, { EMAIL_FROM: "avisos" }, { EMAIL_FROM: "A <a@b.test>\nBcc: x@y.test" }, { EMAIL_REPLY_TO: "nadie" },
      // Un correo real nunca lleva un botón hacia este equipo.
      { NEXT_PUBLIC_APP_URL: "http://localhost:3000" }, { NEXT_PUBLIC_APP_URL: "http://loyalty.test" }, { NEXT_PUBLIC_APP_URL: undefined }]) {
      const s = readNoticesSetup(env(extra));
      expect([extra, s.status]).toEqual([extra, "incomplete"]);
      expect(JSON.stringify(s)).not.toContain("valor-de-prueba");
      expect(noticesConfigError(env(extra))).toBeNull();
    }
    expect(readNoticesSetup(env())).toMatchObject({ status: "ready", config: { apiUrl: "https://api.resend.com", simulated: false, onlyBusinesses: null } });
    expect(readNoticesSetup(env({ EMAIL_FROM: "avisos@correo.test", NOTICES_TEST_BUSINESSES: "uno, dos," }))).toMatchObject({ config: { onlyBusinesses: ["uno", "dos"] } });
  });

  test("el simulador solo existe en este equipo, y en producción impide arrancar", () => {
    const local = { NEXT_PUBLIC_APP_URL: "http://localhost:3335", EMAIL_SIMULATOR_URL: "http://127.0.0.1:4000" };
    expect(readNoticesSetup(env(local))).toMatchObject({ status: "ready", config: { simulated: true, apiUrl: "http://127.0.0.1:4000" } });
    expect(noticesConfigError({ ...local, NODE_ENV: "production" })).toMatch(/no puede existir en producción/);
    expect(noticesConfigError(env({ ...local, NEXT_PUBLIC_APP_URL: "https://loyalty.test", NODE_ENV: "production", CI: "true" }))).not.toBeNull();
    for (const url of ["https://127.0.0.1", "http://malo.test", "http://127.0.0.1.malo.test", "x"]) expect(noticesConfigError(env({ ...local, EMAIL_SIMULATOR_URL: url }))).not.toBeNull();
  });

  test("el secreto de la tarea es largo y distinto de los otros dos", () => {
    const a = "a".repeat(32);
    expect(noticesConfigError({ NOTICES_CRON_SECRET: "corto" })).toMatch(/32/);
    expect(noticesConfigError({ NOTICES_CRON_SECRET: a, BILLING_CRON_SECRET: a })).toMatch(/distinto/);
    expect(noticesConfigError({ NOTICES_CRON_SECRET: a, WALLET_CRON_SECRET: a })).toMatch(/distinto/);
    expect(noticesConfigError({ NOTICES_CRON_SECRET: a, WALLET_CRON_SECRET: "b".repeat(32) })).toBeNull();
  });
});

describe("contenido del correo", () => {
  // 05:30 UTC del 14 es todavía 13 de enero, 11:30 p. m., en México.
  const notice = (change: Partial<TrialNotice> = {}): TrialNotice => ({
    kind: "three_days", business_name: "Café Sol", trial_ends_at: "2027-01-14T05:30:00+00:00", redeem_from: "2027-01-21T05:30:00+00:00", closed_from: "2027-03-22T05:30:00+00:00", ...change,
  });
  const all = NOTICE_KINDS.map((kind) => buildTrialEmail(notice({ kind }), "https://loyalty.test"));

  test("dice la fecha de México y qué pasa después, en texto y en HTML", () => {
    const [three, one, ended, redeem] = all;
    expect(three.subject).toBe("La prueba gratis de Café Sol termina el 13 de enero");
    expect(one.subject).toBe(three.subject);
    expect(ended.subject).toBe("La prueba gratis de Café Sol terminó; todo sigue funcionando hasta el 20 de enero");
    expect(redeem.subject).toBe("Café Sol: desde el 20 de enero solo se podrán canjear recompensas");
    for (const m of all) {
      for (const part of [m.text, m.html]) {
        expect(part).toMatch(/(miércoles 13|miércoles 20) de enero de 2027, 11:30 p\.m\./);
        expect(part).toContain("canjear hasta el 21 de marzo de 2027 las recompensas que ya ganaron");
        expect(part).not.toContain("..");
        expect(part).toContain("se conservan");
        expect(part).toContain("Recibes este correo porque");
        expect(part).toContain("centro de México");
      }
    }
  });

  test("sin precio, sin alarma, sin imágenes ni rastreadores, y un solo enlace", () => {
    for (const m of all) {
      expect(`${m.subject} ${m.text}`).not.toMatch(/\$|\bMXN\b|\bpesos?\b|precio|\bcosto|descuento|oferta|urgente|último aviso|perder|!/i);
      expect(m.html).not.toMatch(/<img|<script|<link|<style|url\(|@import|<iframe|<form/i);
      expect([...m.html.matchAll(/(?:href|src|action)="([^"]*)"/g)].map((x) => x[1])).toEqual(["https://loyalty.test/negocio/suscripcion"]);
      expect(m.text.match(/https?:\/\/\S+/g)).toEqual(["https://loyalty.test/negocio/suscripcion"]);
    }
  });

  test("el nombre del negocio nunca se interpreta como HTML ni parte el asunto", () => {
    const m = buildTrialEmail(notice({ business_name: `<img src=x onerror="a('b')">&\r\nBcc: x\u202E` }), "https://loyalty.test");
    expect(m.html).not.toMatch(/<img/);
    expect(m.html).toContain("&#60;img src=x onerror=&#34;a(&#39;b&#39;)&#34;&#62;&#38; Bcc: x");
    expect(m.subject).not.toMatch(/[\r\n\u202E]/);
    expect([...buildTrialEmail(notice({ business_name: "ñ".repeat(120) }), "https://loyalty.test").subject].length).toBeLessThan(110);
  });

  test("el mismo aviso produce siempre el mismo correo", () => {
    expect(buildTrialEmail(notice(), "https://loyalty.test")).toEqual(all[0]);
  });
});
