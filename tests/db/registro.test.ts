import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { type Aal, IDS, type Json, TestDb, sha256 } from "./harness";

/** ADR-043: registro autoservicio de un negocio. */
let db: TestDb;
let platform: string;

beforeAll(async () => {
  db = await TestDb.create();
  platform = await db.createUser({ email: "panel@plataforma.test" });
  await db.admin("insert into private.platform_admins (user_id) values ($1)", [platform]);
  await db.enrollMfa(platform);
});
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.admin("delete from private.rate_limit_hits");
  await setOpen(true);
});

const setOpen = (open: boolean) => db.rpc(platform, "platform_set_signups", [open, "Motivo de prueba"]);
const slug = () => `nuevo-${randomUUID().slice(0, 8)}`;
const mail = () => `persona-${randomUUID().slice(0, 8)}@correo.test`;
type New = Partial<{ owner: string | null; name: string; slug: string; branch: string; stamps: number | null; reward: string; terms: string | null; privacy: string | null }>;
const args = (v: New = {}) => {
  const d = { owner: "Lucía", name: "Estudio Norte", slug: slug(), branch: "Centro", stamps: 8, reward: "Un corte de cortesía", terms: "2026-12-30-borrador", privacy: "2026-12-30", ...v };
  return [d.owner, d.name, d.slug, d.branch, d.stamps, d.reward, d.terms, d.privacy];
};
const signUp = (userId: string, v: New = {}, aal?: Aal) => db.rpc(userId, "signup_create_business", args(v), aal);
async function person(email = mail()) {
  const id = await db.createUser({ email });
  await db.enrollMfa(id);
  return id;
}
const count = async () => (await db.admin<{ n: number }>("select (select count(*) from public.businesses) + (select count(*) from public.branches) + (select count(*) from public.staff_members) + (select count(*) from private.subscriptions) + (select count(*) from private.business_signups) as n"))[0].n;
const askCode = async (email: string | null, client = sha256("equipo")) =>
  (await db.service<{ r: Json }>("select public.request_signup_code($1, $2) as r", [email, client]))[0].r;

describe("interruptor global", () => {
  test("nace cerrado y solo lo cambia la plataforma, con motivo y bitácora", async () => {
    const fresh = await TestDb.create();
    try { expect(await fresh.rpc(null, "get_signup_status", [])).toEqual({ ok: true, open: false }); } finally { await fresh.close(); }
    expect(await db.rpc(platform, "platform_set_signups", [false, " "])).toEqual({ ok: false, code: "invalid_request" });
    expect(await db.rpc(platform, "platform_set_signups", [null, "Motivo de prueba"])).toEqual({ ok: false, code: "invalid_request" });
    expect(await db.rpc(platform, "platform_set_signups", [false, "Faltan los textos legales"])).toEqual({ ok: true, open: false });
    expect(await db.rpc(null, "get_signup_status", [])).toEqual({ ok: true, open: false });
    const [log] = await db.admin("select actor_user_id, business_id, details from public.audit_log where action = 'platform.signups_set' order by id desc limit 1");
    expect(log).toEqual({ actor_user_id: platform, business_id: null, details: { open: false, reason: "Faltan los textos legales" } });
  });

  test("cerrado: ni código ni alta, aunque se llame directo", async () => {
    const id = await person();
    await setOpen(false);
    const before = await count();
    expect(await askCode(mail())).toEqual({ ok: false, code: "signup_closed" });
    expect(await signUp(id)).toEqual({ ok: false, code: "signup_closed" });
    expect(await count()).toBe(before);
  });
});

describe("código por correo", () => {
  test("responde lo mismo a un correo con cuenta, del personal o desconocido", async () => {
    const known = mail();
    await db.createUser({ email: known });
    const staff = await db.createStaff("owner");
    const [{ email }] = await db.admin<{ email: string }>("select email from auth.users where id = $1", [staff.userId]);
    for (const e of [known, email, mail()]) expect(await askCode(e)).toEqual({ ok: true });
    for (const e of ["correo", "", null]) expect(await askCode(e)).toEqual({ ok: false, code: "invalid_request" });
    for (const userId of [null, platform]) await expect(db.as(userId, "select public.request_signup_code('a@b.co', $1)", [sha256("x")])).rejects.toThrow(/permission denied/);
  });

  test("limita por correo y por dispositivo", async () => {
    const email = mail();
    // El doble más uno: aunque se cruce la hora, alguna ventana rebasa el máximo.
    const byEmail = []; for (let i = 0; i < 11; i++) byEmail.push((await askCode(i % 2 ? email : email.toUpperCase(), sha256(`e${i}`))).code);
    expect(byEmail).toContain("rate_limited");
    const byClient = []; for (let i = 0; i < 41; i++) byClient.push((await askCode(mail(), sha256("uno"))).code);
    expect(byClient).toContain("rate_limited");
  });
});

