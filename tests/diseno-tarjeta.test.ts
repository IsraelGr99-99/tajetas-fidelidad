import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { EMPTY_BRAND, UNCONFIGURED_PROFILE } from "@/domain/customer/business-profile";
import { DEFAULT_CARD_THEME, type CardTheme, PALETTES, STAMP_ICONS } from "@/domain/loyalty/branding";

/** ADR-046: el mismo diseño en todas las pantallas. */
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock("@/app/tarjeta/actions", () => ({}));
vi.mock("@/actions/bar", () => ({}));
vi.mock("@/actions/card-theme", () => ({ saveCardTheme: async () => ({ ok: false, message: "" }) }));

const { PassportCard } = await import("@/components/loyalty/PassportCard");
const { StampMark } = await import("@/components/loyalty/StampMark");
const { CardQr, Celebration } = await import("@/components/customer/CardQr");
const { ProgramIntro } = await import("@/components/customer/ProgramIntro");
const { PublicHeader } = await import("@/components/customer/PublicHeader");
const { PosterSheet } = await import("@/components/business/PosterSheet");
const { BarFlow } = await import("@/app/(personal)/barra/BarFlow");
const { CardThemeForm } = await import("@/app/(personal)/negocio/programa/CardThemeForm");

const theme: CardTheme = { businessName: "Estética Luna", background: "#5a1230", secondary: "#f7b7c5", text: "#fff5f7", logoUrl: "https://i.test/logo.png", wideLogoUrl: "https://i.test/ancho.png", coverUrl: "https://i.test/portada.png", stampIcon: "scissors" };
const bare: CardTheme = { ...theme, logoUrl: null, wideLogoUrl: null, coverUrl: null };
const rule = { stampsRequired: 6, reward: "Un corte" };
const qr = { svg: "data:image/svg+xml,QR", url: "https://ejemplo.test/c/luna" };
const mark = (t: CardTheme) => html(createElement(StampMark, { icon: t.stampIcon })).match(/<svg[^>]*>(.*)<\/svg>/)![1];
const card = (props: Partial<ComponentProps<typeof PassportCard>> = {}) => html(createElement(PassportCard, { theme, stampsBalance: 2, stampsRequired: 6, rewardsAvailable: 0, rewardDescription: "Un corte", ...props }));
const poster = (t: CardTheme, r: typeof rule | null = rule) => html(createElement(PosterSheet, { profile: { theme: t, rule: r, brand: EMPTY_BRAND }, qr }));
const editor = (initial: CardTheme, r: typeof rule | null = rule) => html(createElement(CardThemeForm, { initial, context: { rule: r, brand: EMPTY_BRAND, qr } }));

test("cada dibujo es distinto y decorativo", () => {
  const drawings = STAMP_ICONS.map((icon) => html(createElement(StampMark, { icon })));
  expect(new Set(drawings).size).toBe(STAMP_ICONS.length);
  for (const drawing of drawings) expect(drawing).toContain('aria-hidden="true"');
});

describe("tarjeta", () => {
  test("lleva portada, logotipo ancho, nombre y el dibujo elegido en cada sello dado", () => {
    const page = card();
    for (const text of [theme.coverUrl!, theme.wideLogoUrl!, "Tarjeta de fidelidad de Estética Luna", "2 de 6 sellos"]) expect(page).toContain(text);
    expect(page.split(mark(theme))).toHaveLength(3);
    // La foto tiene medidas y proporción: reserva su lugar.
    expect(page).toMatch(/<img[^>]*width="1032"[^>]*height="812"[^>]*aspect-\[5\/2\]/);
  });
  test("sin imágenes muestra la inicial, sin huecos ni imágenes rotas", () => {
    expect(card({ theme: bare })).not.toContain("<img");
    expect(card({ theme: bare })).toContain(">E</span>");
  });
});

