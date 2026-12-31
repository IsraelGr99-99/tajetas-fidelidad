"use client";

import { type ChangeEvent, useActionState, useEffect, useRef, useState } from "react";
import { saveCardTheme, type CardThemeState } from "@/actions/card-theme";
import { PassportCard } from "@/components/loyalty/PassportCard";
import { useHydrated } from "@/components/ui/useHydrated";
import { useKeptForm } from "@/components/ui/useKeptForm";
import { contrastRatio, type CardTheme } from "@/domain/loyalty/branding";
import { LOGO_FAILED_MESSAGE, prepareLogo } from "@/lib/images/shrink";

const initialState: CardThemeState = { ok: false, message: "" };
type Logo = { file: File; url: string; name: string; reduced: boolean };

/** `locked`: el programa está en pausa y la base rechazaría el cambio; la página explica por qué. */
export function CardThemeForm({ initial, locked = false }: { initial: CardTheme; locked?: boolean }) {
  const [logo, setLogo] = useState<Logo | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  // Un archivo elegido antes de hidratar no dispararía `onChange` y se perdería sin aviso.
  const hydrated = useHydrated();
  const [preparing, setPreparing] = useState(false);
  // Solo cuenta la última imagen elegida, aunque una anterior tarde más en prepararse.
  const attempt = useRef(0);
  const [state, action, pending] = useActionState(async (previous: CardThemeState, data: FormData): Promise<CardThemeState> => {
    data.delete("logo");
    if (logo && data.get("intent") !== "remove-logo") data.set("logo", logo.file);
    try {
      const result = await saveCardTheme(previous, data);
      if (result.ok) setLogo(null);
      return result;
    } catch {
      // Sin red, o si Next rechaza el envío por su tamaño: un mensaje en vez de tumbar la pantalla.
      return { ok: false, message: LOGO_FAILED_MESSAGE };
    }
  }, initialState);
  const form = useKeptForm(state, action, "logo");
  const [background, setBackground] = useState(initial.background);
  const [secondary, setSecondary] = useState(initial.secondary);
  const [text, setText] = useState(initial.text);
  const contrastOk = contrastRatio(background, text) >= 4.5;
  const accentOk = contrastRatio(background, secondary) >= 3;
  const blocked = pending || preparing || !contrastOk || !accentOk;

  const logoUrl = logo?.url;
  useEffect(() => () => { if (logoUrl) URL.revokeObjectURL(logoUrl); }, [logoUrl]);

  async function chooseLogo(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    const mine = ++attempt.current;
    setLogo(null);
    setLogoError(null);
    if (!file) return setPreparing(false);
    setPreparing(true);
    const result = await prepareLogo(file);
    if (mine !== attempt.current) return;
    setPreparing(false);
    if (result.ok) return setLogo({ file: result.file, url: URL.createObjectURL(result.file), name: file.name, reduced: result.reduced });
    input.value = "";
    setLogoError(result.message);
  }

  return <section aria-labelledby="diseno-tarjeta" className="workspace-card p-5 sm:p-7">
    <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_minmax(16rem,0.85fr)]">
      <div className="min-w-0">
        <p className="workspace-kicker">Identidad de tu negocio</p>
        <h2 id="diseno-tarjeta" className="mt-2 text-2xl font-bold text-slate-950">Diseña tu tarjeta</h2>
        <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600">Tu logo y colores se aplican a todas las tarjetas, incluidas las de clientes ya registrados. Los sellos y recompensas no cambian.</p>
        <form {...form} className="mt-6">
          <fieldset disabled={locked} aria-describedby={locked ? "programa-en-pausa" : undefined} className="grid min-w-0 gap-5 disabled:opacity-60">
            <legend className="sr-only">Logo y colores</legend>
            <label className="grid min-w-0 gap-2 text-sm font-semibold text-slate-800">Logo del negocio
              <input name="logo" type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseLogo} disabled={pending || !hydrated} aria-invalid={logoError ? true : undefined} aria-describedby="logo-estado" className="min-h-12 w-full min-w-0 rounded-xl border border-slate-200 bg-white p-2 text-sm font-normal file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:font-semibold file:text-blue-800" />
              <span className="text-xs font-normal text-slate-600">Opcional · JPG, PNG o WebP · si pesa mucho, la reducimos aquí</span>
            </label>
            <div id="logo-estado" aria-live="polite" className="text-sm leading-6 empty:hidden">
              {preparing ? <p className="text-slate-700">Preparando tu imagen…</p>
                : logoError ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-900">{logoError}</p>
                : logo ? <p className="break-words rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-blue-950"><strong>{logo.name}</strong> {logo.reduced ? "era muy grande y la redujimos. Revísala" : "está lista. Mírala"} en la tarjeta de ejemplo y toca «Guardar diseño».</p>
                : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              {([
                ["background", "Fondo", background, setBackground],
                ["secondary", "Acento", secondary, setSecondary],
                ["text", "Texto", text, setText],
              ] as const).map(([name, label, value, setter]) => <label key={name} className="grid gap-2 text-sm font-semibold text-slate-800">{label}
                <span className="flex min-h-12 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
                  <input name={name} type="color" value={value} onChange={(event) => setter(event.target.value)} className="h-9 w-10 cursor-pointer rounded border-0 bg-transparent" />
                  <span className="font-mono text-xs uppercase text-slate-600">{value}</span>
                </span>
              </label>)}
            </div>
            {!contrastOk && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">El texto necesita más contraste con el fondo para poder leerse.</p>}
            {!accentOk && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">El acento necesita destacar más sobre el fondo.</p>}
            {state.message && <p role={state.ok ? "status" : "alert"} className={`rounded-xl px-4 py-3 text-sm ${state.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>{state.message}</p>}
            <div className="flex flex-wrap gap-3">
              <button type="submit" disabled={blocked} className="workspace-action disabled:cursor-not-allowed disabled:opacity-50">{pending ? "Guardando…" : "Guardar diseño"}</button>
              {initial.logoUrl && <button type="submit" name="intent" value="remove-logo" disabled={blocked} className="workspace-action-secondary">Quitar logo</button>}
            </div>
          </fieldset>
        </form>
      </div>
      <div className="flex items-center justify-center rounded-[2rem] bg-slate-100/70 p-5">
        <PassportCard sample className="w-full max-w-sm" theme={{ ...initial, logoUrl: logoUrl ?? initial.logoUrl, background, secondary, text }} stampsBalance={3} stampsRequired={5} rewardsAvailable={0} rewardDescription="Tu recompensa" />
      </div>
    </div>
  </section>;
}
