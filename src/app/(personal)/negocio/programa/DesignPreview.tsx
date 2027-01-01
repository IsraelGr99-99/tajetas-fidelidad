"use client";

import { type KeyboardEvent, useRef, useState } from "react";
import { PosterSheet } from "@/components/business/PosterSheet";
import { ProgramIntro } from "@/components/customer/ProgramIntro";
import { PublicHeader } from "@/components/customer/PublicHeader";
import { PassportCard } from "@/components/loyalty/PassportCard";
import type { BusinessProfile } from "@/domain/customer/business-profile";
import type { PublicRule } from "@/domain/customer/public-rule";
import type { CardTheme } from "@/domain/loyalty/branding";

export type PreviewContext = { rule: PublicRule | null; brand: BusinessProfile["brand"]; qr: { svg: string; url: string } };

const TABS = [["card", "Tarjeta"], ["page", "Página"], ["poster", "Cartel"]] as const;
type Tab = (typeof TABS)[number][0];
const STATES = [["empty", "Vacía"], ["half", "A medias"], ["full", "Completa"]] as const;
type Fill = (typeof STATES)[number][0];

/**
 * Lo mismo que ve el cliente, con los mismos componentes. En celular va en chico y fija arriba, junto a los controles
 * que se están tocando; en pantallas anchas, a un lado y en su tamaño.
 */
export function DesignPreview({ theme, context }: { theme: CardTheme; context: PreviewContext }) {
  const [tab, setTab] = useState<Tab>("card");
  const [fill, setFill] = useState<Fill>("half");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const { rule, brand, qr } = context;
  const required = rule?.stampsRequired ?? 5;
  const card = {
    empty: { stampsBalance: 0, rewardsAvailable: 0 },
    half: { stampsBalance: Math.min(required - 1, Math.ceil(required / 2)), rewardsAvailable: 0 },
    // Lo que ve el cliente en el momento en que la completa.
    full: { stampsBalance: required, rewardsAvailable: 1 },
  }[fill];

  function moveTab(event: KeyboardEvent, index: number) {
    const to = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = (to + TABS.length) % TABS.length;
    setTab(TABS[next][0]);
    tabs.current[next]?.focus();
  }

  return (
    <section aria-label="Vista previa" className="-mx-3 grid grid-cols-[minmax(0,1fr)_6.75rem] gap-3 rounded-2xl border border-slate-200 bg-slate-100 p-3 shadow-[0_14px_24px_-18px_rgb(11_18_32/.5)] sm:mx-0 xl:grid-cols-1 xl:rounded-[2rem] xl:border-0 xl:p-5 xl:shadow-none">
      <div className="order-2 flex flex-col gap-3 xl:order-1">
        <div role="tablist" aria-label="Dónde se ve" className="grid gap-1 rounded-xl bg-slate-200 p-1 xl:grid-cols-3">
          {TABS.map(([id, label], index) => (
            <button key={id} ref={(node) => { tabs.current[index] = node; }} type="button" role="tab" id={`ver-${id}`} aria-selected={tab === id} aria-controls="vista-diseno" tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)} onKeyDown={(event) => moveTab(event, index)}
              className={`min-h-11 rounded-lg px-2 text-sm font-semibold ${tab === id ? "bg-white text-slate-950 shadow-sm" : "text-slate-700 hover:bg-white/60"}`}>{label}</button>
          ))}
        </div>
        {/* En celular, un selector: tres botones más dejarían muy poco lugar a los controles. */}
        {tab === "card" ? (
          <select aria-label="Avance de la tarjeta de ejemplo" value={fill} onChange={(event) => setFill(event.target.value as Fill)} className="min-h-11 w-full rounded-xl border border-slate-400 bg-white px-2 text-sm font-semibold text-slate-950 xl:hidden">
            {STATES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        ) : null}
      </div>
      <div id="vista-diseno" role="tabpanel" aria-labelledby={`ver-${tab}`} tabIndex={0} className="order-1 max-h-[13.5rem] min-w-0 overflow-y-auto rounded-xl xl:order-2 xl:max-h-[calc(100dvh-16rem)]">
        {tab === "card" ? (
          <div className="mx-auto w-[21rem] max-w-none [zoom:.38] xl:w-full xl:max-w-sm xl:[zoom:1]">
            <PassportCard sample className="shadow-none!" {...card} stampsRequired={required} rewardDescription={rule?.reward ?? "Tu recompensa"} theme={theme} />
          </div>
        ) : tab === "page" ? (
          <div className="mx-auto w-[22.5rem] overflow-hidden rounded-3xl bg-[#f3f6fb] [zoom:.4] xl:w-full xl:max-w-[22.5rem] xl:[zoom:1]">
            <PublicHeader theme={theme}><span className="shrink-0 rounded-full border border-current px-5 py-2.5 text-sm font-bold">Mi tarjeta</span></PublicHeader>
            <div className="px-5 py-10"><ProgramIntro preview profile={{ theme, brand, rule, enrollmentOpen: true, configured: true }} /></div>
          </div>
        ) : (
          <div className="mx-auto w-[42rem] [zoom:.215] xl:[zoom:.52]"><PosterSheet profile={{ theme, rule, brand }} qr={qr} /></div>
        )}
      </div>
      {tab === "card" ? (
        <fieldset className="order-3 hidden xl:block">
          <legend className="sr-only">Avance de la tarjeta de ejemplo</legend>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200 p-1">
            {STATES.map(([id, label]) => (
              <label key={id} className="relative">
                <input type="radio" name="vista-avance" value={id} checked={fill === id} onChange={() => setFill(id)} className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                <span aria-hidden="true" className="grid min-h-11 place-items-center rounded-lg text-sm font-semibold text-slate-700 peer-checked:bg-white peer-checked:text-slate-950 peer-checked:shadow-sm peer-focus-visible:outline-3 peer-focus-visible:outline-blue-600">{label}</span>
                <span className="sr-only">{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </section>
  );
}
