"use client";

import { type ChangeEvent, useActionState, useEffect, useRef, useState } from "react";
import { saveCardTheme, type CardThemeState } from "@/actions/card-theme";
import { StampMark } from "@/components/loyalty/StampMark";
import { useHydrated } from "@/components/ui/useHydrated";
import { useKeptForm } from "@/components/ui/useKeptForm";
import { type CardColors, type CardTheme, PALETTES, STAMP_ICONS, STAMP_ICON_LABELS, accentStandsOut, fixContrast, readableTextOn, textReads } from "@/domain/loyalty/branding";
import { type CoverSource, LOGO_FAILED_MESSAGE, LOGO_UNREADABLE_MESSAGE, type WideLogoFacts, coverCrop, cropCover, prepareCover, prepareLogo, prepareWideLogo, wideLogoAdvice } from "@/lib/images/shrink";
import { CARD_IMAGES, type CardImage } from "@/lib/images/sizes";
import { DesignPreview, type PreviewContext } from "./DesignPreview";
import { ImageField, type ImageState } from "./ImageField";

const initialState: CardThemeState = { ok: false, message: "" };
/** Una imagen elegida (`file`), quitada (`file` nulo) o sin cambios (ausente). */
type Change = { file: File; url: string } | { file: null; url: null };
type Changes = Partial<Record<CardImage, Change>>;
/** El envío completo no puede pasar de 3 MB (next.config.mjs); se deja margen para los demás campos. */
const MAX_TOTAL_BYTES = 2.8 * 1024 * 1024;
const TOO_MUCH = "Tus imágenes pesan demasiado para guardarse juntas. Deshaz una, guarda, y después sube la otra.";
const SAVED_URL = { logo: "logoUrl", wide_logo: "wideLogoUrl", cover: "coverUrl" } as const;

