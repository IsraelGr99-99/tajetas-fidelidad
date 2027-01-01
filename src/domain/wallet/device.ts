export type WalletDevice = "apple" | "android" | "other";
/** Qué Wallet le sirve a quien mira: en iPhone o iPad, Apple; en Android, Google; en otro equipo, lo que haya. */
export const walletDevice = (userAgent: string | null | undefined, touchPoints = 0): WalletDevice =>
  isAppleMobile(userAgent, touchPoints) ? "apple" : /Android/i.test(userAgent ?? "") ? "android" : "other";

/** iPhone, iPad o iPod. Un iPad reciente se presenta como Mac: ese caso solo se distingue en el navegador, porque un Mac no tiene pantalla táctil. */
export const isAppleMobile = (userAgent: string | null | undefined, touchPoints = 0) =>
  /iPhone|iPad|iPod/.test(userAgent ?? "") || (/Macintosh/.test(userAgent ?? "") && touchPoints > 1);
