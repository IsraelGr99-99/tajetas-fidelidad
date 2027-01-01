"use client";

import { useRouter } from "next/navigation";
import { type ComponentProps, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type QrResult, issueQrAction } from "@/app/tarjeta/actions";
import { PassportCard } from "@/components/loyalty/PassportCard";
import { browserPage, createPollMemory, startCardPoller } from "@/domain/customer/card-polling";
import { type CardStatus, describeCardChange } from "@/domain/customer/card-status";
import { type ProgramState, customerNotice } from "@/domain/subscription/subscription";
import { type CardTheme, readableTextOn } from "@/domain/loyalty/branding";

type Purpose = "identify" | "redeem";
type View =
  | { state: "loading"; purpose: Purpose }
  | { state: "ready"; purpose: Purpose; svg: string; expiresAt: number; ref: string }
  | { state: "scanned"; purpose: Purpose; until: number }
  | { state: "celebrate"; message: string; detail: string; before: number; after: number; required: number; rewards: number; nextReward: string | null; reward: boolean }
  | { state: "paused"; purpose: Purpose }
  | { state: "confirm_redeem" }
  /** No se suman sellos: sin código de visita; si hay recompensas y se permite, se ofrece canjear. */
  | { state: "resting" }
  | { state: "error"; message: string };

/** Renovaciones automáticas seguidas (~10 min) antes de pausar, para no agotar el límite de códigos. */
const MAX_AUTO_REFRESH = 4;
/** El personal aparta la tarjeta 5 min al escanear; pasado ese tiempo ya no hay nada que esperar. */
const HOLD_MS = 5 * 60_000 + 5_000;

/**
 * QR de la tarjeta: aparece solo al abrir la página, se renueva mientras la
 * pantalla está visible y detecta cuando el personal lo escanea y registra el
 * sello o el canje, para mostrar el resultado sin recargar.
 */
