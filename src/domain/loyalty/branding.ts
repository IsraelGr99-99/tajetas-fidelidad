/** Dibujo del sello. Lista cerrada: la misma que `businesses_card_stamp_icon_check` en la base (ADR-046). */
export const STAMP_ICONS = ["check", "star", "heart", "coffee", "food", "cake", "scissors", "paw", "flower", "bag"] as const;
export type StampIcon = (typeof STAMP_ICONS)[number];
export const STAMP_ICON_LABELS: Record<StampIcon, string> = {
  check: "Palomita", star: "Estrella", heart: "Corazón", coffee: "Café", food: "Comida",
  cake: "Pastel", scissors: "Tijeras", paw: "Huella", flower: "Flor", bag: "Bolsa",
};
/** Un valor ausente o que esta versión no conoce se dibuja como la palomita de siempre. */
export const parseStampIcon = (value: unknown): StampIcon => STAMP_ICONS.find((icon) => icon === value) ?? "check";

export type CardColors = { background: string; secondary: string; text: string };
export type CardTheme = CardColors & {
  businessName: string;
  logoUrl: string | null;
  /** 16:5. En la tarjeta y la página pública ocupa el lugar del logotipo cuadrado. */
  wideLogoUrl: string | null;
  /** 1032:812. La tarjeta muestra la franja del centro. */
  coverUrl: string | null;
  stampIcon: StampIcon;
};

/** Tema neutro: los mismos valores por omisión que las columnas de `businesses`. */
export const DEFAULT_CARD_THEME: CardTheme = {
  businessName: "Tu negocio",
  background: "#172b4d",
  secondary: "#f6bb54",
  text: "#ffffff",
  logoUrl: null,
  wideLogoUrl: null,
  coverUrl: null,
  stampIcon: "check",
};

/** Combinaciones listas. Una prueba comprueba que todas cumplen el contraste que exige la base. */
export const PALETTES: ({ name: string } & CardColors)[] = [
  { name: "Noche", background: "#172b4d", secondary: "#f6bb54", text: "#ffffff" },
  { name: "Café", background: "#3b2418", secondary: "#e3b27a", text: "#fff6ea" },
  { name: "Bosque", background: "#0f3d2e", secondary: "#b7d968", text: "#f5fbef" },
  { name: "Mar", background: "#0b4a5a", secondary: "#ffb59e", text: "#f0fbfc" },
  { name: "Vino", background: "#5a1230", secondary: "#f7b7c5", text: "#fff5f7" },
  { name: "Carbón", background: "#24262b", secondary: "#ff8a5c", text: "#ffffff" },
  { name: "Rosa", background: "#ffe1e8", secondary: "#a8174a", text: "#4a0d24" },
  { name: "Limón", background: "#fff3b0", secondary: "#2f6b3a", text: "#23351f" },
  { name: "Lavanda", background: "#e9e4ff", secondary: "#5b3bbf", text: "#261a52" },
  { name: "Papel", background: "#ffffff", secondary: "#c2410c", text: "#1c1917" },
];

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

export function contrastRatio(first: string, second: string): number {
  if (!isHexColor(first) || !isHexColor(second)) return 0;
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** Lo que exige la base: el texto se lee (AA) y los sellos se distinguen del fondo. */
export const MIN_TEXT_CONTRAST = 4.5;
export const MIN_ACCENT_CONTRAST = 3;
export const textReads = (c: CardColors) => contrastRatio(c.background, c.text) >= MIN_TEXT_CONTRAST;
export const accentStandsOut = (c: CardColors) => contrastRatio(c.background, c.secondary) >= MIN_ACCENT_CONTRAST;

/** El color más parecido a `color` que alcanza el contraste: se mezcla con blanco o negro lo menos posible. */
function nearestReadable(color: string, background: string, minimum: number): string {
  if (contrastRatio(color, background) >= minimum) return color;
  for (let step = 1; step <= 50; step++) {
    const options = [0, 255].map((target) => mix(color, target, step / 50)).filter((option) => contrastRatio(option, background) >= minimum);
    if (options.length) return options.sort((a, b) => contrastRatio(b, background) - contrastRatio(a, background))[0];
  }
  return readableTextOn(background);
}

function mix(color: string, target: number, amount: number): string {
  return `#${[1, 3, 5].map((index) => {
    const value = Number.parseInt(color.slice(index, index + 2), 16);
    return Math.round(value + (target - value) * amount).toString(16).padStart(2, "0");
  }).join("")}`;
}

/** Al corregir el texto se busca lectura cómoda (AAA), no el mínimo: con 4.5 justo queda apagado bajo el sol. */
const COMFORTABLE_TEXT_CONTRAST = 7;

/** Corrige solo lo que no contrasta. El fondo, que es lo que más se ve, nunca cambia. */
export function fixContrast(colors: CardColors): CardColors {
  return {
    background: colors.background,
    text: textReads(colors) ? colors.text : nearestReadable(colors.text, colors.background, COMFORTABLE_TEXT_CONTRAST),
    secondary: nearestReadable(colors.secondary, colors.background, MIN_ACCENT_CONTRAST),
  };
}

/** Blanco o negro, el que más contraste: siempre ≥ 4.5:1 (AA) sobre cualquier color. */
export function readableTextOn(background: string): "#000000" | "#ffffff" {
  return contrastRatio(background, "#000000") >= contrastRatio(background, "#ffffff") ? "#000000" : "#ffffff";
}
