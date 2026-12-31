import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { type Aal, IDS, type Json, TestDb, sha256 } from "./harness";

/**
 * ADR-038: el administrador de plataforma da de alta y pone en marcha negocios sin ser
 * parte de ellos. Todo exige estar en `private.platform_admins`, activo, `aal2` y factor.
 */
let db: TestDb;
let admin: string;

beforeAll(async () => {
  db = await TestDb.create();
  admin = await platformAdmin();
});
afterAll(async () => { await db?.close(); });
// Cada prueba empieza con su propio cupo; el límite se prueba al final del archivo.
beforeEach(async () => { await db.admin("delete from private.rate_limit_hits"); });

async function platformAdmin(opts: { mfa?: boolean; active?: boolean; email?: string } = {}) {
  const id = await db.createUser({ email: opts.email ?? `plataforma-${randomUUID().slice(0, 8)}@iautomexa.test` });
  await db.admin("insert into private.platform_admins (user_id, active) values ($1, $2)", [id, opts.active ?? true]);
  if (opts.mfa ?? true) await db.enrollMfa(id);
  return id;
}

const slug = () => `negocio-${randomUUID().slice(0, 8)}`;
const mail = () => `duena-${randomUUID().slice(0, 8)}@correo.test`;
type New = Partial<{ name: string; slug: string; branch: string; stamps: number | null; reward: string; owner: string; email: string }>;
const newArgs = (v: New = {}) => {
  const d = { name: "Estudio Norte", slug: slug(), branch: "Centro", stamps: 8, reward: "Un corte de cortesía", owner: "Lucía Dueña", email: mail(), ...v };
  return [d.name, d.slug, d.branch, d.stamps, d.reward, d.owner, d.email];
};
async function newBusiness(v: New = {}) {
  const r = await db.rpc(admin, "platform_create_business", newArgs(v));
  expect(r).toMatchObject({ ok: true });
  return r.business_id as string;
}
const view = async (id: string) => (await db.rpc(admin, "platform_get_business", [id])).business as Json;
const audits = (action: string, id: string) =>
  db.admin<{ actor_user_id: string; outcome: string; details: Json }>(
    "select actor_user_id, outcome, details from public.audit_log where action = $1 and entity_id = $2 order by id", [action, id]);
async function completePrivacy(id: string) {
  await db.admin("update public.businesses set privacy_responsible = 'Norte SA', privacy_address = 'Calle 1', privacy_email = 'datos@norte.test' where id = $1", [id]);
}
async function acceptAsOwner(email: string) {
  const userId = await db.createUser({ email });
  expect(await db.rpc(userId, "claim_staff_invitations", [])).toEqual({ ok: true, claimed: 1 });
  await db.enrollMfa(userId);
  return userId;
}

/** Todas las RPC del panel, contra un negocio que sí existe. */
const calls = (id: string): [string, unknown[]][] => [
  ["platform_list_businesses", [null, 20, 0]],
  ["platform_get_business", [id]],
  ["platform_create_business", newArgs()],
  ["platform_reissue_owner_invitation", [id, "Otra", mail()]],
  ["platform_revoke_owner_invitation", [id]],
  ["platform_set_enrollment", [id, true, true]],
  ["platform_change_slug", [id, slug()]],
  ["platform_clear_demo", [id]],
  ["platform_set_subscription", [id, "suspend", "Motivo de prueba", 1]],
  ["platform_list_business_access", [id]],
  ["platform_authorize_mfa_reset", [id, randomUUID(), "Motivo de prueba", true]],
];
const snapshot = async () => (await db.admin<{ s: string }>(`select md5(
  (select coalesce(string_agg(b::text, '|' order by b.id), '') from public.businesses b) ||
  (select coalesce(string_agg(s::text, '|' order by s.business_id), '') from private.subscriptions s) ||
  (select coalesce(string_agg(i::text, '|' order by i.id), '') from public.staff_invitations i)) as s`))[0].s;

