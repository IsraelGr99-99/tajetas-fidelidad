import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { type Aal, IDS, TestDb, idemKey, ticketHash } from "./harness";

/**
 * H-02 / ADR-032: owner y admin necesitan SIEMPRE una sesión aal2 con un factor
 * verificado para administrar (y para operar la barra). Manager y barista no cambian.
 */
let db: TestDb;
let customer: { userId: string; cardId: string };

beforeAll(async () => {
  db = await TestDb.create({ storage: true });
  customer = await db.createCustomer({ email: "mfa.cliente@correo.test" });
});
afterAll(async () => {
  await db?.close();
});

const rules = JSON.stringify({
  name: "Tarjeta de sellos",
  rewardDescription: "Una recompensa de cortesía",
  stampsRequired: 9,
  stampsPerPurchase: 1,
  rewardCap: { kind: "min_eligible_item_in_completing_ticket", maxCents: null },
  minSecondsBetweenEarns: 0,
  maxEarnsPerDay: 20,
});

let inviteSeq = 0;
/** RPC administrativas representativas. Devuelven el jsonb de cada una. */
async function adminCalls(userId: string, aal: Aal) {
  inviteSeq += 1;
  return {
    adjust_stamps: await db.rpc(userId, "adjust_stamps", [customer.cardId, 1, "Ajuste de prueba MFA", idemKey()], aal),
    publish_campaign_version: await db.rpc(userId, "publish_campaign_version", [IDS.campaign, rules, "Prueba de MFA"], aal),
    invite_staff: await db.rpc(userId, "invite_staff", [IDS.business, `mfa.${inviteSeq}@correo.test`, "Nueva", "barista", [IDS.branch]], aal),
    admin_find_customers: await db.rpc(userId, "admin_find_customers", [IDS.business, "mfa.cliente@correo.test"], aal),
    business_summary: await db.rpc(userId, "business_summary", [IDS.business], aal),
  };
}

function expectAllDenied(results: Record<string, Record<string, unknown>>) {
  for (const [fn, r] of Object.entries(results)) {
    expect({ fn, ok: r.ok }).toEqual({ fn, ok: false });
    // adjust_stamps y publish_campaign_version ocultan el objeto (not_found); el resto responde forbidden.
    expect({ fn, code: r.code }).toEqual({ fn, code: expect.stringMatching(/^(forbidden|not_found)$/) });
  }
}

describe.each(["owner", "admin"] as const)("%s sin aal2 no administra", (role) => {
  test("sin factor inscrito y sesión aal1: todas las RPC administrativas se rechazan", async () => {
    const staff = await db.createStaff(role, { mfa: false, branchAccess: false });
    expectAllDenied(await adminCalls(staff.userId, "aal1"));
  });

  test("sin factor inscrito, aun con un JWT que diga aal2: se rechazan", async () => {
    const staff = await db.createStaff(role, { mfa: false, branchAccess: false });
    expectAllDenied(await adminCalls(staff.userId, "aal2"));
  });

  test("con factor pero sesión aal1: se rechazan; con aal2: funcionan", async () => {
    const staff = await db.createStaff(role, { branchAccess: false });
    expectAllDenied(await adminCalls(staff.userId, "aal1"));

    const ok = await adminCalls(staff.userId, "aal2");
    for (const [fn, r] of Object.entries(ok)) expect({ fn, ok: r.ok }).toEqual({ fn, ok: true });
  });

  test("la barra y su catálogo también exigen aal2 para owner/admin", async () => {
    const staff = await db.createStaff(role, { branchAccess: false });
    const token = await db.scanToken(customer.userId, customer.cardId);
    expect((await db.rpc(staff.userId, "staff_claim_card", [IDS.branch, token, ticketHash()], "aal1")).ok).toBe(false);
    expect((await db.rpc(staff.userId, "staff_catalog", [IDS.business], "aal1")).ok).toBe(false);
    expect((await db.rpc(staff.userId, "staff_catalog", [IDS.business], "aal2")).ok).toBe(true);
    const token2 = await db.scanToken(customer.userId, customer.cardId);
    expect((await db.rpc(staff.userId, "staff_claim_card", [IDS.branch, token2, ticketHash()], "aal2")).ok).toBe(true);
  });

  test("RLS y Storage: sin aal2 no ve tablas de administración ni sube archivos", async () => {
    const staff = await db.createStaff(role, { mfa: false, branchAccess: false });
    // (Su propia fila de personal siempre la ve; las de sus compañeros no.)
    const others = "select id from public.staff_members where business_id = $1 and user_id <> $2";
    expect(await db.as(staff.userId, others, [IDS.business, staff.userId], "aal1")).toEqual([]);
    expect(await db.as(staff.userId, "select id from public.stock_items where business_id = $1", [IDS.business], "aal1")).toEqual([]);
    await expect(
      db.as(staff.userId, "insert into storage.objects (bucket_id, name) values ('business-logos', $1)", [`${IDS.business}/mfa.png`], "aal1"),
    ).rejects.toThrow(/row-level security/);

    await db.enrollMfa(staff.userId);
    expect((await db.as(staff.userId, others, [IDS.business, staff.userId], "aal2")).length).toBeGreaterThan(0);
    // Con aal2 tampoco: desde ADR-037 solo el servidor escribe imágenes.
    await expect(
      db.as(staff.userId, "insert into storage.objects (bucket_id, name) values ('business-logos', $1)", [`${IDS.business}/mfa.png`], "aal2"),
    ).rejects.toThrow(/row-level security/);
  });

  test("get_staff_context indica si falta inscribir el factor o solo confirmar el código", async () => {
    const staff = await db.createStaff(role, { mfa: false, branchAccess: false });
    type M = { mfa_pending: boolean; mfa_enrolled: boolean };
    const first = (r: Record<string, unknown>) => (r.memberships as M[])[0];

    expect(first(await db.rpc(staff.userId, "get_staff_context", [], "aal1"))).toMatchObject({ mfa_pending: true, mfa_enrolled: false });
    await db.enrollMfa(staff.userId);
    expect(first(await db.rpc(staff.userId, "get_staff_context", [], "aal1"))).toMatchObject({ mfa_pending: true, mfa_enrolled: true });
    expect(first(await db.rpc(staff.userId, "get_staff_context", [], "aal2"))).toMatchObject({ mfa_pending: false, mfa_enrolled: true });
  });
});

describe("manager y barista no cambian (ADR-018/N2)", () => {
  test("barista sin factor opera la barra y lee su catálogo con aal1", async () => {
    const barista = await db.createStaff("barista");
    const token = await db.scanToken(customer.userId, customer.cardId);
    expect((await db.rpc(barista.userId, "staff_claim_card", [IDS.branch, token, ticketHash()], "aal1")).ok).toBe(true);
    expect((await db.rpc(barista.userId, "staff_catalog", [IDS.business], "aal1")).ok).toBe(true);
    const ctx = await db.rpc(barista.userId, "get_staff_context", [], "aal1");
    expect((ctx.memberships as { mfa_pending: boolean; mfa_enrolled: boolean }[])[0]).toMatchObject({ mfa_pending: false, mfa_enrolled: false });
  });

  test("manager sin factor ve los movimientos de su sucursal con aal1 y sigue sin poder administrar", async () => {
    const manager = await db.createStaff("manager");
    expect((await db.rpc(manager.userId, "list_ledger", [IDS.business, IDS.branch, 10, null], "aal1")).ok).toBe(true);
    expect(await db.rpc(manager.userId, "business_summary", [IDS.business], "aal2")).toMatchObject({ code: "forbidden" });
  });
});
