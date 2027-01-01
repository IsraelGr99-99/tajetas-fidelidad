import { z } from "zod";
import { LOCALE, TIME_ZONE } from "@/lib/format";

/**
 * Correo del fin de la prueba (ADR-050). Reglas: sin precio, sin datos de clientes, sin imágenes ni rastreadores y con un
 * solo botón. Usa fechas y no «faltan N días»: un reintento tardío no miente, y el mismo aviso produce siempre el mismo
 * texto, que es lo que exige el proveedor para descartar repetidos.
 */
export const NOTICE_KINDS = ["three_days", "one_day", "trial_ended", "redeem_soon"] as const;
export const trialNoticeSchema = z.object({
  kind: z.enum(NOTICE_KINDS), business_name: z.string().min(1), trial_ends_at: z.string(), redeem_from: z.string(), closed_from: z.string(),
});
export type TrialNotice = z.infer<typeof trialNoticeSchema>;
export type EmailContent = { subject: string; text: string; html: string };

const day = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, day: "numeric", month: "long" });
const full = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" });
const date = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, dateStyle: "long" });
const hour = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit", hour12: true });
const spaces = (s: string) => s.replace(/\s+/g, " ").trim();
/** «jueves 31 de diciembre de 2026, 2:03 p.m.» */
const at = (iso: string) => spaces(`${full.format(new Date(iso)).replace(",", "")}, ${hour.format(new Date(iso))}`);
/** Punto final, sin duplicar el de «p.m.». */
const sentence = (v: string) => `${v.replace(/\.+$/, "")}.`;
const onDay = (iso: string) => spaces(day.format(new Date(iso)));

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Una línea, sin caracteres de control ni marcas que inviertan el texto. */
const oneLine = (v: string) => spaces(v.replace(/[\p{Cc}\p{Cf}]/gu, " "));
const short = (v: string, max: number) => ([...v].length > max ? `${[...v].slice(0, max - 1).join("").trimEnd()}…` : v);

function copy(n: TrialNotice, name: string): { subject: string; lead: string; points: string[] } {
  const who = short(name, 60);
  const ends = at(n.trial_ends_at);
  const redeem = at(n.redeem_from);
  const paused = `no se podrán sumar sellos ni registrar clientes nuevos, pero tus clientes podrán canjear hasta el ${spaces(date.format(new Date(n.closed_from)))} las recompensas que ya ganaron`;
  const kept = "Las tarjetas, los sellos y los datos de tu negocio se conservan. No se borran por esto.";
  if (n.kind === "redeem_soon")
    return {
      subject: `${who}: desde el ${onDay(n.redeem_from)} solo se podrán canjear recompensas`,
      lead: `La prueba gratis de ${name} ya terminó y los días adicionales terminan el ${redeem}.`,
      points: ["Hasta ese momento todo sigue funcionando igual.", `Después ${paused}.`, kept],
    };
  if (n.kind === "trial_ended")
    return {
      subject: `La prueba gratis de ${who} terminó; todo sigue funcionando hasta el ${onDay(n.redeem_from)}`,
      lead: `La prueba gratis de ${name} terminó el ${ends}.`,
      points: [`Tu programa sigue funcionando igual hasta el ${redeem}.`, `Después ${paused}.`, kept],
    };
  return {
    subject: `La prueba gratis de ${who} termina el ${onDay(n.trial_ends_at)}`,
    lead: `La prueba gratis de ${name} termina el ${ends}.`,
    points: [`Tu programa no se detiene ese día: todo sigue funcionando igual hasta el ${redeem}.`, `Si para entonces no has contratado, ${paused}.`, kept],
  };
}

export function buildTrialEmail(notice: TrialNotice, appUrl: string): EmailContent {
  const name = oneLine(notice.business_name) || "tu negocio";
  const { subject, ...body } = copy(notice, name);
  const lead = sentence(body.lead);
  const points = body.points.map(sentence);
  const link = new URL("/negocio/suscripcion", appUrl).href;
  const next = "En la página de tu suscripción puedes ver tus fechas y tus opciones para continuar.";
  const done = "Si ya contrataste, no tienes que hacer nada. Si decides no continuar, tampoco: no se te cobrará nada.";
  const why = `Recibes este correo porque esta dirección es de una persona dueña de ${name} en Loyalty de iautomexa. Es un aviso sobre tu servicio, no publicidad.`;
  const zone = "Las horas son del centro de México.";
  const button = "Ver mi suscripción";

  const text = ["Hola:", lead, points.map((p) => `- ${p}`).join("\n"), next, `${button}:\n${link}`, done, `${why} ${zone}`].join("\n\n");
  const p = (v: string, style = "") => `<p style="margin:0 0 16px;${style}">${esc(v)}</p>`;
  const html = `<!doctype html>
<html lang="es-MX">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f5f7;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e5ea;border-radius:12px;"><tr><td style="padding:28px 24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.55;color:#1f2937;overflow-wrap:anywhere;word-break:break-word;">
${p("Loyalty de iautomexa", "font-size:14px;color:#4b5563;")}
<h1 style="margin:0 0 16px;font-size:21px;line-height:1.35;color:#111827;">${esc(lead)}</h1>
<ul style="margin:0 0 20px;padding-left:20px;">${points.map((v) => `<li style="margin:0 0 10px;">${esc(v)}</li>`).join("")}</ul>
${p(next)}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px;"><tr><td style="background:#2949da;border-radius:8px;"><a href="${esc(link)}" style="display:inline-block;padding:14px 22px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;">${button}</a></td></tr></table>
${p(done)}
<p style="margin:0;padding-top:16px;border-top:1px solid #e2e5ea;font-size:13px;color:#4b5563;">${esc(why)} ${zone}</p>
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  return { subject, text, html };
}