describe("quién puede usar el panel", () => {
  test("nadie más: usuario normal, owner con aal2, administrador en aal1, sin factor o inactivo", async () => {
    const id = await newBusiness();
    await completePrivacy(id);
    const before = await snapshot();
    const people: [string, string, Aal, string][] = [
      ["usuario normal", await db.createUser({ email: mail() }), "aal2", "forbidden"],
      ["cliente", (await db.createCustomer()).userId, "aal2", "forbidden"],
      ["owner con aal2", (await db.createStaff("owner")).userId, "aal2", "forbidden"],
      ["admin de negocio con aal2", (await db.createStaff("admin")).userId, "aal2", "forbidden"],
      ["administrador en aal1", await platformAdmin(), "aal1", "mfa_required"],
      ["administrador sin factor y JWT aal2", await platformAdmin({ mfa: false }), "aal2", "mfa_required"],
      ["administrador inactivo", await platformAdmin({ active: false }), "aal2", "forbidden"],
    ];
    for (const [who, userId, aal, code] of people) {
      for (const [fn, args] of calls(id)) expect({ who, fn, r: await db.rpc(userId, fn, args, aal) }).toEqual({ who, fn, r: { ok: false, code } });
    }
    for (const [fn, args] of calls(id)) await expect(db.rpc(null, fn, args)).rejects.toThrow(/permission denied/);
    expect(await snapshot()).toBe(before);
    const denied = await db.admin("select 1 from public.audit_log where actor_user_id = $1 and action like 'platform.%' and outcome = 'denied'", [people[0][1]]);
    expect(denied).toHaveLength(calls(id).length);
  });

  test("get_platform_context distingue administrador, segundo paso pendiente y factor sin inscribir", async () => {
    const ctx = (user: string, aal: Aal) => db.rpc(user, "get_platform_context", [], aal);
    const none = { ok: true, is_admin: false, mfa_pending: false, mfa_enrolled: false };
    expect(await ctx((await db.createStaff("owner")).userId, "aal2")).toEqual(none);
    expect(await ctx(await platformAdmin({ active: false }), "aal2")).toEqual(none);
    expect(await ctx(await platformAdmin({ mfa: false }), "aal1")).toEqual({ ok: true, is_admin: true, mfa_pending: true, mfa_enrolled: false });
    expect(await ctx(admin, "aal1")).toEqual({ ok: true, is_admin: true, mfa_pending: true, mfa_enrolled: true });
    expect(await ctx(admin, "aal2")).toEqual({ ok: true, is_admin: true, mfa_pending: false, mfa_enrolled: true });
    await expect(db.rpc(null, "get_platform_context", [])).rejects.toThrow(/permission denied/);
  });

  test("ni user_metadata en el JWT ni el correo conceden el permiso", async () => {
    const userId = await db.createUser({ email: "admin@iautomexa.com" });
    await db.enrollMfa(userId);
    const claims = JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", user_metadata: { platform_admin: true }, app_metadata: { platform_admin: true } });
    await db.pg.query("select set_config('request.jwt.claims', $1, false)", [claims]);
    await db.pg.exec("set role authenticated");
    const { rows } = await db.pg.query<{ r: Json }>("select public.platform_list_businesses(null, 20, 0) as r");
    await db.pg.exec("reset role");
    expect(rows[0].r).toEqual({ ok: false, code: "forbidden" });
  });

  test("la tabla de administradores no se lee ni se escribe desde ningún rol de la API", async () => {
    const statements = [
      "select * from private.platform_admins",
      `insert into private.platform_admins (user_id) values ('${admin}')`,
      "update private.platform_admins set active = true",
      "delete from private.platform_admins",
    ];
    for (const sql of statements) {
      await expect(db.as(null, sql)).rejects.toThrow(/permission denied/);
      await expect(db.as(admin, sql, [], "aal2")).rejects.toThrow(/permission denied/);
      await expect(db.service(sql)).rejects.toThrow(/permission denied/);
    }
    await expect(db.as(admin, "select private.is_platform_admin()", [], "aal2")).rejects.toThrow(/permission denied/);
  });

  test("nombrar y desactivar a un administrador queda en la auditoría", async () => {
    const id = await platformAdmin();
    await db.admin("update private.platform_admins set active = false where user_id = $1", [id]);
    expect((await audits("platform.admin_change", id)).map((a) => a.details)).toEqual([{ op: "insert", active: true }, { op: "update", active: false }]);
  });

  test("el código por correo también se envía a un administrador activo sin membresías", async () => {
    const ask = async (email: string) => (await db.service<{ r: Json }>("select public.request_staff_login_code($1, $2) as r", [email, sha256(email)]))[0].r;
    await platformAdmin({ email: "israel@plataforma.test" });
    await platformAdmin({ email: "baja@plataforma.test", active: false });
    expect(await ask("Israel@plataforma.test")).toEqual({ ok: true, eligible: true });
    expect(await ask("baja@plataforma.test")).toEqual({ ok: true, eligible: false });
  });
});

