import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb, idemKey, randomHash } from "./harness";

/** Regresiones de la auditoría de seguridad independiente (ver docs/seguridad.md). */
let db: TestDb;

beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db?.close();
});

describe("M1: el personal no se acredita a sí mismo", () => {
  test("un barista inscrito como cliente no puede apartar, acreditar ni canjear su tarjeta", async () => {
    const barista = await db.createStaff("barista");
    const r = await db.rpc(barista.userId, "enroll_customer", ["negocio-ejemplo", "Yo", "2026-10-23"]);
    expect(r.ok).toBe(true);
    const cardId = r.card_id as string;

    const token = await db.scanToken(barista.userId, cardId);
    expect(await db.rpc(barista.userId, "staff_claim_card", [IDS.branch, token, randomHash()])).toMatchObject({ code: "self_service_forbidden" });
    // Sin apartado tampoco hay sello: `add_stamp` no acepta el QR directo.
    const token2 = await db.scanToken(barista.userId, cardId);
    expect(await db.rpc(barista.userId, "add_stamp", [IDS.branch, token2, 1, idemKey()])).toMatchObject({ code: "token_invalid" });

    // Un compañero sí puede atenderlo (queda auditado con su nombre).
    const coworker = await db.createStaff("barista");
    expect((await db.stamp(coworker.userId, { userId: barista.userId, cardId })).ok).toBe(true);
  });
});

describe("M2: la baja del cliente actualiza la versión de la tarjeta (para el pase de Wallet)", () => {
  test("version sube al eliminar los datos", async () => {
    const c = await db.createCustomer();
    const [before] = await db.admin<{ version: number }>("select version from public.loyalty_cards where id = $1", [c.cardId]);
    await db.rpc(c.userId, "delete_my_customer_data", ["negocio-ejemplo", "privacidad"]);
    const [after] = await db.admin<{ version: number }>("select version from public.loyalty_cards where id = $1", [c.cardId]);
    expect(Number(after.version)).toBe(Number(before.version) + 1);
    const [{ r: snap }] = await db.service<{ r: Record<string, unknown> }>("select public.wallet_card_snapshot($1) as r", [c.cardId]);
    expect(snap).toMatchObject({ customer_active: false, display_name: null });
  });
});

describe("M4: MFA para owner/admin", () => {
  test("administrar exige sesión aal2 con factor verificado, también sin factor previo (H-02, ADR-032)", async () => {
    const owner = await db.createStaff("owner", { branchAccess: false, mfa: false });
    expect(await db.rpc(owner.userId, "business_summary", [IDS.business], "aal1")).toMatchObject({ code: "forbidden" });

    await db.enrollMfa(owner.userId);
    expect(await db.rpc(owner.userId, "business_summary", [IDS.business], "aal1")).toMatchObject({ code: "forbidden" });
    expect((await db.rpc(owner.userId, "business_summary", [IDS.business], "aal2")).ok).toBe(true);

    // El contexto avisa a la UI que falta el segundo paso.
    const ctx = await db.rpc(owner.userId, "get_staff_context", [], "aal1");
    expect((ctx.memberships as { mfa_pending: boolean }[])[0].mfa_pending).toBe(true);
    const ctx2 = await db.rpc(owner.userId, "get_staff_context", [], "aal2");
    expect((ctx2.memberships as { mfa_pending: boolean }[])[0].mfa_pending).toBe(false);
  });

  test("un barista con MFA no necesita aal2 para la barra", async () => {
    const barista = await db.createStaff("barista");
    await db.admin("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [barista.userId]);
    const c = await db.createCustomer();
    const token = await db.scanToken(c.userId, c.cardId);
    expect((await db.rpc(barista.userId, "staff_claim_card", [IDS.branch, token, randomHash()], "aal1")).ok).toBe(true);
  });
});

describe("B1: rechazos de usuarios ajenos no van a la bitácora de la empresa", () => {
  test("se registran sin empresa y con límite por usuario", async () => {
    const intruder = await db.createUser({ email: `i-${randomUUID().slice(0, 6)}@correo.test` });
    for (let i = 0; i < 70; i++) await db.rpc(intruder, "upsert_branch", [IDS.business, null, "hack", "Hack", null, true]);
    const rows = await db.admin<{ business_id: string | null }>("select business_id from public.audit_log where actor_user_id = $1", [intruder]);
    expect(rows.every((r) => r.business_id === null)).toBe(true);
    expect(rows.length).toBeLessThanOrEqual(60);
  });
});

describe("B4: un cambio de regla no emite recompensas en masa", () => {
  test("como máximo una recompensa por evento", async () => {
    const owner = await db.createStaff("owner", { branchAccess: false });
    const c = await db.createCustomer();
    const r = await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 20, "Migración de tarjeta física", idemKey()]);
    expect(r).toMatchObject({ ok: true, rewards_issued: 1, rewards_balance: 1, stamps_balance: 11 });
  });
});

