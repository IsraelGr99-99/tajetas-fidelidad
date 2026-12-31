import type { Metadata } from "next";
import Link from "next/link";
import { clearDemoAction, setEnrollmentAction } from "@/actions/platform";
import { BusinessQrPanel } from "@/components/business/BusinessQr";
import { AccessRecovery } from "@/components/platform/AccessRecovery";
import { BusinessAttention } from "@/components/platform/AttentionList";
import { BillingPanel } from "@/components/platform/BillingPanel";
import { usageRows } from "@/components/platform/BusinessList";
import { Chip } from "@/components/platform/Chip";
import { ConfirmAction } from "@/components/platform/ConfirmAction";
import { FeedbackProvider } from "@/components/platform/Feedback";
import { OwnerInvitation } from "@/components/platform/OwnerInvitation";
import { SubscriptionPanel } from "@/components/platform/SubscriptionPanel";
import { SlugForm } from "@/components/platform/SlugForm";
import { Notice } from "@/components/staff/OperationParts";
import { customerPaths } from "@/domain/customer/business-route";
import { launchChecklist, missingPrivacy, ownerInviteMessage } from "@/domain/platform/business";
import { auditHref } from "@/domain/platform/audit";
import { LOGIN_PATH, PLATFORM_BUSINESSES_PATH, PLATFORM_PATH } from "@/domain/staff/routes";
import { STATE_LABELS, STATE_TONES } from "@/domain/subscription/subscription";
import { serverEnv } from "@/lib/env";
import { formatDate } from "@/lib/format";
import { readBusinessAccess, readPlatformBusiness } from "@/lib/platform/business";
import { requirePlatformAdmin } from "@/lib/platform/session";

export const metadata: Metadata = { title: "Negocio" };

const requestTime = () => Date.now();
const linkClass = "inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 underline underline-offset-4";

