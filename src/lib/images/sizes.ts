/**
 * Medidas de las imágenes de la tarjeta, iguales en el navegador y el servidor. Son las que recomienda Google Wallet
 * para `wideProgramLogo` (1280×400, 16:5, PNG transparente) y `heroImage` (1032×812, casi 5:4):
 * https://developers.google.com/wallet/retail/loyalty-cards/resources/brand-guidelines (consultada el 31/12/2026).
 */
export const WIDE_LOGO = { width: 1280, height: 400 } as const;
export const COVER = { width: 1032, height: 812 } as const;
export type CardImage = "logo" | "wide_logo" | "cover";
export const CARD_IMAGES = ["logo", "wide_logo", "cover"] as const satisfies readonly CardImage[];
