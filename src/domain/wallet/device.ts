/** iPhone, iPad o iPod. Un iPad reciente se presenta como Mac: ese caso solo se distingue en el navegador, porque un Mac no tiene pantalla táctil. */
export const isAppleMobile = (userAgent: string | null | undefined, touchPoints = 0) =>
  /iPhone|iPad|iPod/.test(userAgent ?? "") || (/Macintosh/.test(userAgent ?? "") && touchPoints > 1);
