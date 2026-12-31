"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { removeDeviceAction } from "@/actions/devices";
import { hintClass, inputClass, labelClass } from "@/components/ui/form";
import { CODE_ERRORS, MAX_DEVICES, type Device, deviceName, deviceNameSchema, sixDigits, verifyAnyDevice } from "@/domain/auth/devices";
import { formatDate } from "@/lib/format";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { EnrollDevice, MfaError } from "./Mfa";

async function readDevices(): Promise<Device[] | null> {
  const supabase = createSupabaseBrowserClient();
  const result = await supabase?.auth.mfa.listFactors().catch(() => null);
  if (!result?.data || result.error) return null;
  return result.data.totp.map((f) => ({ id: f.id, name: deviceName(f.friendly_name), addedAt: f.created_at }));
}

type Step = { kind: "list" } | { kind: "add" } | { kind: "enroll"; name: string } | { kind: "remove"; device: Device };

/** Dispositivos de la propia cuenta: ver, agregar uno de respaldo y quitar. Requiere sesión aal2. */
export function MfaDevices() {
  const [devices, setDevices] = useState<Device[] | null | "loading">("loading");
  const [step, setStep] = useState<Step>({ kind: "list" });
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const load = useCallback(() => readDevices().then(setDevices), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (message) messageRef.current?.focus(); }, [message]);

  function go(next: Step) {
    setError(null);
    setMessage(null);
    setStep(next);
  }
  function finish(text: string) {
    setError(null);
    setStep({ kind: "list" });
    setMessage(text);
    void load();
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = deviceNameSchema.safeParse(name);
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    const code = sixDigits(new FormData(event.currentTarget).get("code"));
    if (!code) return setError("Escribe los 6 dígitos que muestra tu dispositivo actual.");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const result = await verifyAnyDevice(supabase, code).catch(() => "unavailable" as const);
    setBusy(false);
    if (result !== "ok") return setError(CODE_ERRORS[result]);
    go({ kind: "enroll", name: parsed.data });
  }

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    const result = await removeDeviceAction({ ok: false, message: null }, data).catch(() => ({ ok: false, message: CODE_ERRORS.unavailable }));
    setBusy(false);
    if (!result.ok) return setError(result.message);
    finish(result.message ?? "Dispositivo quitado.");
  }

  const list = Array.isArray(devices) ? devices : [];
  return (
    <section id="dispositivos" aria-labelledby="dispositivos-titulo" className="scroll-mt-24 rounded-3xl bg-papel p-6">
      <h2 id="dispositivos-titulo" className="text-2xl text-tabaco">Verificación en dos pasos</h2>
      <p className="mt-2 leading-7 text-tabaco/80">Al entrar te pedimos el código de uno de estos dispositivos. Con dos registrados, perder el teléfono no te deja fuera.</p>
      {devices === "loading" ? <p className="mt-3 text-tabaco/75">Revisando…</p> : null}
      {devices === null ? <MfaError>No pudimos consultar tus dispositivos. Actualiza la página.</MfaError> : null}
      {message ? <p ref={messageRef} tabIndex={-1} role="status" className="mt-3 rounded-xl border border-exito/30 bg-exito/5 px-4 py-3 text-sm leading-6 text-exito">{message}</p> : null}

      {list.length ? <ul className="mt-4 divide-y divide-tabaco/10 border-y border-tabaco/10">
        {list.map((device) => <li key={device.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          <div className="min-w-0"><p className="break-words font-semibold text-tabaco">{device.name}</p><p className="text-sm text-tabaco/75">Registrado el {formatDate(device.addedAt)}</p></div>
          {list.length > 1 && step.kind === "list" ? <button type="button" onClick={() => go({ kind: "remove", device })} className="min-h-11 rounded-full border border-tabaco/25 px-4 text-sm font-bold text-tabaco hover:border-tabaco">Quitar<span className="sr-only"> {device.name}</span></button> : null}
        </li>)}
      </ul> : null}
      {list.length === 1 && step.kind === "list" ? <p className="mt-3 text-sm leading-6 text-tabaco/80">Es tu único dispositivo, por eso no se puede quitar. Agrega uno de respaldo: otro teléfono, una tableta o el de alguien de tu entera confianza.</p> : null}

      {step.kind === "list" && list.length > 0 && list.length < MAX_DEVICES ? <button type="button" onClick={() => { setName(""); go({ kind: "add" }); }} className="btn btn-oscuro mt-4">Agregar dispositivo de respaldo</button> : null}

      {step.kind === "add" ? <form onSubmit={add} noValidate className="mt-5 space-y-4">
        <h3 className="text-lg font-bold text-tabaco">Agregar dispositivo de respaldo</h3>
        <div>
          <label htmlFor="dispositivo-nombre" className={labelClass}>¿Cómo quieres llamarlo?</label>
          <input id="dispositivo-nombre" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" aria-describedby="dispositivo-nombre-ayuda" className={inputClass} />
          <p id="dispositivo-nombre-ayuda" className={hintClass}>Por ejemplo: Tableta del local.</p>
        </div>
        <CodeField id="dispositivo-codigo" label="Código que muestra tu dispositivo actual" />
        <MfaError>{error}</MfaError>
        <Buttons busy={busy} submit="Continuar" onCancel={() => go({ kind: "list" })} />
      </form> : null}

      {step.kind === "enroll" ? <div className="mt-5">
        <h3 className="text-lg font-bold text-tabaco">Registrar «{step.name}»</h3>
        <p className="mt-1 leading-7 text-tabaco/80">Ten a la mano el dispositivo nuevo: los pasos siguientes se hacen con su app.</p>
        <EnrollDevice name={step.name} trigger="Mostrar código QR" onEnrolled={() => finish(`Listo: «${step.name}» ya puede confirmar tu entrada. Guárdalo en un lugar seguro.`)} />
        <button type="button" onClick={() => go({ kind: "list" })} className="btn mt-3 border border-tabaco/25 text-tabaco hover:border-tabaco">Cancelar</button>
      </div> : null}

      {step.kind === "remove" ? <form onSubmit={remove} noValidate className="mt-5 space-y-4 rounded-2xl border border-rose-300 bg-rose-50 p-4">
        <h3 className="break-words text-lg font-bold text-slate-950">¿Quitar «{step.device.name}»?</h3>
        <p className="text-sm leading-6 text-slate-800">Ya no servirá para entrar y se cerrarán tus sesiones en los demás equipos. Escribe un código del dispositivo que conservas para comprobar que funciona.</p>
        <input type="hidden" name="deviceId" value={step.device.id} />
        <CodeField id="quitar-codigo" label="Código del dispositivo que conservas" autoFocus />
        <MfaError>{error}</MfaError>
        <Buttons busy={busy} submit="Sí, quitar" onCancel={() => go({ kind: "list" })} />
      </form> : null}
    </section>
  );
}