describe("B5: la sucursal demo no se activa", () => {
  test("upsert_branch rechaza activar una sucursal demo", async () => {
    const owner = await db.createStaff("owner", { branchAccess: false });
    const [demo] = await db.admin<{ id: string }>(
      "insert into public.branches (business_id, slug, name, active, is_demo) values ($1, 'angelopolis-demo', 'Angelópolis (DEMO)', false, true) returning id",
      [IDS.business],
    );
    expect(await db.rpc(owner.userId, "upsert_branch", [IDS.business, demo.id, "x", "Angelópolis (DEMO)", null, true])).toMatchObject({
      code: "demo_branch_locked",
    });
  });
});

describe("B8: revertir un descuento manual puede completar el ciclo", () => {
  test("emite la recompensa al revertir", async () => {
    const owner = await db.createStaff("owner", { branchAccess: false });
    const c = await db.createCustomer();
    await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 8, "Saldo inicial de prueba", idemKey()]);
    const down = await db.rpc(owner.userId, "adjust_stamps", [c.cardId, -3, "Corrección equivocada", idemKey()]);
    await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 4, "Nuevos sellos", idemKey()]); // 9 → emite 1
    const before = await db.card(c.cardId);
    const r = await db.rpc(owner.userId, "reverse_ledger_event", [down.event_id, "La corrección fue un error", idemKey(), "voided"]);
    expect(r.ok).toBe(true);
    const after = await db.card(c.cardId);
    expect(after.rewards_balance).toBe(before.rewards_balance + (before.stamps_balance + 3 >= 9 ? 1 : 0));
    expect(after.consistent).toBe(true);
  });
});

describe("I2/I3: lectura acotada de campañas y tarjetas", () => {
  test("otra empresa no lee campañas; un gerente no lee todas las tarjetas", async () => {
    const [{ id: other }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name) values ('ajena', 'Ajena') returning id");
    const outsider = await db.createStaff("owner", { businessId: other, branchAccess: false });
    expect(await db.as(outsider.userId, "select id from public.campaign_versions where business_id = $1", [IDS.business])).toEqual([]);
    const manager = await db.createStaff("manager");
    await db.createCustomer();
    expect(await db.as(manager.userId, "select id from public.loyalty_cards")).toEqual([]);
    const customer = await db.createCustomer();
    expect((await db.as(customer.userId, "select id from public.campaign_versions")).length).toBeGreaterThan(0);
  });
});