describe("alta", () => {
  test("crea todo de una vez: negocio real y cerrado a clientes, prueba de 14 días y dueño con acceso", async () => {
    const id = await person();
    const link = slug();
    const r = await signUp(id, { slug: link, name: "  Barbería Ñandú ", stamps: 6 });
    expect(r).toMatchObject({ ok: true, replayed: false, slug: link });
    const [m] = (await db.rpc(id, "get_staff_context", [])).memberships as Json[];
    expect(m).toMatchObject({ business_id: r.business_id, business_name: "Barbería Ñandú", role: "owner", display_name: "Lucía", is_demo: false, access: "full", subscription: { state: "trial" } });
    const [d] = await db.admin(`select b.customer_enrollment_open as open, extract(epoch from s.trial_ends_at - s.created_at)::int as secs, v.stamps_required, v.reward_description,
      g.terms_version, g.privacy_version, g.accepted_at is not null as accepted
      from public.businesses b join private.subscriptions s on s.business_id = b.id join public.campaign_versions v on v.business_id = b.id
      join private.business_signups g on g.business_id = b.id where b.id = $1`, [r.business_id]);
    expect(d).toEqual({ open: false, secs: 14 * 86400, stamps_required: 6, reward_description: "Un corte de cortesía", terms_version: "2026-12-30-borrador", privacy_version: "2026-12-30", accepted: true });
    const [{ hash }] = await db.admin<{ hash: string }>("select email_hash as hash from private.business_signups where business_id = $1", [r.business_id]);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  test("exige correo confirmado y segundo factor", async () => {
    const before = await count();
    const unverified = await db.createUser({ email: mail(), verified: false });
    await db.enrollMfa(unverified);
    expect(await signUp(unverified)).toEqual({ ok: false, code: "email_unverified" });
    const noFactor = await db.createUser({ email: mail() });
    expect(await signUp(noFactor, {}, "aal2")).toEqual({ ok: false, code: "mfa_required" });
    expect(await signUp(await person(), {}, "aal1")).toEqual({ ok: false, code: "mfa_required" });
    expect(await signUp(platform)).toEqual({ ok: false, code: "owner_is_platform_admin" });
    await expect(db.rpc(null, "signup_create_business", args())).rejects.toThrow(/permission denied/);
    expect(await count()).toBe(before);
  });

  test("repetir el mismo envío devuelve el mismo negocio, también con el registro ya cerrado; otro distinto, no", async () => {
    const id = await person();
    const v = { slug: slug() };
    const first = await signUp(id, v);
    const before = await count();
    expect(await signUp(id, v)).toEqual({ ...first, replayed: true });
    await setOpen(false);
    expect(await signUp(id, v)).toEqual({ ...first, replayed: true });
    await setOpen(true);
    expect(await signUp(id, { slug: slug() })).toEqual({ ok: false, code: "trial_used" });
    expect(await count()).toBe(before);
  });

  test("una prueba por persona: mismo buzón con etiqueta, negocio borrado o alta hecha por la plataforma", async () => {
    const tag = randomUUID().slice(0, 8);
    const first = await person(`ana.ruiz${tag}@gmail.com`);
    expect(await signUp(first)).toMatchObject({ ok: true });
    for (const email of [`ana.ruiz${tag}+otra@gmail.com`, `anaruiz${tag}@googlemail.com`]) {
      expect(await signUp(await person(email))).toEqual({ ok: false, code: "trial_used" });
    }
    expect(await signUp(await person(`ana.ruiz${tag}@correo.test`))).toMatchObject({ ok: true });

    const invited = mail();
    expect(await db.rpc(platform, "platform_create_business", ["Por plataforma", slug(), "Centro", 5, "Un café", "Eva", invited])).toMatchObject({ ok: true });
    const eva = await person(invited);
    await db.rpc(eva, "claim_staff_invitations", []);
    expect(await signUp(eva)).toEqual({ ok: false, code: "trial_used" });
  });

  test.each<[string, New, string]>([
    ["enlace usado", { slug: "negocio-ejemplo" }, "slug_taken"],
    ...["admin", "api", "plataforma", "registro", "entrar", "c", "iautomexa", "loyalty-mx"].map((s): [string, New, string] => [`enlace reservado ${s}`, { slug: s }, "slug_reserved"]),
    ["enlace con mayúsculas", { slug: "Mi-Negocio" }, "invalid_request"],
    ["enlace con ruta", { slug: "../x" }, "invalid_request"],
    ["nombre con etiqueta", { name: "<b>Uno</b>" }, "invalid_request"],
    ["sucursal vacía", { branch: " " }, "invalid_request"],
    ["sellos en cero", { stamps: 0 }, "invalid_request"],
    ["sellos nulos", { stamps: null }, "invalid_request"],
    ["recompensa vacía", { reward: "" }, "invalid_request"],
    ["persona sin nombre", { owner: null }, "invalid_request"],
    ["sin versión de términos", { terms: null }, "invalid_request"],
    ["sin versión de aviso", { privacy: "acepto" }, "invalid_request"],
  ])("rechaza %s sin dejar nada a medias, y la persona puede corregir", async (_, v, code) => {
    const id = await person();
    const before = await count();
    expect(await signUp(id, v)).toEqual({ ok: false, code });
    expect(await count()).toBe(before);
    expect(await signUp(id)).toMatchObject({ ok: true });
  });

  test("limita los intentos por persona", async () => {
    const id = await person();
    const codes = [];
    for (let i = 0; i < 41; i++) codes.push((await signUp(id, { name: "" })).code);
    expect(codes).toContain("rate_limited");
  });
});

describe("quien ya es personal o cliente de otro negocio", () => {
  test("se registra sin perder ni mezclar permisos", async () => {
    const worker = await db.createStaff("barista");
    await db.enrollMfa(worker.userId);
    expect(await db.rpc(worker.userId, "enroll_customer", ["negocio-ejemplo", "Ana", "2026-12-22"])).toMatchObject({ ok: true });
    const card = (await db.rpc(worker.userId, "get_my_card", ["negocio-ejemplo"])).card;
    const r = await signUp(worker.userId);
    expect(r).toMatchObject({ ok: true });
    const roles = Object.fromEntries(((await db.rpc(worker.userId, "get_staff_context", [])).memberships as Json[]).map((m) => [m.business_id, m.role]));
    expect(roles).toEqual({ [IDS.business]: "barista", [r.business_id as string]: "owner" });
    // Dueña de lo suyo no la hace dueña de lo ajeno.
    expect(await db.rpc(worker.userId, "business_summary", [IDS.business])).toMatchObject({ ok: false, code: "forbidden" });
    expect(await db.rpc(worker.userId, "business_summary", [r.business_id])).toMatchObject({ ok: true });
    expect((await db.rpc(worker.userId, "get_my_card", ["negocio-ejemplo"])).card).toEqual(card);
    // Y nadie del otro negocio entra al nuevo.
    const boss = await db.createStaff("owner");
    expect(await db.rpc(boss.userId, "business_summary", [r.business_id])).toMatchObject({ ok: false, code: "forbidden" });
  });
});

describe("el dueño abre el registro de sus clientes (ADR-033)", () => {
  const brand = (id: string, v: (string | null)[]) => [id, "Estudio Norte", null, null, null, null, ...v];
  test("con los mismos requisitos que la plataforma, y sin poder vaciar después el aviso", async () => {
    const id = await person();
    const link = slug();
    const biz = (await signUp(id, { slug: link })).business_id as string;
    const open = (legal: boolean | null, user = id, aal?: Aal) => db.rpc(user, "set_customer_enrollment", [biz, true, legal], aal);
    expect(await open(true)).toEqual({ ok: false, code: "privacy_incomplete" });
    const customer = await db.createUser({ email: mail() });
    expect(await db.rpc(customer, "enroll_customer", [link, "Ana", "2026-12-22"])).toEqual({ ok: false, code: "enrollment_closed" });

    expect(await db.rpc(id, "set_business_brand", brand(biz, ["Lucía Pérez", "Calle 1", "datos@norte.test"]))).toEqual({ ok: true });
    expect(await open(false)).toEqual({ ok: false, code: "legal_review_required" });
    expect(await open(null)).toEqual({ ok: false, code: "legal_review_required" });
    expect(await open(true, id, "aal1")).toEqual({ ok: false, code: "forbidden" });
    const partner = await db.createStaff("admin", { businessId: biz, branchAccess: false });
    for (const user of [partner.userId, (await db.createStaff("owner")).userId, customer]) expect(await open(true, user, "aal2")).toEqual({ ok: false, code: "forbidden" });

    expect(await open(true)).toEqual({ ok: true, enrollment_open: true });
    expect(await db.rpc(customer, "enroll_customer", [link, "Ana", "2026-12-22"])).toMatchObject({ ok: true });
    expect(await db.rpc(id, "set_business_brand", brand(biz, ["Lucía Pérez", null, "datos@norte.test"]))).toEqual({ ok: false, code: "privacy_incomplete" });
    const [log] = await db.admin("select actor_user_id, details from public.audit_log where action = 'business.enrollment_set' and outcome = 'success' and business_id = $1", [biz]);
    expect(log).toEqual({ actor_user_id: id, details: { open: true, legal_review_confirmed: true } });
  });
});
