import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POLL, type PollMode, createPollMemory, startCardPoller } from "./card-polling";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Simula la página y un servidor que tarda `latency` ms; anota cuándo sale cada consulta. */
function setup({ mode = "watch" as PollMode, latency = 100, memory = createPollMemory(0) } = {}) {
  let visible = true;
  const listeners = new Set<() => void>();
  const server = { ok: true, throws: false, latency };
  const starts: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const check = (signal: AbortSignal) =>
    new Promise<boolean>((resolve, reject) => {
      starts.push(Date.now());
      maxInFlight = Math.max(maxInFlight, (inFlight += 1));
      const finish = (end: () => void) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        inFlight -= 1;
        end();
      };
      const onAbort = () => finish(() => reject(new Error("cancelada")));
      const timer = setTimeout(() => finish(() => (server.throws ? reject(new Error("red")) : resolve(server.ok))), server.latency);
      signal.addEventListener("abort", onAbort);
    });
  const start = (m: PollMode) =>
    startCardPoller({
      memory, mode: m, check,
      page: { visible: () => visible, subscribe: (cb) => { listeners.add(cb); return () => listeners.delete(cb); } },
    });
  return {
    starts, server, memory, start, listeners,
    poller: start(mode),
    maxInFlight: () => maxInFlight,
    show(value: boolean) {
      visible = value;
      for (const cb of [...listeners]) cb();
    },
    during: (from: number, to: number) => starts.filter((t) => t >= from && t < to).length,
  };
}
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("frecuencia", () => {
  test("cada 3 s al principio y cada 5 s tras 30 s sin cambios: 16 consultas el primer minuto y luego 12", async () => {
    const t = setup();
    await advance(60_000 - 1);
    expect(t.starts.slice(0, 4)).toEqual([0, 3000, 6000, 9000]);
    expect(t.starts).toHaveLength(16);
    await advance(60_000);
    expect(t.during(60_000, 120_000)).toBe(12);
  });

  test("tras el escaneo no se espacia, y ninguna ventana de un minuto pasa de 20", async () => {
    const t = setup({ mode: "urgent" });
    await advance(5 * 60_000);
    const gaps = t.starts.slice(1).map((s, i) => s - t.starts[i]);
    expect(Math.max(...gaps)).toBe(POLL.fastMs);
    for (const s of t.starts) expect(t.during(s, s + 60_000)).toBeLessThanOrEqual(20);
  });

  test("cambiar de pantalla no reinicia el límite ni consulta antes de tiempo", async () => {
    const t = setup();
    await advance(1000);
    t.poller.stop();
    t.start("urgent");
    await advance(1999);
    expect(t.starts).toEqual([0]);
    await advance(1);
    expect(t.starts).toEqual([0, 3000]);
  });

  test("nunca hay dos consultas a la vez, aunque el servidor tarde más que el intervalo", async () => {
    const t = setup({ latency: 7000 });
    await advance(40_000);
    expect(t.maxInFlight()).toBe(1);
    expect(t.starts.slice(0, 3)).toEqual([0, 7001, 14_002]);
  });
});

describe("pestaña oculta y regreso", () => {
  test("cero consultas oculta e inmediata al volver", async () => {
    const t = setup();
    await advance(4000);
    t.show(false);
    const before = t.starts.length;
    await advance(10 * 60_000);
    expect(t.starts).toHaveLength(before);
    t.show(true);
    expect(t.poller.busy()).toBe(true);
    await advance(0);
    expect(t.starts.at(-1)).toBe(604_000);
    await advance(3000);
    expect(t.starts.at(-1)).toBe(607_000);
  });

  test("ocultarla cancela la consulta en curso y no programa otra", async () => {
    const t = setup({ latency: 2000 });
    await advance(500);
    t.show(false);
    await advance(60_000);
    expect(t.starts).toEqual([0]);
    expect(t.memory.failures).toBe(0);
  });

  test("abierta en segundo plano no consulta hasta que se ve", async () => {
    const t = setup();
    t.poller.stop();
    t.show(false);
    t.start("watch");
    await advance(30_000);
    expect(t.starts).toHaveLength(0);
    t.show(true);
    await advance(0);
    expect(t.starts).toEqual([30_000]);
  });

  test("alternar la pestaña sin parar no rebasa 20 por minuto", async () => {
    const t = setup({ latency: 10 });
    for (let i = 0; i < 1200; i += 1) {
      t.show(i % 2 === 1);
      await advance(100);
    }
    for (const s of t.starts) expect(t.during(s, s + 60_000)).toBeLessThanOrEqual(20);
  });

  test("con el QR vencido o en pausa: cero, salvo una al volver", async () => {
    const t = setup({ mode: "on-return" });
    await advance(120_000);
    expect(t.starts).toHaveLength(0);
    t.show(false);
    await advance(5000);
    t.show(true);
    await advance(120_000);
    expect(t.starts).toEqual([125_000]);
  });
});

describe("errores y cierre", () => {
  test("espera creciente hasta 30 s y vuelve al ritmo normal al recuperarse", async () => {
    const t = setup({ latency: 0 });
    t.server.throws = true;
    await advance(6000 + 12_000 + 24_000 + 30_000 + 30_000);
    expect(t.starts).toEqual([0, 6000, 18_000, 42_000, 72_000, 102_000]);
    t.server.throws = false;
    await advance(30_000);
    expect(t.memory.failures).toBe(0);
    await advance(5000);
    expect(t.starts.slice(-2)).toEqual([132_000, 137_000]);
  });

  test("una respuesta de rechazo también cuenta como error", async () => {
    const t = setup({ latency: 0 });
    t.server.ok = false;
    await advance(5999);
    expect(t.starts).toEqual([0]);
  });

  test("una consulta colgada se corta a los 10 s", async () => {
    const t = setup({ latency: 10 * 60_000 });
    await advance(POLL.timeoutMs);
    expect(t.poller.busy()).toBe(false);
    expect(t.memory.failures).toBe(1);
  });

  test("al detenerlo no queda ningún temporizador ni suscripción", async () => {
    const t = setup();
    await advance(3050);
    t.poller.stop();
    await advance(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(t.listeners.size).toBe(0);
  });
});
