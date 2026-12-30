/**
 * Cuándo consulta la tarjeta del cliente su estado en el servidor.
 *  - Cada 3 s mientras hay algo que esperar; cada 5 s si pasan 30 s sin cambios.
 *  - Nunca con la pestaña oculta; al volver, de inmediato.
 *  - Nunca dos a la vez, y como máximo 20 por minuto pase lo que pase.
 *  - Ante errores espera 6, 12, 24 y 30 s.
 */
export const POLL = {
  fastMs: 3_000,
  slowMs: 5_000,
  quietAfterMs: 30_000,
  maxPerMinute: 20,
  retryMaxMs: 30_000,
  timeoutMs: 10_000,
} as const;

const MINUTE = 60_000;

/** Sobrevive a los cambios de pantalla, para que renovar el QR no reinicie el límite ni la espera. */
export type PollMemory = { starts: number[]; quietSince: number; failures: number };

export const createPollMemory = (now: number): PollMemory => ({ starts: [], quietSince: now, failures: 0 });

/**
 * `watch`: QR visible. `urgent`: ya lo escanearon, el resultado es inminente y no se espacia.
 * `on-return`: QR vencido o en pausa; solo una consulta cuando la persona vuelve a la pestaña.
 */
export type PollMode = "watch" | "urgent" | "on-return";

/** Primer momento permitido por el máximo por minuto. */
function withinLimit(memory: PollMemory, at: number): number {
  const oldest = memory.starts.at(-POLL.maxPerMinute);
  return oldest === undefined ? at : Math.max(at, oldest + MINUTE);
}

export function nextPollAt(memory: PollMemory, mode: PollMode, now: number): number {
  const last = memory.starts.at(-1);
  if (last === undefined) return now;
  const quiet = now - memory.quietSince >= POLL.quietAfterMs;
  const interval = memory.failures > 0
    ? Math.min(POLL.retryMaxMs, POLL.fastMs * 2 ** memory.failures)
    : quiet && mode !== "urgent" ? POLL.slowMs : POLL.fastMs;
  return withinLimit(memory, Math.max(now, last + interval));
}

/** Lo que el sondeo necesita saber de la página (en el navegador, `browserPage`). */
export type PollPage = { visible: () => boolean; subscribe: (onChange: () => void) => () => void };

export const browserPage: PollPage = {
  visible: () => document.visibilityState === "visible",
  subscribe(onChange) {
    document.addEventListener("visibilitychange", onChange);
    window.addEventListener("online", onChange);
    return () => {
      document.removeEventListener("visibilitychange", onChange);
      window.removeEventListener("online", onChange);
    };
  },
};

/** `busy`: hay una consulta en curso o por salir al volver a la pestaña. */
export type CardPoller = { busy: () => boolean; stop: () => void };

/** Arranca el sondeo. `check` consulta una vez y devuelve si el servidor respondió bien. */
export function startCardPoller({ memory, mode, page, check }: {
  memory: PollMemory;
  mode: PollMode;
  page: PollPage;
  check: (signal: AbortSignal) => Promise<boolean>;
}): CardPoller {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | null = null;
  let stopped = false;
  let returning = false;

  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    request?.abort();
    request = null;
    returning = false;
  };

  const scheduleAt = (at: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), Math.max(0, at - Date.now()));
  };

  async function run() {
    timer = undefined;
    returning = false;
    if (stopped || request || !page.visible()) return;
    const current = new AbortController();
    request = current;
    memory.starts = [...memory.starts, Date.now()].slice(-POLL.maxPerMinute);
    const deadline = setTimeout(() => current.abort(), POLL.timeoutMs);
    let ok = false;
    try {
      ok = await check(current.signal);
    } catch {
      // Sin conexión o tiempo agotado: cuenta como error y alarga la espera.
    }
    clearTimeout(deadline);
    // Otra pantalla, o la pestaña se ocultó, ya canceló esta consulta.
    if (request !== current) return;
    request = null;
    memory.failures = ok ? 0 : memory.failures + 1;
    if (!stopped && mode !== "on-return") scheduleAt(nextPollAt(memory, mode, Date.now()));
  }

  const unsubscribe = page.subscribe(() => {
    if (stopped) return;
    if (!page.visible()) return cancel();
    if (request) return;
    memory.quietSince = Date.now();
    returning = true;
    scheduleAt(withinLimit(memory, Date.now()));
  });

  if (mode !== "on-return" && page.visible()) scheduleAt(nextPollAt(memory, mode, Date.now()));

  return {
    busy: () => request !== null || returning,
    stop() {
      stopped = true;
      cancel();
      unsubscribe();
    },
  };
}
