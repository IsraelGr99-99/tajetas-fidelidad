/**
 * Solo día y mes: el año de nacimiento no es necesario para esta preferencia. Cambiar el texto obliga a cambiar la versión
 * aquí y en la base (`private.birthday_version_ok` y `private.birthday_this_month`): quien aceptó otra no se muestra (ADR-045).
 */
export const BIRTHDAY_CONSENT_VERSION = "2026-12-31";
export const birthdayConsentText = (businessName: string) =>
  `Acepto que ${businessName} guarde el día y mes de mi cumpleaños para felicitarme u ofrecerme un beneficio. Su personal verá «Cumple años este mes» al escanear mi tarjeta y su administración podrá ver quiénes cumplen en el mes; nadie del negocio ve la fecha.`;

export function parseBirthday(monthValue: unknown, dayValue: unknown): { month: number; day: number } | null {
  const month = Number(monthValue);
  const day = Number(dayValue);
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12) return null;
  const maxDay = new Date(Date.UTC(2000, month, 0)).getUTCDate();
  return day >= 1 && day <= maxDay ? { month, day } : null;
}
