"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type ClaimResult, type RedeemResult, type StampResult, addStampAction, claimCardAction, redeemAction, releaseHoldAction } from "@/actions/bar";
import { BrandMark } from "@/components/loyalty/BrandMark";
import { PendingRewards, RewardTerms } from "@/components/loyalty/PendingRewards";
import { StampMark } from "@/components/loyalty/StampMark";
import { Notice, newIdempotencyKey } from "@/components/staff/OperationParts";
import { QrScanner } from "@/components/staff/QrScanner";
import { type CardTheme, readableTextOn } from "@/domain/loyalty/branding";
import { countOf, describeEarnLimit, describeEarnPreview, describeLeftover, stampsText } from "@/domain/loyalty/stamps";

type Claim = Extract<ClaimResult, { ok: true }>;
type Phase =
  | { name: "scan"; error?: string }
  | { name: "claiming" }
  | { name: "visit"; claim: Claim; key: string; quantity: number; /** Hora de este equipo desde la que se puede sumar; nula si ya se puede. */ blockedUntil: number | null; submitting?: boolean; error?: Extract<StampResult, { ok: false }> }
  | { name: "redeem"; claim: Claim; key: string; submitting?: boolean; error?: Extract<RedeemResult, { ok: false }> }
  | { name: "done_earn"; claim: Claim; result: Extract<StampResult, { ok: true }>; at: number }
  | { name: "done_redeem"; claim: Claim; result: Extract<RedeemResult, { ok: true }>; at: number };

const AUTO_NEXT_SECONDS = 8;
const REQUEST_TIMEOUT_MS = 15_000;
/** Acciones a la vista, por encima de la barra inferior. Ocupan su propio espacio: al final de la página no tapan nada. */
const ACTION_BAR = "sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-20 space-y-2 rounded-3xl border border-slate-200 bg-white p-3 shadow-[0_-8px_24px_-16px_rgb(11_18_32/.35)] lg:bottom-4";
/** Errores definitivos: no tiene sentido reintentar con el mismo apartado. */
const FINAL = new Set(["invalid_quantity", "daily_limit", "self_service_forbidden", "no_active_campaign", "card_inactive", "card_not_found", "idempotency_conflict", "token_invalid", "no_reward_available", "subscription_required"]);

/**
 * Pantalla única de barra. El QR decide el flujo:
 *  - código normal  → visita: cuántos sellos → sumar
 *  - código de canje → confirmar entrega de la recompensa
 * Al terminar vuelve sola a la cámara para el siguiente cliente.
 */