describe("aislamiento: ve conteos, nunca datos de clientes", () => {
  test("no es miembro ni lee clientes, tarjetas, movimientos, personal o auditoría", async () => {
    const customer = await db.createCustomer({ email: "secreta.persona@correo.test" });
    const id = await newBusiness();
    for (const table of ["customers", "loyalty_cards", "ledger_events", "purchases", "staff_members", "staff_invitations", "audit_log", "campaigns", "campaign_versions", "purchase_items"]) {
      expect({ table, rows: await db.as(admin, `select id from public.${table}`, [], "aal2") }).toEqual({ table, rows: [] });
    }
    for (const [fn, args] of [
      ["admin_find_customers", [IDS.business, "secreta.persona@correo.test"]],
      ["business_summary", [IDS.business]],
      ["list_ledger", [IDS.business, null, 10, null]],
      ["list_staff", [id]],
      ["set_business_brand", [id, "Intruso", null, null, null, null, null, null, null]],
      ["invite_staff", [id, mail(), "X", "admin", []]],
    ] as [string, unknown[]][]) {
      expect({ fn, r: await db.rpc(admin, fn, args) }).toMatchObject({ fn, r: { ok: false, code: "forbidden" } });
    }
    expect(await db.rpc(admin, "adjust_stamps", [customer.cardId, 1, "Intento de plataforma", randomUUID()])).toMatchObject({ ok: false });
    expect(await db.rpc(admin, "get_staff_context", [])).toEqual({ ok: true, memberships: [] });
    expect(await db.admin("select 1 from public.staff_members where user_id = $1", [admin])).toEqual([]);

    const seen = JSON.stringify([await db.rpc(admin, "platform_get_business", [IDS.business]), await db.rpc(admin, "platform_list_businesses", [null, 50, 0])]);
    expect(seen).not.toMatch(/secreta\.persona|"Ana"|public_serial|contact_/);
    expect(seen).not.toContain(customer.cardId);
    expect(seen).not.toContain(customer.userId);
  });

  test("la lista devuelve solo conteos y configuración", async () => {
    const r = await db.rpc(admin, "platform_list_businesses", ["negocio-ejemplo", 20, 0]);
    const [row] = r.businesses as Json[];
    expect(Object.keys(row).sort()).toEqual(["branches", "cards", "created_at", "customers", "enrollment_open", "has_owner", "id", "is_demo", "name", "slug", "subscription"]);
    const [{ n }] = await db.admin<{ n: number }>("select count(*)::int as n from public.customers where business_id = $1 and status = 'active'", [IDS.business]);
    expect(row).toMatchObject({ slug: "negocio-ejemplo", customers: n, branches: 1 });
  });

  test("busca sin acentos ni comodines y pagina con total", async () => {
    const tag = randomUUID().slice(0, 6);
    for (const n of [1, 2, 3]) await newBusiness({ name: `Panadería ${tag} ${n}` });
    const page = (offset: number) => db.rpc(admin, "platform_list_businesses", [`PANADERIA ${tag}`, 2, offset]);
    const [first, second] = [await page(0), await page(2)];
    expect(first).toMatchObject({ ok: true, total: 3, limit: 2 });
    const ids = [...(first.businesses as Json[]), ...(second.businesses as Json[])].map((b) => b.id);
    expect(new Set(ids).size).toBe(3);
    expect(await db.rpc(admin, "platform_list_businesses", ["%", 20, 0])).toMatchObject({ total: 0, businesses: [] });
    expect(((await db.rpc(admin, "platform_list_businesses", [null, 9999, -5])) as Json)).toMatchObject({ limit: 50, offset: 0 });
  });
});