function CodeField({ id, label, autoFocus }: { id: string; label: string; autoFocus?: boolean }) {
  return <div>
    <label htmlFor={id} className={labelClass}>{label}</label>
    <input id={id} name="code" autoFocus={autoFocus} inputMode="numeric" autoComplete="one-time-code" maxLength={8} className={`${inputClass} max-w-xs text-center font-mono text-xl tracking-[0.3em]`} />
  </div>;
}

function Buttons({ busy, submit, onCancel }: { busy: boolean; submit: string; onCancel: () => void }) {
  return <div className="flex flex-col gap-3 sm:flex-row">
    <button type="submit" disabled={busy} className="btn btn-oscuro disabled:opacity-70">{busy ? "Verificando…" : submit}</button>
    <button type="button" disabled={busy} onClick={onCancel} className="btn border border-tabaco/25 text-tabaco hover:border-tabaco">Cancelar</button>
  </div>;
}

const DISMISSED = "loyalty:respaldo-pospuesto";

/** Invitación a registrar un respaldo: solo con un único dispositivo y hasta que la persona la quite. No obliga. */
export function BackupDeviceInvite() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    try { if (localStorage.getItem(DISMISSED)) return; } catch { /* Sin almacenamiento se muestra siempre. */ }
    void readDevices().then((devices) => setVisible(devices?.length === 1));
  }, []);
  if (!visible) return null;
  return (
    <section aria-label="Dispositivo de respaldo" className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm leading-6"><strong>¿Y si pierdes tu teléfono?</strong> Hoy solo él puede confirmar tu entrada. Registra otro dispositivo de respaldo: toma dos minutos.</p>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Link href="/cuenta#dispositivos" className="inline-flex min-h-11 items-center rounded-full bg-amber-900 px-5 text-sm font-bold text-white hover:bg-amber-950">Registrar respaldo</Link>
        <button type="button" onClick={() => { try { localStorage.setItem(DISMISSED, "1"); } catch { /* Se oculta solo esta vez. */ } setVisible(false); }} className="min-h-11 rounded-full px-4 text-sm font-bold underline underline-offset-4">Ahora no</button>
      </div>
    </section>
  );
}