export function CardQr({
  cardId,
  cardVersion,
  rewardsAvailable,
  stampsBalance,
  stampsRequired,
  nextReward,
  theme,
  program = "open",
}: {
  cardId: string;
  /** Versión de la tarjeta con la que se dibujó la página. */
  cardVersion: number | null;
  rewardsAvailable: number;
  stampsBalance: number;
  stampsRequired: number;
  /** Recompensa ganada que se canjea primero. */
  nextReward: string | null;
  theme: CardTheme;
  program?: ProgramState;
}) {
  const router = useRouter();
  const [view, setView] = useState<View>(program === "open" ? { state: "loading", purpose: "identify" } : { state: "resting" });
  const refreshes = useRef(0);
  /** Solo cuenta el último código pedido: uno que llega tarde no borra lo que el cliente abrió mientras tanto. */
  const latest = useRef(0);
  // Última versión vista de la tarjeta; un cambio posterior significa un movimiento nuevo.
  const version = useRef<number | null>(cardVersion);
  const [memory] = useState(() => createPollMemory(Date.now()));
  const polling = useRef(memory);
  const lastStamps = useRef(stampsBalance);
  const lastRewards = useRef(rewardsAvailable);
  const [seconds, setSeconds] = useState(0);

  const request = useCallback(
    async (purpose: Purpose, automatic = false) => {
      if (!automatic) {
        refreshes.current = 0;
        polling.current.quietSince = Date.now();
      }
      const mine = ++latest.current;
      setView({ state: "loading", purpose });
      let r: QrResult;
      try {
        r = await issueQrAction({ cardId, purpose });
      } catch {
        if (mine !== latest.current) return;
        return setView({ state: "error", message: "No hay conexión. Revisa tu internet." });
      }
      if (mine !== latest.current) return;
      if (!r.ok) return setView({ state: "error", message: r.error });
      setView({ state: "ready", purpose: r.purpose, svg: r.svg, expiresAt: Date.parse(r.expiresAt), ref: r.ref });
    },
    [cardId],
  );

  // Al abrir: QR listo sin tocar nada (el estado inicial ya es "cargando").
  useEffect(() => {
    if (program !== "open") return;
    let cancelled = false;
    const mine = ++latest.current;
    const stale = () => cancelled || mine !== latest.current;
    issueQrAction({ cardId, purpose: "identify" })
      .then((r) => {
        if (stale()) return;
        if (r.ok) setView({ state: "ready", purpose: r.purpose, svg: r.svg, expiresAt: Date.parse(r.expiresAt), ref: r.ref });
        else setView({ state: "error", message: r.error });
      })
      .catch(() => !stale() && setView({ state: "error", message: "No hay conexión. Revisa tu internet." }));
    return () => {
      cancelled = true;
    };
  }, [cardId, program]);

  // Sondeo del estado (ver `card-polling.ts`), cuenta regresiva y renovación.
  useEffect(() => {
    if (view.state !== "ready" && view.state !== "scanned" && view.state !== "paused") return;
    const current = view;

    const apply = (s: CardStatus) => {
      if (version.current === null) {
        version.current = s.version;
        lastStamps.current = s.stampsBalance;
        lastRewards.current = s.rewardsBalance;
      } else if (s.version !== version.current) {
        version.current = s.version;
        const required = s.stampsRequired ?? stampsRequired;
        const reward = s.rewardsBalance > lastRewards.current;
        // Si completó la tarjeta, el sello que la cerró se dibuja antes de pasar a la recompensa.
        const before = reward ? Math.min(lastStamps.current, required) : lastStamps.current;
        const after = reward ? required : s.stampsBalance;
        const { title, detail } = describeCardChange(s);
        setView({ state: "celebrate", message: title, detail, before, after, required, rewards: s.rewardsBalance, nextReward: s.nextReward, reward });
        lastStamps.current = s.stampsBalance;
        lastRewards.current = s.rewardsBalance;
        router.refresh();
      } else if (current.state === "ready" && s.tokenState === "scanned") {
        const now = Date.now();
        polling.current.quietSince = now;
        setView({ state: "scanned", purpose: current.purpose, until: now + HOLD_MS });
      }
    };

    const poller = startCardPoller({
      memory: polling.current,
      mode: current.state === "ready" ? "watch" : current.state === "scanned" ? "urgent" : "on-return",
      page: browserPage,
      check: async (signal) => {
        const res = await fetch("/api/tarjeta/estado", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cardId, ref: current.state === "ready" ? current.ref : null }),
          cache: "no-store",
          signal,
        });
        if (!res.ok) return false;
        const status = (await res.json()) as CardStatus;
        if (!signal.aborted) apply(status);
        return true;
      },
    });
    if (current.state === "paused") return () => poller.stop();

    const tick = () => {
      if (current.state === "scanned") {
        if (Date.now() >= current.until) setView({ state: "paused", purpose: current.purpose });
        return;
      }
      const left = Math.max(0, Math.ceil((current.expiresAt - Date.now()) / 1000));
      setSeconds(left);
      // Con la pestaña oculta no se renueva; al volver, primero se mira si ya hubo un movimiento.
      if (left > 5 || document.visibilityState !== "visible" || poller.busy()) return;
      if (refreshes.current < MAX_AUTO_REFRESH) {
        refreshes.current += 1;
        void request(current.purpose, true);
      } else setView({ state: "paused", purpose: current.purpose });
    };
    const id = setInterval(tick, 1000);
    tick();
    return () => {
      clearInterval(id);
      poller.stop();
    };
  }, [view, cardId, request, router, stampsRequired]);

  /** Cambia de pantalla y deja sin efecto el código que siguiera en camino. */
  const show = (next: View) => {
    latest.current += 1;
    setView(next);
  };
  /** Punto de partida: el código de visita, o el aviso si por ahora no se suman sellos. */
  const goHome = () => (program === "open" ? void request("identify") : show({ state: "resting" }));
  const notice = customerNotice(program, rewardsAvailable);
  const isRedeem = (view.state === "ready" || view.state === "loading" || view.state === "scanned") && view.purpose === "redeem";

  // Los colores del negocio cumplen AA entre sí, así que aquí el texto nunca se atenúa. El canje se ve distinto a propósito.
  const colors = isRedeem ? { background: "var(--color-arcilla-texto)", color: "var(--color-crema)" } : { background: theme.background, color: theme.text };
  const main = isRedeem ? undefined : { backgroundColor: theme.secondary, color: readableTextOn(theme.secondary) };
  return (
    <section
      aria-labelledby="qr-titulo"
      className="relative rounded-[2rem] p-4 transition-colors duration-500 sm:p-8 [&_:focus-visible]:outline-current"
      style={{ ...colors, boxShadow: "inset 0 0 0 1px color-mix(in srgb, currentColor 20%, transparent)" }}
    >
      {/* Muescas de pase de abordar */}
      <span aria-hidden="true" className="absolute -left-3 top-24 h-6 w-6 rounded-full bg-[#f3f6fb]" />
      <span aria-hidden="true" className="absolute -right-3 top-24 h-6 w-6 rounded-full bg-[#f3f6fb]" />
      <div className="flex items-center justify-between gap-3">
        <h2 id="qr-titulo" className="text-xl sm:text-2xl">
          {isRedeem ? "Código para canjear" : notice ? "Tu tarjeta" : "Muestra este código al pagar"}
        </h2>
        {view.state === "ready" ? (
          <span className="shrink-0 rounded-full border border-current px-3 py-1 text-xs font-semibold tabular-nums" aria-live="off">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          </span>
        ) : null}
      </div>

      {view.state === "loading" || view.state === "ready" ? (
        <div className="mt-3 sm:mt-5">
          <div className="mx-auto grid aspect-square w-full max-w-64 place-items-center overflow-hidden rounded-3xl bg-papel p-3 [&_svg]:h-auto [&_svg]:w-full">
            {view.state === "ready" ? (
              <div
                className="w-full"
                role="img"
                aria-label={isRedeem ? "Código QR de canje" : "Código QR de tu tarjeta"}
                // SVG generado en el servidor por la librería `qrcode` a partir de un token aleatorio.
                dangerouslySetInnerHTML={{ __html: view.svg }}
              />
            ) : (
              <span role="status" className="text-sm text-tabaco/75">
                Generando…
              </span>
            )}
          </div>
          <p className="mt-4 text-center text-sm">
            {isRedeem ? "Muéstralo cuando vayas a recibir tu recompensa." : "Cambia cada 2 minutos y solo sirve una vez."}
          </p>
          {isRedeem ? (
            <button type="button" onClick={goHome} className="mx-auto mt-3 block min-h-11 px-3 text-sm underline underline-offset-4">
              {program === "open" ? "Volver al código normal" : "Volver"}
            </button>
          ) : rewardsAvailable > 0 ? (
            <button type="button" onClick={() => show({ state: "confirm_redeem" })} style={main} className="btn btn-primario mt-5 w-full">
              Canjear mi recompensa
            </button>
          ) : null}
        </div>
      ) : null}

      {view.state === "scanned" ? (
        <div role="status" className="mt-5 rounded-3xl border border-current p-6 text-center">
          <p className="font-display text-2xl">Código escaneado</p>
          <p className="mt-2">{view.purpose === "redeem" ? "El personal está preparando tu recompensa…" : "El personal está registrando tu visita…"}</p>
          <button type="button" onClick={goHome} className="mt-3 min-h-11 px-3 text-sm underline underline-offset-4">
            ¿No se registró? Mostrar un código nuevo
          </button>
        </div>
      ) : null}

      {view.state === "celebrate" ? (
        <Celebration view={view} theme={theme} program={program}>
          <button type="button" onClick={goHome} style={main} className="btn btn-primario w-full">
            Listo
          </button>
        </Celebration>
      ) : null}

      {view.state === "confirm_redeem" ? (
        <div role="group" aria-labelledby="confirmar-canje" className="mt-5 rounded-2xl border border-current p-5">
          <p id="confirmar-canje" className="font-semibold">
            ¿Canjear 1 recompensa ahora?
          </p>
          {nextReward ? <p className="mt-2 break-words font-display text-xl">{nextReward}</p> : null}
          {rewardsAvailable > 1 ? <p className="mt-1 text-sm leading-6">Es la primera que ganaste. Las demás se quedan en tu tarjeta.</p> : null}
          <p className="mt-2 text-sm leading-6">Se genera un código de canje. Muéstralo al personal al recibir tu recompensa.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={() => request("redeem")} style={main} className="btn btn-primario">
              Sí, canjear
            </button>
            <button type="button" onClick={goHome} className="btn border border-current">
              Ahora no
            </button>
          </div>
        </div>
      ) : null}

      {view.state === "resting" && notice ? (
        <div className="mt-5">
          <p className="font-semibold">{notice.title}</p>
          <p className="mt-1 leading-7">{notice.detail}</p>
          {program === "redeem_only" && rewardsAvailable > 0 ? (
            <button type="button" onClick={() => show({ state: "confirm_redeem" })} style={main} className="btn btn-primario mt-5 w-full">
              Canjear mi recompensa
            </button>
          ) : null}
        </div>
      ) : null}

      {view.state === "paused" ? (
        <div className="mt-5 text-center">
          <p className="leading-7">Pausamos el código para cuidar tu tarjeta.</p>
          <button type="button" onClick={() => request(view.purpose)} style={main} className="btn btn-primario mt-4 w-full">
            Mostrar código
          </button>
        </div>
      ) : null}

      {view.state === "error" ? (
        <div className="mt-5">
          <p role="alert" className="rounded-xl bg-crema px-4 py-3 text-sm text-alerta">
            {view.message}
          </p>
          <button type="button" onClick={goHome} className="btn border border-current mt-4 w-full">
            Reintentar
          </button>
        </div>
      ) : null}
    </section>
  );
}

type CelebrateView = Extract<View, { state: "celebrate" }>;

/** El sello recién puesto. Sin la portada: el avance debe verse sin desplazarse. */
export function Celebration({ view, theme, program, children }: { view: Omit<CelebrateView, "state">; theme: CardTheme; program: ComponentProps<typeof PassportCard>["program"]; children: ReactNode }) {
  return (
    <div role="status" className="mt-5 space-y-4">
      <div className="text-center">
        <p className="font-display text-3xl">{view.message}</p>
        <p className="mt-1">{view.detail}</p>
      </div>
      <PassportCard
        theme={theme}
        hideCover
        program={program}
        stampsBalance={view.after}
        stampsRequired={view.required}
        rewardsAvailable={view.rewards}
        rewardDescription={view.nextReward ?? "Tu recompensa"}
        highlightFrom={view.after > view.before ? view.before : view.after}
        highlightReward={view.reward}
      />
      {children}
    </div>
  );
}