describe("alta e invitación del dueño", () => {
  test("crea un negocio real, cerrado, con sucursal, programa e invitación, y el dueño entra como owner", async () => {
    const email = mail();
    const id = await newBusiness({ name: "  Barbería Ñandú ", email: ` ${email.toUpperCase()} ` });
    expect(await view(id)).toMatchObject({
      name: "Barbería Ñandú", is_demo: false, enrollment_open: false, has_owner: false,
      program: { version: 1, stamps_required: 8, reward_description: "Un corte de cortesía" },
      owner_invitation: { email, display_name: "Lucía Dueña" },
      counts: { branches: 1, staff: 0, customers: 0, cards: 0 },
    });
    expect(Object.keys((await view(id)).counts as Json).sort()).toEqual(["branches", "cards", "customers", "staff"]);
    const owner = await acceptAsOwner(email);
    const ctx = await db.rpc(owner, "get_staff_context", []);
    expect((ctx.memberships as Json[])[0]).toMatchObject({ business_id: id, role: "owner", is_demo: false });
    expect(await view(id)).toMatchObject({ has_owner: true, owner_invitation: null });
    const [log] = await audits("platform.business_create", id);
    expect(log).toMatchObject({ actor_user_id: admin, outcome: "success" });
    expect(JSON.stringify(log)).not.toContain(email);
  });

  test("quien ya es personal de otro negocio recibe el aviso de invitación pendiente y puede aceptarla", async () => {
    const staff = await db.createStaff("barista");
    const [{ email }] = await db.admin<{ email: string }>("select email from auth.users where id = $1", [staff.userId]);
    expect(await db.rpc(staff.userId, "get_staff_context", [])).not.toHaveProperty("pending_invitations");
    await newBusiness({ email });
    expect(await db.rpc(staff.userId, "get_staff_context", [])).toMatchObject({ pending_invitations: true });
    expect(await db.rpc(staff.userId, "claim_staff_invitations", [])).toEqual({ ok: true, claimed: 1 });
    expect(((await db.rpc(staff.userId, "get_staff_context", [])).memberships as Json[]).map((m) => m.role).sort()).toEqual(["barista", "owner"]);
  });

  test.each<[string, New, string]>([
    ["nombre corto", { name: "A" }, "invalid_request"],
    ["nombre con etiqueta", { name: "<b>Uno</b>" }, "invalid_request"],
    ["slug con mayúsculas", { slug: "Mi-Negocio" }, "invalid_request"],
    ["slug con ruta", { slug: "a/../b" }, "invalid_request"],
    ["slug largo", { slug: "a".repeat(61) }, "invalid_request"],
    ["slug usado", { slug: "negocio-ejemplo" }, "slug_taken"],
    ["slug reservado", { slug: "registro" }, "slug_reserved"],
    ["sucursal vacía", { branch: " " }, "invalid_request"],
    ["sellos en cero", { stamps: 0 }, "invalid_request"],
    ["sellos nulos", { stamps: null }, "invalid_request"],
    ["recompensa vacía", { reward: "" }, "invalid_request"],
    ["dueño sin nombre", { owner: " " }, "invalid_request"],
    ["correo inválido", { email: "correo" }, "invalid_request"],
  ])("rechaza %s sin dejar un negocio a medias", async (_, v, code) => {
    const before = await snapshot();
    expect(await db.rpc(admin, "platform_create_business", newArgs(v))).toEqual({ ok: false, code });
    expect(await snapshot()).toBe(before);
  });

  test("el administrador de plataforma no puede invitarse como dueño", async () => {
    const [{ email }] = await db.admin<{ email: string }>("select email from auth.users where id = $1", [admin]);
    expect(await db.rpc(admin, "platform_create_business", newArgs({ email }))).toEqual({ ok: false, code: "owner_is_platform_admin" });
    const id = await newBusiness();
    expect(await db.rpc(admin, "platform_reissue_owner_invitation", [id, "Yo", email])).toEqual({ ok: false, code: "owner_is_platform_admin" });
    expect((await view(id)).owner_invitation).not.toBeNull(); // la anterior sigue vigente
  });

  test("reenviar anula la anterior; revocar la quita; con dueño ya no se puede ninguna", async () => {
    const [first, second] = [mail(), mail()];
    const id = await newBusiness({ email: first });
    expect(await db.rpc(admin, "platform_reissue_owner_invitation", [id, "Lucía", first])).toEqual({ ok: true });
    expect(await db.rpc(admin, "platform_reissue_owner_invitation", [id, "Lucía", second])).toEqual({ ok: true });
    const wrong = await db.createUser({ email: first });
    expect(await db.rpc(wrong, "claim_staff_invitations", [])).toEqual({ ok: true, claimed: 0 });

    expect(await db.rpc(admin, "platform_revoke_owner_invitation", [id])).toEqual({ ok: true });
    expect(await db.rpc(admin, "platform_revoke_owner_invitation", [id])).toEqual({ ok: false, code: "invitation_closed" });
    expect((await view(id)).owner_invitation).toBeNull();

    expect(await db.rpc(admin, "platform_reissue_owner_invitation", [id, "Lucía", second])).toEqual({ ok: true });
    const owner = await acceptAsOwner(second);
    // Una invitación de owner creada después por el dueño tampoco la toca la plataforma.
    expect(await db.rpc(owner, "invite_staff", [id, mail(), "Socia", "owner", []])).toMatchObject({ ok: true });
    expect(await db.rpc(admin, "platform_reissue_owner_invitation", [id, "Otra", mail()])).toEqual({ ok: false, code: "owner_exists" });
    expect(await db.rpc(admin, "platform_revoke_owner_invitation", [id])).toEqual({ ok: false, code: "owner_exists" });
    expect((await view(id)).owner_invitation).toBeNull();
    expect(await audits("platform.owner_invite", id)).toHaveLength(3 + 1); // tres éxitos y un rechazo
  });

  test("un admin de negocio sigue sin poder invitar owners", async () => {
    const staff = await db.createStaff("admin");
    expect(await db.rpc(staff.userId, "invite_staff", [IDS.business, mail(), "Intento", "owner", []])).toEqual({ ok: false, code: "forbidden" });
  });
});