test("tarjeta del cliente: los colores del negocio, y al celebrar el sello la portada no estorba", () => {
  const page = html(createElement(CardQr, { cardId: "c", cardVersion: 1, rewardsAvailable: 1, stampsBalance: 2, stampsRequired: 6, nextReward: null, theme }));
  expect(page).toContain(`background:${theme.background}`);
  expect(page).toContain(`background-color:${theme.secondary}`);
  expect(page).not.toContain(theme.coverUrl);
  // El recuadro del código no toma ningún color del negocio.
  expect(page).toMatch(/aspect-square[^"]*bg-papel/);
  const view = { message: "¡Sello registrado!", detail: "", before: 1, after: 2, required: 6, rewards: 0, nextReward: null, reward: false } as unknown as ComponentProps<typeof Celebration>["view"];
  const party = html(createElement(Celebration, { view, theme, program: "open" } as ComponentProps<typeof Celebration>, "Listo"));
  expect(party).toContain("2 de 6 sellos");
  expect(party).toContain(theme.wideLogoUrl);
  expect(party).not.toContain(theme.coverUrl);
});

test("página pública: encabezado y tarjeta con la marca; sin programa, la foto completa", () => {
  const intro = (r: typeof rule | null, t = theme) => html(createElement(ProgramIntro, { profile: { ...UNCONFIGURED_PROFILE, configured: true, enrollmentOpen: true, theme: t, rule: r }, accessHref: "/x" }));
  expect(html(createElement(PublicHeader, { theme } as ComponentProps<typeof PublicHeader>, null))).toMatch(/<img[^>]*alt="Estética Luna"[^>]*ancho\.png/);
  expect(html(createElement(PublicHeader, { theme: bare } as ComponentProps<typeof PublicHeader>, null))).toContain("Estética Luna");
  expect(intro(rule).split(theme.coverUrl!)).toHaveLength(2);
  expect(intro(null)).toContain("aspect-[1032/812]");
  expect(intro(null, bare)).not.toContain("<img");
});

test("cartel: marca, sellos con su dibujo y código sin nada encima", () => {
  const page = poster(theme);
  for (const text of [theme.wideLogoUrl!, theme.coverUrl!, ">Estética Luna</p>", "Junta 6 sellos y gana: Un corte"]) expect(page).toContain(text);
  expect(page.split(mark(theme))).toHaveLength(7);
  expect(page).toMatch(/<img[^>]*data:image\/svg\+xml,QR[^>]*bg-white/);
  expect(poster(bare).match(/<img/g)).toHaveLength(1);
});

test("mostrador: colores y sello del negocio, con los mismos botones de siempre", () => {
  const claim = { ok: true, purpose: "identify", hold: "h", holdExpiresAt: "2999-01-01T00:00:00Z", displayName: "Ana", contactMasked: null, stampsBalance: 2, rewardsBalance: 0, stampsRequired: 6, rewardDescription: "Un corte", rewardConditions: null,
    stampConditions: "Cortes", pendingRewards: [], earnPreview: [{ stampsAdded: 1, rewardIssued: false, stampsBalance: 3 }], earnLimit: null } as unknown as Parameters<typeof BarFlow>[0]["initialClaim"];
  const bar = (t: CardTheme) => html(createElement(BarFlow, { branchName: "Centro", theme: t, initialClaim: claim }));
  expect(bar(theme)).toContain(`background-color:${theme.background}`);
  expect(bar(theme)).not.toContain(theme.coverUrl);
  const buttons = (page: string) => page.match(/<button[^>]*>[^<]*/g)!.map((b) => b.replace(/<[^>]*>/, ""));
  expect(buttons(bar(theme))).toEqual(["Cancelar", "Sumar 1 sello"]);
});

describe("editor", () => {
  test("ofrece paletas, dibujos y las tres imágenes, y marca lo elegido", () => {
    const page = editor(DEFAULT_CARD_THEME);
    for (const p of PALETTES) expect(page).toContain(p.name);
    expect(page.match(/name="stampIcon"/g)).toHaveLength(STAMP_ICONS.length);
    for (const name of ["logo", "wide_logo", "cover"]) expect(page).toMatch(new RegExp(`<input[^>]*name="${name}"[^>]*type="file"|<input[^>]*type="file"[^>]*name="${name}"`));
    expect(page.match(/aria-pressed="true"/g)).toHaveLength(1);
  });
  test("dice qué falta y qué se verá si se deja vacío", () => {
    const empty = editor({ ...bare, businessName: "Luna" }, null);
    for (const text of ["aún no tiene logotipo ni foto de portada", "la inicial de tu negocio: «L»", "la tarjeta empieza con tu logotipo", "Todavía no publicas un programa"]) expect(empty).toContain(text);
    const full = editor(theme);
    expect(full).not.toMatch(/aún no tiene|Todavía no publicas/);
    expect(full.match(/>Quitar</g)).toHaveLength(3);
  });
  test("colores que no contrastan: explica, propone y no deja guardar así", () => {
    const page = editor({ ...theme, text: "#6a2240" });
    expect(page).toContain("El texto no se lee bien sobre el fondo");
    expect(page).toContain("Corregir colores");
    expect(page).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
    expect(editor(theme)).not.toContain("Corregir colores");
  });
});