export default async function PlatformBusinessPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ nuevo?: string }> }) {
  await requirePlatformAdmin();
  const result = await readPlatformBusiness((await params).id);
  const back = <Link href={PLATFORM_BUSINESSES_PATH} className={linkClass}>← Negocios</Link>;
  if (!result.ok) return <div className="space-y-4">{back}<Notice tone="error" title="No se pudo cargar el negocio"><p>{result.message}</p></Notice></div>;

  const b = result.business;
  const people = await readBusinessAccess(b.id);
  const { nuevo } = await searchParams;
  const appUrl = serverEnv().NEXT_PUBLIC_APP_URL;
  const paths = customerPaths(b.slug);
  const steps = launchChecklist(b);
  const done = steps.filter((step) => step.done).length;
  const privacyMissing = missingPrivacy(b);
  const invitation = b.owner_invitation;

  return (
    <div className="space-y-6">
      <div>
        {back}
        <h1 className="mt-2 break-words text-3xl text-tabaco sm:text-4xl">{b.name}</h1>
        <div className="mt-3 flex flex-wrap gap-2">
          {b.subscription ? <Chip tone={STATE_TONES[b.subscription.state]}>{STATE_LABELS[b.subscription.state]}</Chip> : null}
          {b.is_demo ? <Chip tone="neutral">Demostración</Chip> : null}
          <Chip tone={b.has_owner ? "ok" : "warn"}>{b.has_owner ? "Con dueño" : "Sin dueño"}</Chip>
          <Chip tone={b.enrollment_open ? "ok" : "neutral"}>{b.enrollment_open ? "Registro abierto" : "Registro cerrado"}</Chip>
        </div>
        <p className="mt-2 flex flex-wrap gap-x-5">
          <Link href={paths.home} target="_blank" className={linkClass}>Ver página pública ↗</Link>
          <Link href={paths.privacy} target="_blank" className={linkClass}>Ver aviso de privacidad ↗</Link>
          <Link prefetch={false} href={auditHref({ business: b.slug, kind: "all" })} className={linkClass}>Ver su bitácora</Link>
        </p>
      </div>

      {nuevo === "1" && !b.has_owner ? <Notice tone="success" title="Negocio creado"><p>Falta avisarle a la persona dueña: copia el mensaje de «Persona dueña» y envíaselo.</p></Notice> : null}
      {b.enrollment_open && privacyMissing.length ? (
        <Notice tone="error" title="El registro está abierto con el aviso de privacidad incompleto"><p>Falta: {privacyMissing.join(", ")}. Pide que lo completen o cierra el registro.</p></Notice>
      ) : null}

      <BusinessAttention attention={b.attention} now={requestTime()} />

      <FeedbackProvider>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Section id="puesta-en-marcha" title="Puesta en marcha">
          <p className="text-sm font-semibold text-slate-700">{done === steps.length ? "Todo listo." : `${done} de ${steps.length} pasos listos`}</p>
          <ol className="mt-4 space-y-4">
            {steps.map((step) => (
              <li key={step.id} className="flex gap-3">
                <span aria-hidden="true" className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${step.done ? "bg-emerald-700 text-white" : "border-2 border-slate-400 bg-white"}`}>{step.done ? "✓" : ""}</span>
                <div className="min-w-0">
                  <p className="font-bold text-slate-950">{step.label}<span className="sr-only">: {step.done ? "listo" : "pendiente"}</span></p>
                  <p className="break-words text-sm leading-6 text-slate-700">{step.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </Section>

        <Section id="dueno" title="Persona dueña">
          {b.has_owner
            ? <p className="leading-7 text-slate-700">Ya aceptó la invitación. Su equipo, sus sucursales y su marca se administran desde su propia consola.</p>
            : <OwnerInvitation key={invitation?.created_at ?? "sin-invitacion"} businessId={b.id} businessName={b.name} invitation={invitation ? {
                email: invitation.email, displayName: invitation.display_name, sentOn: formatDate(invitation.created_at),
                message: ownerInviteMessage({ businessName: b.name, ownerName: invitation.display_name, email: invitation.email, loginUrl: new URL(LOGIN_PATH, appUrl).toString() }),
              } : null} />}
        </Section>

        <Section id="accesos" title="Accesos y teléfono perdido">
          {people ? <AccessRecovery businessId={b.id} people={people} /> : <p className="leading-7 text-slate-700">No se pudo consultar quién tiene acceso. Actualiza la página en un momento.</p>}
        </Section>

        <Section id="suscripcion" title="Suscripción">
          {b.subscription ? <SubscriptionPanel businessId={b.id} subscription={b.subscription} /> : <p className="leading-7 text-slate-700">No se pudo consultar. Verifica que la migración de suscripciones esté aplicada.</p>}
        </Section>

        <Section id="cobro-negocio" title="Cobro">
          <BillingPanel businessId={b.id} billing={b.billing} suspended={b.subscription?.suspended_at != null} />
        </Section>

        <Section id="registro" title="Registro de clientes">
          {b.enrollment_open ? (
            <>
              <p className="mb-4 leading-7 text-slate-700">Está abierto: cualquier persona con el enlace o el código QR puede sacar su tarjeta.</p>
              <ConfirmAction key="cerrar" action={setEnrollmentAction} fields={{ businessId: b.id, open: "false" }} trigger="Cerrar registro" title="¿Cerrar el registro de clientes?" confirm="Sí, cerrar" danger>
                <p>Nadie podrá sacar una tarjeta nueva. Mientras esté cerrado tampoco se muestra el acceso a quienes ya tienen tarjeta y no han iniciado sesión.</p>
                <p>No se borra ninguna tarjeta ni ningún sello.</p>
              </ConfirmAction>
            </>
          ) : privacyMissing.length ? (
            <p className="leading-7 text-slate-700">Está cerrado y todavía no se puede abrir. Falta: <strong>{privacyMissing.join(", ")}</strong>. La persona dueña los captura en su consola, en Marca y textos.</p>
          ) : (
            <>
              <p className="mb-4 leading-7 text-slate-700">Está cerrado. Los datos de privacidad ya están completos; antes de abrir, un abogado debe revisar el aviso de este negocio.</p>
              <ConfirmAction key="abrir" action={setEnrollmentAction} fields={{ businessId: b.id, open: "true" }} trigger="Abrir registro" title="¿Abrir el registro de clientes?" confirm="Sí, abrir registro"
                checkLabel="Confirmo que un abogado revisó el aviso de privacidad de este negocio.">
                <p>A partir de ahora el negocio recibirá datos personales de sus clientes. Tu cuenta, la fecha y esta confirmación quedan en la auditoría.</p>
                <dl className="space-y-1 break-words">
                  <div><dt className="inline font-bold">Responsable: </dt><dd className="inline">{b.privacy_responsible}</dd></div>
                  <div><dt className="inline font-bold">Domicilio: </dt><dd className="inline">{b.privacy_address}</dd></div>
                  <div><dt className="inline font-bold">Correo: </dt><dd className="inline">{b.privacy_email}</dd></div>
                </dl>
              </ConfirmAction>
            </>
          )}
        </Section>

        <Section id="enlace" title="Enlace">
          {b.counts.cards > 0
            ? <p className="break-words leading-7 text-slate-700">El enlace <strong className="break-all">/c/{b.slug}</strong> ya no se puede cambiar: hay tarjetas entregadas y sus códigos QR y pases dependen de él.</p>
            : <SlugForm key={b.slug} businessId={b.id} current={b.slug} publicPrefix={new URL("/c/", appUrl).toString()} />}
        </Section>

        <Section id="conteos" title="Actividad">
          <dl className="grid grid-cols-2 gap-4">
            {[...(b.usage ? usageRows(b.usage) : [["Clientes activos", b.counts.customers] as const]), ["Tarjetas", b.counts.cards] as const, ["Personal activo", b.counts.staff] as const, ["Sucursales activas", b.counts.branches] as const].map(([label, value]) => (
              <div key={label} className="flex min-w-0 flex-col"><dt className="text-sm text-slate-700">{label}</dt><dd className={`font-bold tabular-nums text-slate-950 ${typeof value === "number" ? "text-2xl" : "text-base leading-8"}`}>{value}</dd></div>
            ))}
          </dl>
          <p className="mt-4 text-sm leading-6 text-slate-700">Los 30 días cuentan hoy y los 29 anteriores, sin lo que se anuló. La actividad es el último sello, canje o ajuste.</p>
        </Section>

        {b.is_demo ? (
          <Section id="demo" title="Negocio de demostración">
            <p className="mb-4 leading-7 text-slate-700">Su consola avisa que las empresas y cifras son ficticias.</p>
            <ConfirmAction action={clearDemoAction} fields={{ businessId: b.id }} trigger="Quitar la marca de demostración" title="¿Convertirlo en un negocio real?" confirm="Sí, quitar la marca">
              <p>El aviso de demostración desaparecerá. Desde este panel no se puede volver a poner.</p>
              <p>No borra nada: revisa que no queden clientes ni sellos de prueba.</p>
            </ConfirmAction>
          </Section>
        ) : null}
      </div>
      </FeedbackProvider>

      <BusinessQrPanel slug={b.slug} name={b.name} enrollmentOpen={b.enrollment_open} posterHref={`${PLATFORM_PATH}/negocios/${b.id}/cartel`} />
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="workspace-card min-w-0 p-5 sm:p-7">
      <h2 id={id} className="mb-4 text-xl font-bold text-slate-950">{title}</h2>
      {children}
    </section>
  );
}