describe("registro de clientes", () => {
  test("abrir exige privacidad completa y confirmación legal; queda auditado quién confirmó", async () => {
    const id = await newBusiness();
    const open = (legal: boolean | null) => db.rpc(admin, "platform_set_enrollment", [id, true, legal]);
    expect(await open(true)).toEqual({ ok: false, code: "privacy_incomplete" });
    for (const column of ["privacy_responsible", "privacy_address", "privacy_email"]) {
      await completePrivacy(id);
      await db.admin(`update public.businesses set ${column} = null where id = $1`, [id]);
      expect(await open(true)).toEqual({ ok: false, code: "privacy_incomplete" });
    }
    await completePrivacy(id);
    expect(await open(false)).toEqual({ ok: false, code: "legal_review_required" });
    expect(await open(null)).toEqual({ ok: false, code: "legal_review_required" });
    expect(await view(id)).toMatchObject({ enrollment_open: false });

    expect(await open(true)).toEqual({ ok: true, enrollment_open: true });
    expect(await db.rpc(admin, "platform_set_enrollment", [id, false])).toEqual({ ok: true, enrollment_open: false });
    expect(await db.rpc(admin, "platform_set_enrollment", [id, null])).toEqual({ ok: false, code: "invalid_request" });
    const done = (await audits("platform.enrollment_set", id)).filter((a) => a.outcome === "success");
    expect(done).toEqual([
      { actor_user_id: admin, outcome: "success", details: { open: true, legal_review_confirmed: true } },
      { actor_user_id: admin, outcome: "success", details: { open: false } },
    ]);
  });
});