export function BarFlow({
  branchName,
  theme,
  initialClaim,
}: {
  branchName: string;
  /** Los colores y el sello del negocio, para que el personal reconozca la tarjeta. */
  theme: CardTheme;
  /** Solo para vistas previas y pruebas: arranca con una tarjeta ya apartada (el servidor valida el apartado igual). */
  initialClaim?: Claim;
}) {
  const [phase, setPhase] = useState<Phase>(() =>
    initialClaim
      ? initialClaim.purpose === "redeem"
        ? { name: "redeem", claim: initialClaim, key: "preview-redeem-key" }
        : { name: "visit", claim: initialClaim, key: "preview-earn-key", quantity: 1, blockedUntil: blockedUntil(initialClaim, Date.now()) }
      : { name: "scan" },
  );
  const [now, setNow] = useState(() => Date.now());

  /** Evita que dos toques seguidos envíen dos peticiones antes de que el botón se desactive. */
  const busy = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const next = useCallback(() => setPhase({ name: "scan" }), []);

  // Al apartar una tarjeta, el foco pasa a la confirmación (lectores de pantalla y teclado).
  useEffect(() => {
    if (phase.name === "visit" || phase.name === "redeem") headingRef.current?.focus();
  }, [phase.name]);

  // Reloj para el apartado y el regreso automático.
  useEffect(() => {
    if (phase.name === "scan" || phase.name === "claiming") return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase.name]);

  async function onScan(payload: string) {
    setPhase({ name: "claiming" });
    let r: ClaimResult;
    try {
      r = await claimCardAction({ payload });
    } catch {
      return setPhase({ name: "scan", error: "Sin conexión a internet. Vuelve a escanear." });
    }
    if (!r.ok) return setPhase({ name: "scan", error: r.error });
    const receivedAt = Date.now();
    setNow(receivedAt);
    setPhase(r.purpose === "redeem" ? { name: "redeem", claim: r, key: newIdempotencyKey("redeem") } : { name: "visit", claim: r, key: newIdempotencyKey("earn"), quantity: 1, blockedUntil: blockedUntil(r, receivedAt) });
  }

  async function cancel(claim: Claim) {
    void releaseHoldAction({ hold: claim.hold }).catch(() => undefined);
    next();
  }

  async function submitStamp() {
    if (phase.name !== "visit" || busy.current || isBlocked(phase.blockedUntil, Date.now())) return;
    busy.current = true;
    const { claim, key } = phase;
    const quantity = Math.min(phase.quantity, maxPerVisit(claim));
    setPhase({ ...phase, submitting: true, error: undefined });
    let r: StampResult;
    try {
      r = await withTimeout(addStampAction({ hold: claim.hold, quantity, idempotencyKey: key }));
    } catch {
      r = { ok: false, error: "", code: "network" };
    }
    busy.current = false;
    if (r.ok) {
      const at = Date.now();
      setNow(at);
      setPhase({ name: "done_earn", claim, result: r, at });
    } else if (r.code === "too_soon" && r.retryAfterSeconds !== undefined) {
      // Alguien más le sumó mientras tanto: se espera igual que si hubiera llegado bloqueada.
      const at = Date.now();
      const until = at + r.retryAfterSeconds * 1000;
      const earnLimit = { ...(claim.earnLimit ?? { maxPerDay: 0, earnedToday: 0 }), blocked: "too_soon" as const, retryAfterSeconds: r.retryAfterSeconds, availableAt: new Date(until).toISOString(), availableInSeconds: r.retryAfterSeconds };
      setNow(at);
      setPhase({ name: "visit", claim: { ...claim, earnLimit }, key, quantity, blockedUntil: until });
    } else {
      const error = r.code === "network" ? { ...r, error: "No hubo respuesta. Revisa tu conexión y reintenta: si ya se registró, no se duplicará." } : r;
      setPhase({ name: "visit", claim, key, quantity, blockedUntil: null, error });
    }
  }

  async function submitRedeem() {
    if (phase.name !== "redeem" || busy.current) return;
    busy.current = true;
    const { claim, key } = phase;
    setPhase({ ...phase, submitting: true, error: undefined });
    let r: RedeemResult;
    try {
      r = await withTimeout(redeemAction({ hold: claim.hold, idempotencyKey: key }));
    } catch {
      r = { ok: false, error: "Sin conexión. Reintenta: no se duplicará el canje.", code: "network" };
    }
    busy.current = false;
    if (r.ok) {
      const at = Date.now();
      setNow(at);
      setPhase({ name: "done_redeem", claim, result: r, at });
    } else setPhase({ name: "redeem", claim, key, error: r });
  }

  // ----- Regreso automático tras éxito -----
  const doneAt = phase.name === "done_earn" || phase.name === "done_redeem" ? phase.at : null;
  const autoLeft = doneAt ? Math.max(0, AUTO_NEXT_SECONDS - Math.floor((now - doneAt) / 1000)) : 0;
  useEffect(() => {
    if (!doneAt) return;
    const t = setTimeout(next, AUTO_NEXT_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [doneAt, next]);

  const holdLeft = "claim" in phase ? Math.max(0, Math.floor((Date.parse(phase.claim.holdExpiresAt) - now) / 1000)) : 0;
  const holdExpired = (phase.name === "visit" || phase.name === "redeem") && holdLeft === 0;

  // ================= Render =================
  if (phase.name === "scan" || phase.name === "claiming") {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <header>
          <p className="workspace-kicker">Operación diaria · {branchName}</p>
          <h1 className="mt-2 text-3xl font-bold text-slate-950 sm:text-4xl">Fidelidad</h1>
          <p className="mt-2 text-sm text-slate-600">Escanea el QR del cliente. El sistema reconocerá si corresponde sumar sellos o entregar una recompensa.</p>
        </header>
        {phase.name === "scan" && phase.error ? <Notice tone="error" title={phase.error} /> : null}
        {phase.name === "claiming" ? (
          <div role="status" className="grid aspect-square place-items-center rounded-3xl bg-tabaco text-crema">
            Verificando tarjeta…
          </div>
        ) : (
          <QrScanner onScan={onScan} label="Apunta al código del teléfono del cliente" />
        )}
      </div>
    );
  }

  const claim = phase.claim;
  const accent = { backgroundColor: theme.secondary, color: readableTextOn(theme.secondary) };
  const customer = (
    <div className="rounded-3xl border p-5" style={{ backgroundColor: theme.background, color: theme.text, borderColor: `${theme.text}33` }}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
        <BrandMark theme={theme} />
        <div className="min-w-0">
          <p className="truncate font-display text-2xl">{claim.displayName ?? "Cliente"}</p>
          {claim.contactMasked ? <p className="text-sm">{claim.contactMasked}</p> : null}
          {claim.birthdayThisMonth ? <p className="mt-2 inline-flex rounded-full px-3 py-1 text-sm font-bold" style={accent}>Cumple años este mes</p> : null}
        </div>
        </div>
        {phase.name === "visit" || phase.name === "redeem" ? (
          <p className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${holdLeft < 60 ? "" : "border border-current"}`} style={holdLeft < 60 ? accent : undefined} aria-live="polite">
            Apartada {Math.floor(holdLeft / 60)}:{String(holdLeft % 60).padStart(2, "0")}
          </p>
        ) : null}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="h-2 min-w-24 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: `${theme.text}33` }} aria-hidden="true">
          <div className="h-full rounded-full" style={{ backgroundColor: theme.secondary, width: `${Math.min(100, (claim.stampsBalance / claim.stampsRequired) * 100)}%` }} />
        </div>
        <p className="text-sm font-semibold">
          {progress(claim.stampsBalance, claim.stampsRequired)}
          {claim.rewardsBalance > 0 ? ` · ${claim.rewardsBalance} recompensa${claim.rewardsBalance === 1 ? "" : "s"}` : ""}
        </p>
      </div>
    </div>
  );

  if (phase.name === "done_earn" || phase.name === "done_redeem") {
    const earn = phase.name === "done_earn" ? phase.result : null;
    const redeem = phase.name === "done_redeem" ? phase.result : null;
    return (
      <div className="mx-auto max-w-md space-y-4" role="status">
        <div className="relative overflow-hidden rounded-3xl bg-exito p-6 text-center text-crema">
          {/* Sello que cae: confirma de un vistazo que la operación quedó registrada */}
          <span aria-hidden="true" className="relative mx-auto grid h-24 w-24 place-items-center" style={{ ["--giro" as string]: "-9deg" }}>
            <span className="absolute inset-0 rounded-full bg-crema/30" style={{ animation: "tinta 700ms ease-out 380ms both" }} />
            <span
              className="grid h-full w-full place-items-center rounded-full border-[3px] border-crema text-crema"
              style={{ boxShadow: "inset 0 0 0 4px rgb(47 107 79), inset 0 0 0 6px rgb(245 235 230 / 0.9)", animation: "sello-cae 620ms cubic-bezier(.2,.9,.3,1.25) both" }}
            >
              {earn ? (
                <StampMark icon={theme.stampIcon} className="h-11 w-11" />
              ) : (
                <svg viewBox="0 0 24 24" className="h-10 w-10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-4 0-5-4-2.5-4S12 7 12 7Zm0 0c4 0 5-4 2.5-4S12 7 12 7Z" />
                </svg>
              )}
            </span>
          </span>
          <p className="mt-2 font-display text-3xl">
            {earn ? (earn.stampsAdded === 1 ? "Sello registrado" : `${earn.stampsAdded} sellos registrados`) : redeem?.replayed ? "Canje ya registrado" : "Canje registrado"}
          </p>
          <p className="mt-1 text-crema/90">
            {claim.displayName ?? "Cliente"} ·{" "}
            {earn ? progress(earn.stampsBalance, earn.stampsRequired) : redeem?.rewardsBalance === 1 ? "le queda 1 recompensa" : `le quedan ${redeem?.rewardsBalance ?? 0} recompensas`}
          </p>
          {earn?.replayed ? <p className="mt-2 text-sm">Ya había quedado registrado en el primer intento. No se duplicó.</p> : null}
        </div>
        {earn && earn.rewardsIssued > 0 ? (
          <div className="rounded-3xl bg-mostaza p-5 text-tabaco">
            <p className="font-display text-2xl">¡Completó su tarjeta!</p>
            <p className="mt-1">
              Ya tiene {countOf(earn.rewardsBalance, "recompensa", "recompensas")} para canjear cuando quiera. Además, {describeLeftover(earn.stampsBalance, earn.stampsRequired)}.
            </p>
          </div>
        ) : null}
        {redeem ? (
          <div className="rounded-3xl bg-papel p-5 text-tabaco">
            <p className="text-sm text-tabaco/75">Entrega</p>
            <p className="font-display text-2xl">{redeem.rewardDescription ?? claim.rewardDescription ?? "Recompensa"}</p>
            <RewardTerms conditions={redeem.rewardConditions} capCents={redeem.rewardValueCapCents} className="mt-1" />
          </div>
        ) : null}
        <button type="button" onClick={next} className="btn btn-oscuro min-h-14 w-full">
          Siguiente cliente ({autoLeft} s)
        </button>
      </div>
    );
  }

  if (phase.name === "redeem") {
    // Tras una falla de red el canje pudo quedar registrado: se puede repetir aunque el apartado venza.
    const restartRedeem = phase.error?.code !== "network" && (holdExpired || FINAL.has(phase.error?.code ?? ""));
    return (
      <div className="mx-auto max-w-md space-y-4">
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold text-slate-950 outline-none">Entrega la recompensa</h1>
        {customer}
        <div className="rounded-3xl bg-mostaza p-6 text-tabaco">
          <p className="bitacora">Canje confirmado por el cliente</p>
          <p className="mt-2 font-display text-3xl">{claim.rewardDescription ?? "Recompensa"}</p>
          <RewardTerms conditions={claim.rewardConditions} capCents={claim.pendingRewards[0]?.capCents ?? null} className="mt-2 font-semibold" />
          <p className="mt-2 leading-6">
            Al confirmar se descuenta 1 recompensa de su tarjeta{claim.rewardsBalance > 1 ? ": la primera que ganó" : ""}.
          </p>
        </div>
        {claim.rewardsBalance > 1 && claim.pendingRewards.length > 0 ? (
          <section aria-labelledby="pendientes-canje" className="rounded-3xl bg-papel p-5">
            <h2 id="pendientes-canje" className="text-lg text-tabaco">Sus recompensas, en orden de canje</h2>
            <PendingRewards rewards={claim.pendingRewards} total={claim.rewardsBalance} />
          </section>
        ) : null}
        <div className={ACTION_BAR}>
          {phase.error ? <Notice tone="error" title={phase.error.error} /> : null}
          {holdExpired && restartRedeem ? <Notice tone="error" title="El apartado venció. Pide al cliente un código nuevo." /> : null}
          <div className="flex gap-2">
            <button type="button" onClick={() => cancel(claim)} disabled={phase.submitting} className="btn min-h-14 border border-tabaco/25 px-4 text-tabaco">
              {restartRedeem ? "Salir" : "Cancelar"}
            </button>
            {restartRedeem ? (
              <button type="button" onClick={() => cancel(claim)} className="btn btn-oscuro min-h-14 flex-1">
                Escanear de nuevo
              </button>
            ) : (
              <button type="button" onClick={submitRedeem} disabled={phase.submitting} className="btn btn-oscuro min-h-14 flex-1 disabled:opacity-70">
                {phase.submitting ? "Canjeando…" : phase.error ? "Reintentar canje" : "Entregar recompensa"}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Visita
  const max = maxPerVisit(claim);
  const quantity = Math.min(phase.quantity, max);
  const preview = claim.earnPreview[quantity - 1];
  const blocked = isBlocked(phase.blockedUntil, now);
  // Cumplida la hora, el motivo deja de aplicar; si algo más lo impide, lo dirá la base al sumar.
  const waited = !blocked && claim.earnLimit?.blocked;
  const limit = claim.earnLimit && !waited ? describeEarnLimit(claim.earnLimit, now) : null;
  // Sin respuesta no se sabe si quedó registrado: solo cabe repetir la misma solicitud, que nunca se duplica.
  const unknown = phase.error?.code === "network";
  const restart = !unknown && (holdExpired || FINAL.has(phase.error?.code ?? ""));
  const action = quantity === 1 ? "Sumar 1 sello" : `Sumar ${quantity} sellos`;
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold text-slate-950 outline-none">Confirma los sellos</h1>
      {customer}
      {limit ? <Notice tone={blocked ? "error" : "info"} title={limit} /> : null}

      <section aria-labelledby="que-suma" className="rounded-3xl border border-tabaco/15 bg-papel px-5 py-4 text-tabaco">
        <h2 id="que-suma" className="font-sans text-sm font-semibold tracking-normal">Qué compras suman sello</h2>
        {claim.stampConditions
          ? <p className="mt-1 whitespace-pre-line break-words leading-6">{claim.stampConditions}</p>
          : <p className="mt-1 text-sm leading-6 text-tabaco/75">El negocio todavía no lo escribe. Administración lo captura en Programa.</p>}
      </section>

      {claim.pendingRewards.length > 0 ? (
        <section aria-labelledby="pendientes-visita" className="rounded-3xl bg-papel p-5">
          <h2 id="pendientes-visita" className="text-lg text-tabaco">Ya tiene por canjear</h2>
          <PendingRewards rewards={claim.pendingRewards} total={claim.rewardsBalance} />
          <p className="text-sm text-tabaco/75">Para canjear, el cliente debe mostrar su código de canje.</p>
        </section>
      ) : null}

      <div className={ACTION_BAR}>
        {phase.error ? <Notice tone="error" title={phase.error.error} /> : null}
        {holdExpired && !unknown ? <Notice tone="error" title="El apartado venció. Pide al cliente un código nuevo." /> : null}
        {max > 1 ? (
          <fieldset disabled={phase.submitting || unknown || restart || blocked} className="disabled:opacity-60">
            <legend className="mb-1 px-1 text-sm font-semibold text-tabaco">¿Cuántos sellos?</legend>
            <div className="flex gap-2">
              {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
                <label key={n} className="relative flex-1">
                  <input type="radio" name="sellos" value={n} checked={quantity === n} onChange={() => setPhase({ ...phase, quantity: n })} className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                  <span aria-hidden="true" className="grid min-h-12 place-items-center rounded-2xl border border-tabaco/25 text-xl font-bold tabular-nums text-tabaco peer-checked:border-tabaco peer-checked:bg-tabaco peer-checked:text-crema peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-arcilla">{n}</span>
                  <span className="sr-only">{stampsText(n)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <p className="px-1 text-sm text-tabaco" aria-live="polite">
          {waited ? "Ya puede sumar. " : ""}{blocked ? "Todavía no puede sumar otro sello. Canjear sí se puede, con su código de canje" : preview ? capitalize(describeEarnPreview(preview, claim.stampsBalance, claim.stampsRequired)) : "Los sellos se calculan al registrar"}.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => cancel(claim)} disabled={phase.submitting} className="btn min-h-14 border border-tabaco/25 px-4 text-tabaco">
            {restart ? "Salir" : "Cancelar"}
          </button>
          {restart ? (
            <button type="button" onClick={() => cancel(claim)} className="btn btn-oscuro min-h-14 flex-1">
              Escanear de nuevo
            </button>
          ) : (
            <button type="button" onClick={submitStamp} disabled={phase.submitting || blocked} className="btn btn-oscuro min-h-14 flex-1 text-lg disabled:cursor-not-allowed disabled:opacity-60">
              {phase.submitting ? "Registrando…" : phase.error ? "Reintentar" : action}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Con el reloj de este equipo se mide solo cuánto falta; la hora la da la base, que vuelve a decidir al sumar. */
function blockedUntil(claim: Claim, receivedAt: number): number | null {
  const limit = claim.earnLimit;
  if (!limit?.blocked) return null;
  const seconds = limit.availableInSeconds ?? (limit.blocked === "too_soon" ? limit.retryAfterSeconds : null);
  return seconds === null ? Number.POSITIVE_INFINITY : receivedAt + seconds * 1000;
}
const isBlocked = (until: number | null, now: number) => until !== null && now < until;
/** Si la regla bajó de sellos, el saldo puede pasar de lo que se pide: nunca «4 de 3». */
const progress = (balance: number, required: number) => balance < required ? `${balance} de ${stampsText(required)}` : "Completa: su premio sale en su próxima visita";
const maxPerVisit = (claim: Claim) => Math.max(1, claim.earnPreview.length);
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Una petición colgada no deja la pantalla en «Registrando…»: pasado el tiempo se ofrece repetirla. */
function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), REQUEST_TIMEOUT_MS); })])
    .finally(() => clearTimeout(timer));
}