/** `locked`: el programa está en pausa y la base rechazaría el cambio; la página explica por qué. */
export function CardThemeForm({ initial, context, locked = false }: { initial: CardTheme; context: PreviewContext; locked?: boolean }) {
  const [changes, setChanges] = useState<Changes>({});
  const [errors, setErrors] = useState<Partial<Record<CardImage, string>>>({});
  const [preparing, setPreparing] = useState<Partial<Record<CardImage, boolean>>>({});
  const [facts, setFacts] = useState<WideLogoFacts | null>(null);
  const [cover, setCover] = useState<{ source: CoverSource; position: number } | null>(null);
  const [colors, setColors] = useState<CardColors>({ background: initial.background, secondary: initial.secondary, text: initial.text });
  const [stampIcon, setStampIcon] = useState(initial.stampIcon);
  // Un archivo elegido antes de hidratar no dispararía `onChange` y se perdería sin aviso.
  const hydrated = useHydrated();
  // Solo cuenta la última imagen elegida en cada lugar, aunque una anterior tarde más en prepararse.
  const attempts = useRef<Record<CardImage, number>>({ logo: 0, wide_logo: 0, cover: 0 });

  const [state, action, pending] = useActionState(async (previous: CardThemeState, data: FormData): Promise<CardThemeState> => {
    let total = 0;
    for (const kind of CARD_IMAGES) {
      data.delete(kind);
      const change = changes[kind];
      if (change?.file) {
        data.set(kind, change.file);
        total += change.file.size;
      } else if (change) data.append("remove", kind);
    }
    if (total > MAX_TOTAL_BYTES) return { ok: false, message: TOO_MUCH };
    try {
      const result = await saveCardTheme(previous, data);
      if (result.ok) {
        setChanges({});
        setFacts(null);
        setCover(null);
      }
      return result;
    } catch {
      // Sin red, o si Next rechaza el envío por su tamaño: un mensaje en vez de tumbar la pantalla.
      return { ok: false, message: LOGO_FAILED_MESSAGE };
    }
  }, initialState);
  const form = useKeptForm(state, action, CARD_IMAGES.join(" "));

  const urls = [changes.logo?.url, changes.wide_logo?.url, changes.cover?.url];
  useRevoke(urls[0]); useRevoke(urls[1]); useRevoke(urls[2]);

  const theme: CardTheme = { ...initial, ...colors, stampIcon };
  for (const kind of CARD_IMAGES) if (changes[kind]) theme[SAVED_URL[kind]] = changes[kind].url;

  const readable = textReads(colors);
  const distinct = accentStandsOut(colors);
  const busy = Object.values(preparing).some(Boolean);
  const dirty = Object.keys(changes).length > 0 || stampIcon !== initial.stampIcon || (["background", "secondary", "text"] as const).some((key) => colors[key] !== initial[key]);
  const disabled = pending || !hydrated;

  // Cerrar o recargar con cambios sin guardar pide confirmación.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function setChange(kind: CardImage, change: Change | undefined) {
    setChanges((current) => {
      const next = { ...current };
      if (change) next[kind] = change;
      else delete next[kind];
      return next;
    });
  }

  /** Prepara la imagen; si mientras tanto se eligió otra o se deshizo, el resultado se ignora. */
  async function prepare(kind: CardImage, work: (isCurrent: () => boolean) => Promise<{ file: File } | { message: string } | null>) {
    const mine = ++attempts.current[kind];
    const isCurrent = () => mine === attempts.current[kind];
    setErrors((current) => ({ ...current, [kind]: undefined }));
    setPreparing((current) => ({ ...current, [kind]: true }));
    const result = await work(isCurrent).catch(() => ({ message: LOGO_UNREADABLE_MESSAGE }));
    if (!isCurrent()) return;
    setPreparing((current) => ({ ...current, [kind]: false }));
    if (!result) return;
    if ("file" in result) setChange(kind, { file: result.file, url: URL.createObjectURL(result.file) });
    else setErrors((current) => ({ ...current, [kind]: result.message }));
  }

  function choose(kind: CardImage, event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    void prepare(kind, async (isCurrent) => {
      if (kind === "logo") {
        const result = await prepareLogo(file);
        return result.ok ? { file: result.file } : { message: result.message };
      }
      if (kind === "wide_logo") {
        const result = await prepareWideLogo(file);
        if (!result.ok) return { message: result.message };
        if (isCurrent()) setFacts(result.facts);
        return { file: result.file };
      }
      const result = await prepareCover(file);
      if (!result.ok) return { message: result.message };
      const cropped = await cropCover(result.source, 0.5);
      if (isCurrent()) setCover({ source: result.source, position: 0.5 });
      return { file: cropped };
    });
    // Permite volver a elegir el mismo archivo después de deshacer.
    input.value = "";
  }

  function moveCover(position: number) {
    if (!cover) return;
    setCover({ ...cover, position });
    void prepare("cover", async (isCurrent) => {
      // Mientras se arrastra solo se recorta la última posición.
      await new Promise((resolve) => setTimeout(resolve, 80));
      return isCurrent() ? { file: await cropCover(cover.source, position) } : null;
    });
  }

  function undo(kind: CardImage) {
    attempts.current[kind]++;
    setPreparing((current) => ({ ...current, [kind]: false }));
    setErrors((current) => ({ ...current, [kind]: undefined }));
    setChange(kind, undefined);
    if (kind === "wide_logo") setFacts(null);
    if (kind === "cover") setCover(null);
  }

  function undoAll() {
    CARD_IMAGES.forEach(undo);
    setColors({ background: initial.background, secondary: initial.secondary, text: initial.text });
    setStampIcon(initial.stampIcon);
  }

  const imageField = (kind: CardImage) => {
    const change = changes[kind];
    const status: ImageState = change ? change.file ? "new" : "removing" : initial[SAVED_URL[kind]] ? "saved" : "none";
    return { name: kind, state: status, preparing: Boolean(preparing[kind]), error: errors[kind] ?? null, disabled };
  };
  const axis = cover ? coverCrop(cover.source.canvas.width, cover.source.canvas.height, 0).axis : null;
  const missing = [theme.logoUrl || theme.wideLogoUrl ? null : "logotipo", theme.coverUrl ? null : "foto de portada"].filter((v) => v !== null);
  const fixed = readable && distinct ? null : fixContrast(colors);

  return <section aria-labelledby="titulo-diseno" className="workspace-card p-5 sm:p-7">
    <h2 id="titulo-diseno" className="text-2xl font-bold text-slate-950">Diseña tu tarjeta</h2>
    <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Tus cambios se aplican a todas las tarjetas, incluidas las de clientes ya registrados. Los sellos y recompensas no cambian.</p>
    <div className="mt-5 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <div className="sticky top-16 z-[21] min-w-0 xl:order-2 xl:top-36"><DesignPreview theme={theme} context={context} /></div>
      <form {...form} className="min-w-0 xl:order-1 [&_:is(button,input)]:scroll-mt-84 [&_:is(button,input)]:scroll-mb-28 xl:[&_:is(button,input)]:scroll-mt-40">
        <fieldset disabled={locked} aria-describedby={locked ? "programa-en-pausa" : undefined} className="grid min-w-0 gap-9 disabled:opacity-60">
          <legend className="sr-only">Diseño de la tarjeta</legend>

          <div>
            <h3 className="text-lg font-bold text-slate-950">Colores</h3>
            <p className="mt-1 text-sm leading-6 text-slate-600">Empieza con una combinación lista. Después puedes ajustar cada color.</p>
            <div role="group" aria-label="Combinaciones listas" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {PALETTES.map((p) => {
                const chosen = p.background === colors.background && p.secondary === colors.secondary && p.text === colors.text;
                return <button key={p.name} type="button" disabled={disabled} aria-pressed={chosen} onClick={() => setColors({ background: p.background, secondary: p.secondary, text: p.text })}
                  className={`rounded-xl border p-3 text-left text-sm font-bold ring-offset-2 ${chosen ? "ring-3 ring-blue-700" : ""}`} style={{ backgroundColor: p.background, color: p.text, borderColor: `${p.text}40` }}>
                  {p.name}
                  <span aria-hidden="true" className="mt-2 flex gap-1.5">
                    {[0, 1, 2].map((dot) => <span key={dot} className="h-4 w-4 rounded-full border-2" style={{ borderColor: p.secondary, backgroundColor: dot < 2 ? p.secondary : "transparent" }} />)}
                  </span>
                </button>;
              })}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {([["background", "Fondo"], ["secondary", "Sellos"], ["text", "Texto"]] as const).map(([name, label]) => <label key={name} className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800">{label}
                <input name={name} type="color" value={colors[name]} onChange={(event) => setColors((current) => ({ ...current, [name]: event.target.value }))} className="h-11 w-14 cursor-pointer rounded border-0 bg-transparent" />
              </label>)}
            </div>
            <div aria-live="polite">
              {fixed ? <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
                <p className="font-semibold">{readable ? "Los sellos casi no se distinguen del fondo" : distinct ? "El texto no se lee bien sobre el fondo" : "Ni el texto ni los sellos se distinguen bien del fondo"}</p>
                <p>Bajo el sol o con la pantalla oscura, tus clientes no verían {readable ? "cuántos sellos llevan" : "lo que dice su tarjeta"}. Podemos ajustar el tono para que se lea bien, sin cambiar el fondo.</p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button type="button" onClick={() => setColors(fixed)} disabled={disabled} className="workspace-action">Corregir colores</button>
                  <span className="inline-flex items-center gap-2">Quedaría así:
                    <span aria-hidden="true" className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 font-bold" style={{ backgroundColor: fixed.background, color: fixed.text }}>Texto <span className="h-4 w-4 rounded-full" style={{ backgroundColor: fixed.secondary }} /></span>
                    <span className="sr-only">texto {fixed.text}, sellos {fixed.secondary}</span>
                  </span>
                </div>
              </div> : null}
            </div>
          </div>

          <fieldset>
            <legend className="text-lg font-bold text-slate-950">Dibujo del sello</legend>
            <p className="mt-1 text-sm leading-6 text-slate-600">Aparece en cada sello que gana tu cliente.</p>
            <div className="mt-3 grid grid-cols-5 gap-2">
              {STAMP_ICONS.map((icon) => <label key={icon} className="relative grid justify-items-center gap-1 text-center text-xs font-semibold text-slate-700">
                <input type="radio" name="stampIcon" value={icon} checked={stampIcon === icon} onChange={() => setStampIcon(icon)} className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-full ring-offset-2 peer-checked:ring-3 peer-checked:ring-blue-700 peer-focus-visible:outline-3 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-blue-600" style={{ backgroundColor: colors.secondary, color: readableTextOn(colors.secondary) }}><StampMark icon={icon} /></span>
                <span className="mt-1">{STAMP_ICON_LABELS[icon]}</span>
              </label>)}
            </div>
          </fieldset>

          <div>
            <h3 className="text-lg font-bold text-slate-950">Imágenes</h3>
            <p className="mt-1 text-sm leading-6 text-slate-600">Todas son opcionales. JPG, PNG o WebP; si pesan mucho, las reducimos aquí.</p>
            <div className="mt-4 grid gap-6">
              <ImageField {...imageField("logo")} onChoose={(event) => choose("logo", event)} onRemove={() => setChange("logo", { file: null, url: null })} onUndo={() => undo("logo")} title="Logotipo cuadrado" hint="Se ve en la tarjeta, junto al nombre, y en la pantalla donde tu equipo pone los sellos." empty={`Sin él se ve la inicial de tu negocio: «${theme.businessName.slice(0, 1)}».`}
                preview={theme.logoUrl ? <Picture src={theme.logoUrl} className="aspect-square w-24 rounded-2xl border border-slate-200 bg-white object-contain p-1.5" /> : null} />
              <ImageField {...imageField("wide_logo")} onChoose={(event) => choose("wide_logo", event)} onRemove={() => setChange("wide_logo", { file: null, url: null })} onUndo={() => undo("wide_logo")} title="Logotipo ancho" hint="Para logotipos alargados, con el nombre escrito. En la tarjeta, tu página y el cartel ocupa el lugar del cuadrado. Cabe completo, sin recortarse." empty={theme.logoUrl ? "Sin él se ven el logotipo cuadrado y el nombre." : "Sin él se ven la inicial y el nombre."}
                notes={facts && changes.wide_logo?.file ? wideLogoAdvice(facts, colors.background) : []}
                preview={theme.wideLogoUrl ? <div className="w-full max-w-xs rounded-2xl p-4" style={{ backgroundColor: colors.background }}><Picture src={theme.wideLogoUrl} className="aspect-[16/5] w-full object-contain object-left" /></div> : null} />
              <ImageField {...imageField("cover")} onChoose={(event) => choose("cover", event)} onRemove={() => setChange("cover", { file: null, url: null })} onUndo={() => undo("cover")} title="Foto de portada" hint="Tu local, tu producto o tu equipo. La recortamos a la medida; nunca se deforma." empty="Sin ella, la tarjeta empieza con tu logotipo."
                notes={cover?.source.small && changes.cover?.file ? ["Esta foto es pequeña y puede verse borrosa. Si tienes la original, usa esa."] : []}
                preview={theme.coverUrl ? <figure className="max-w-xs">
                  <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-200">
                    <Picture src={theme.coverUrl} className="aspect-[1032/812] w-full object-cover" />
                    {/* La tarjeta muestra una franja 5:2 al centro: poco más de la mitad del alto. */}
                    <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[24.6%] border-b-2 border-dashed border-white bg-slate-950/45" />
                    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[24.6%] border-t-2 border-dashed border-white bg-slate-950/45" />
                  </div>
                  <figcaption className="mt-2 text-sm leading-6 text-slate-600">En la tarjeta se ve la franja del centro. En el cartel se ve completa.</figcaption>
                </figure> : null}>
                {cover && axis && changes.cover?.file ? <label className="mt-3 block max-w-xs text-sm font-semibold text-slate-800">Mueve la foto dentro del recorte
                  <input type="range" min={0} max={100} step={5} value={Math.round(cover.position * 100)} disabled={disabled} onChange={(event) => moveCover(Number(event.target.value) / 100)}
                    aria-valuetext={`${Math.round(cover.position * 100)} % hacia ${axis === "y" ? "abajo" : "la derecha"}`} className="mt-1 block h-11 w-full cursor-pointer accent-blue-700" />
                  <span aria-hidden="true" className="flex justify-between text-xs font-normal text-slate-600"><span>{axis === "y" ? "Arriba" : "Izquierda"}</span><span>{axis === "y" ? "Abajo" : "Derecha"}</span></span>
                </label> : null}
              </ImageField>
            </div>
          </div>

          <div className="grid gap-4 border-t border-slate-200 pt-6">
            {missing.length ? <p className="text-sm leading-6 text-slate-700">Tu diseño aún no tiene {missing.join(" ni ")}. Puedes guardarlo así y agregarlo después.</p> : null}
            {!context.rule ? <p className="text-sm leading-6 text-slate-700">Todavía no publicas un programa: en la vista previa, los 5 sellos y «Tu recompensa» son de ejemplo. Tu página no los muestra.</p> : null}
            {state.message && !(state.ok && dirty) ? <p role={state.ok ? "status" : "alert"} className={`rounded-xl px-4 py-3 text-sm ${state.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>{state.message}</p> : null}
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" disabled={pending || busy || Boolean(fixed)} className="workspace-action">{pending ? "Guardando…" : "Guardar diseño"}</button>
              {dirty ? <button type="button" onClick={undoAll} disabled={disabled} className="workspace-action-secondary">Deshacer cambios</button> : null}
              {dirty && !pending ? <span className="text-sm font-semibold text-slate-700">{fixed ? "Corrige los colores para poder guardar." : "Tienes cambios sin guardar."}</span> : null}
            </div>
          </div>
        </fieldset>
      </form>
    </div>
  </section>;
}

// eslint-disable-next-line @next/next/no-img-element
const Picture = ({ src, className }: { src: string; className: string }) => <img src={src} alt="" className={className} />;

function useRevoke(url: string | null | undefined) {
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
}