describe("enlace y marca DEMO", () => {
  test("el enlace cambia solo mientras no haya tarjetas, y nunca a uno usado o inválido", async () => {
    const [before, after] = [slug(), slug()];
    const id = await newBusiness({ slug: before });
    expect(await db.rpc(admin, "platform_change_slug", [id, "negocio-ejemplo"])).toEqual({ ok: false, code: "slug_taken" });
    expect(await db.rpc(admin, "platform_change_slug", [id, "plataforma"])).toEqual({ ok: false, code: "slug_reserved" });
    for (const bad of ["Con Espacios", "-guion", "", null, "a".repeat(61), "../x"]) {
      expect(await db.rpc(admin, "platform_change_slug", [id, bad])).toEqual({ ok: false, code: "invalid_request" });
    }
    expect(await db.rpc(admin, "platform_change_slug", [id, after])).toEqual({ ok: true, slug: after, previous_slug: before });
    expect((await audits("platform.slug_change", id)).at(-1)?.details).toEqual({ before, after });

    await completePrivacy(id);
    await db.rpc(admin, "platform_set_enrollment", [id, true, true]);
    const customer = await db.createUser({ email: mail() });
    expect(await db.rpc(customer, "enroll_customer", [after, "Ana", "2026-12-22"])).toMatchObject({ ok: true });
    expect(await db.rpc(admin, "platform_change_slug", [id, slug()])).toEqual({ ok: false, code: "has_cards" });
    // Aunque la clienta borre su cuenta, la tarjeta y su enlace existieron.
    await db.rpc(customer, "delete_my_customer_data", [after, "privacidad"]);
    expect(await db.rpc(admin, "platform_change_slug", [id, slug()])).toEqual({ ok: false, code: "has_cards" });
    expect(await view(id)).toMatchObject({ slug: after });
  });

  test("quita la marca DEMO una vez y lo audita", async () => {
    const [{ id }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name, is_demo) values ($1, 'Prueba', true) returning id", [slug()]);
    expect(await db.rpc(admin, "platform_clear_demo", [id])).toEqual({ ok: true });
    expect(await db.rpc(admin, "platform_clear_demo", [id])).toEqual({ ok: true });
    expect(await view(id)).toMatchObject({ is_demo: false });
    expect(await audits("platform.demo_clear", id)).toHaveLength(1);
  });

  test("un negocio que no existe responde not_found", async () => {
    const ghost = randomUUID();
    for (const [fn, args] of calls(ghost).filter(([fn]) => !/list|create/.test(fn))) {
      expect({ fn, r: await db.rpc(admin, fn, args) }).toEqual({ fn, r: { ok: false, code: "not_found" } });
    }
  });
});

test("límite de uso: el alta se detiene tras 20 por hora", async () => {
  const other = await platformAdmin();
  const codes = [];
  // 41 llamadas: aun si la prueba cruza una hora, alguna ventana rebasa las 20.
  for (let i = 0; i < 41; i++) codes.push((await db.rpc(other, "platform_create_business", newArgs({ name: "" }))).code);
  expect(codes).toContain("rate_limited");
});
