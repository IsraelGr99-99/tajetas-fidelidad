import { describe, expect, test } from "vitest";
import { myCardSchema } from "@/domain/customer/card";
import { membershipSchema } from "@/domain/staff/permissions";
import { type Subscription, customerNotice, daysLeft, ownerNotice, staffNotice, subscriptionSchema } from "./subscription";

const NOW = Date.parse("2027-01-10T18:00:00Z");
const iso = (days: number) => new Date(NOW + days * 86_400_000).toISOString();
const sub = (change: Partial<Subscription>): Subscription => ({
  state: "active", access: "full", trial_ends_at: null, current_period_end: null, grace_from: null, redeem_from: null, closed_from: null, ...change,
});
const trial = (days: number, change: Partial<Subscription>) => sub({ trial_ends_at: iso(days), grace_from: iso(days), redeem_from: iso(days + 7), closed_from: iso(days + 67), ...change });

test("los días que faltan se redondean hacia arriba y nunca son cero", () => {
  expect(daysLeft(iso(14), NOW)).toBe(14);
  expect(daysLeft(iso(1.2), NOW)).toBe(2);
  expect(daysLeft(iso(0.01), NOW)).toBe(1);
  expect(daysLeft(iso(-1), NOW)).toBe(1);
});

describe("aviso del dueño", () => {
  test("activa y cortesía: nada que avisar", () => {
    expect(ownerNotice(sub({}), NOW)).toBeNull();
    expect(ownerNotice(sub({ state: "courtesy" }), NOW)).toBeNull();
  });
  test("prueba: días y fecha", () => {
    expect(ownerNotice(trial(3, { state: "trial" }), NOW)).toMatchObject({ tone: "info", title: "Te quedan 3 días de prueba", detail: expect.stringContaining("13 ene 2027") });
    expect(ownerNotice(trial(0.5, { state: "trial" }), NOW)?.title).toBe("Te queda 1 día de prueba");
  });
  test("gracia: distingue fin de prueba y pago vencido, y dice hasta cuándo", () => {
    expect(ownerNotice(trial(-1, { state: "grace", access: "grace" }), NOW)).toMatchObject({ tone: "warn", title: expect.stringContaining("prueba terminó"), detail: expect.stringContaining("16 ene 2027") });
    expect(ownerNotice(sub({ state: "grace", access: "grace", grace_from: iso(-1), redeem_from: iso(6) }), NOW)?.title).toContain("pago está vencido");
  });
  test("solo canje, suspendida y cerrada", () => {
    expect(ownerNotice(trial(-8, { state: "redeem_only", access: "redeem_only" }), NOW)?.detail).toMatch(/hasta el 10 mar 2027, 12:00 p\.m\.$/);
    expect(ownerNotice(sub({ state: "suspended", access: "redeem_only", closed_from: iso(60) }), NOW)?.title).toContain("suspendió");
    expect(ownerNotice(sub({ state: "closed", access: "closed" }), NOW)?.detail).toContain("se conservan");
  });
  test("cancelación programada", () => expect(ownerNotice(sub({ state: "cancel_scheduled", redeem_from: iso(10) }), NOW)?.detail).toContain("20 ene 2027"));
});

test("ni el personal ni el cliente leen asuntos de pago; durante la gracia no ven nada", () => {
  expect(staffNotice("full")).toBeNull();
  expect(staffNotice("grace")).toBeNull();
  expect(customerNotice("open", 2)).toBeNull();
  const texts = [staffNotice("redeem_only"), staffNotice("closed"), customerNotice("redeem_only", 0), customerNotice("redeem_only", 2), customerNotice("closed", 2)].map((n) => JSON.stringify(n));
  for (const text of texts) {
    expect(text).not.toBe("null");
    expect(text).not.toMatch(/pag[ao]|suscripci|cobr|venci|prueba|deb[ei]/i);
  }
  expect(texts[3]).toContain("Puedes canjear lo que ya ganaste");
  expect(texts[2]).not.toContain("canjear");
});

test("con la base sin migrar, consola y tarjeta siguen funcionando con acceso completo", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  expect(membershipSchema.parse({ staff_member_id: id, display_name: "Ana", role: "owner", business_id: id, business_slug: "a", business_name: "A", is_demo: false, branches: [] }))
    .toMatchObject({ access: "full", subscription: null });
  expect(myCardSchema.parse({
    ok: true, card: { id, public_serial: "s", stamps_balance: 0, rewards_balance: 0 }, customer: { display_name: null, contact_channel: "email", contact_masked: null }, campaign: null, history: [],
  })).toMatchObject({ program: "open" });
  expect(subscriptionSchema.safeParse({ ...sub({}), access: "otro" }).success).toBe(false);
});