describe("I5: inventario de funciones ejecutables", () => {
  test("anon solo lee un negocio por enlace (ADR-039) y si el registro está abierto (ADR-043)", async () => {
    const rows = await db.admin<{ name: string }>(`
      select n.nspname || '.' || p.proname as name
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(rows).toEqual([{ name: "public.get_public_business" }, { name: "public.get_signup_status" }]);
  });

  test("authenticated solo ejecuta la lista permitida", async () => {
    const allowed = new Set([
      "public.enroll_customer", "public.get_my_card", "public.issue_scan_token", "public.add_stamp", "public.redeem_reward",
      "public.reverse_ledger_event", "public.adjust_stamps", "public.publish_campaign_version", "public.get_staff_context",
      "public.list_ledger", "public.business_summary", "public.upsert_branch", "public.invite_staff",
      "public.revoke_staff_invitation", "public.claim_staff_invitations", "public.update_staff_member", "public.list_staff",
      "public.admin_find_customers", "public.delete_my_customer_data", "public.staff_claim_card", "public.staff_release_hold",
      "public.my_card_status",
      "public.set_my_birthday_offer", "public.get_my_birthday_offer", "public.enroll_customer_with_birthday",
      "public.get_my_account_status", "public.disable_my_customer_account", "public.reactivate_my_customer_account",
      "public.set_business_card_theme", "public.set_business_card_design", "public.set_business_brand",
      // ADR-038: comprueban dentro `private.is_platform_admin()` (tabla + aal2 + factor).
      "public.get_platform_context", "public.platform_home", "public.platform_search_businesses", "public.platform_service_status", "public.platform_trial_notices_status", "public.platform_audit_log", "public.platform_list_businesses", "public.platform_get_business", "public.platform_create_business",
      "public.platform_reissue_owner_invitation", "public.platform_revoke_owner_invitation", "public.platform_set_enrollment",
      "public.platform_change_slug", "public.platform_clear_demo", "public.platform_set_subscription", "public.platform_set_signups",
      // ADR-043: el alta exige registro abierto, correo confirmado y aal2; abrir el registro de clientes, ser dueño.
      "public.get_signup_status", "public.signup_create_business", "public.set_customer_enrollment",
      // ADR-044: las del dueño exigen rol y aal2; la elegibilidad solo habla de la cuenta que pregunta.
      "public.get_billing_status", "public.authorize_billing", "public.accept_platform_terms", "public.set_business_privacy", "public.get_my_signup_eligibility",
      "public.platform_billing_overview", "public.platform_authorize_billing_sync", "public.platform_resolve_billing_notice",
      // ADR-045: panel (administrador con aal2) y clientes que cumplen años (administración con aal2).
      "public.platform_list_business_access", "public.platform_authorize_mfa_reset", "public.list_birthday_customers",
      "private.staff_role_in", "private.has_role", "private.can_operate_branch", "private.owns_card",
      // ADR-039: lectura pública por enlace y conjuntos que usan las políticas RLS.
      "public.get_public_business",
      "private.staff_business_ids", "private.operable_branch_ids", "private.customer_business_ids", "private.active_customer_ids",
    ]);
    const rows = await db.admin<{ name: string }>(`
      select distinct n.nspname || '.' || p.proname as name
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and has_function_privilege('authenticated', p.oid, 'execute')`);
    // En ambos sentidos: nada de más ejecutable y nada en la lista que ya no exista.
    expect(rows.map((r) => r.name).sort()).toEqual([...allowed].sort());
  });
});

describe("Retención de datos temporales", () => {
  test("cleanup_ephemeral borra códigos caducados hace más de 24 h y conserva los vigentes", async () => {
    const c = await db.createCustomer();
    const fresh = await db.scanToken(c.userId, c.cardId);
    const old = await db.scanToken(c.userId, c.cardId);
    await db.admin(
      "update public.scan_tokens set created_at = now() - interval '3 days', expires_at = now() - interval '3 days' + interval '2 minutes' where token_hash = $1",
      [old],
    );
    const [{ r }] = await db.admin<{ r: { scan_tokens: number } }>("select private.cleanup_ephemeral() as r");
    expect(r.scan_tokens).toBeGreaterThanOrEqual(1);
    expect(await db.admin("select 1 from public.scan_tokens where token_hash = $1", [old])).toEqual([]);
    expect((await db.admin("select 1 from public.scan_tokens where token_hash = $1", [fresh])).length).toBe(1);
  });
});

describe("Re-revisión", () => {
  test("N2 (revisado en ADR-032): un owner con sesión aal1 ya no opera la barra ni administra", async () => {
    const owner = await db.createStaff("owner", { branchAccess: false });
    const c = await db.createCustomer();
    const token = await db.scanToken(c.userId, c.cardId);
    expect(await db.rpc(owner.userId, "staff_claim_card", [IDS.branch, token, randomHash()], "aal1")).toMatchObject({ ok: false });
    expect(await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 1, "Ajuste sin segundo paso", idemKey()], "aal1")).toMatchObject({ code: "not_found" });
    const token2 = await db.scanToken(c.userId, c.cardId);
    expect((await db.rpc(owner.userId, "staff_claim_card", [IDS.branch, token2, randomHash()], "aal2")).ok).toBe(true);
  });
});
