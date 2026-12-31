"use client";

import { useState } from "react";
import Image from "next/image";
import { describeProgress } from "@/domain/loyalty/campaign";
import type { ProgramState } from "@/domain/subscription/subscription";
import { type CardTheme, readableTextOn } from "@/domain/loyalty/branding";

/**
 * Tarjeta de sellos con la marca del negocio (nombre, logotipo y colores).
 * Cuando el saldo sube (p. ej. tras actualizarse en vivo), el sello nuevo “cae”.
 * Los números vienen siempre del servidor.
 *
 * Contraste: `text` sobre `background` cumple AA porque la base lo exige al guardar,
 * así que el texto nunca se atenúa. Sobre `secondary` se usa blanco o negro.
 */

type Props = {
  stampsBalance: number;
  stampsRequired: number;
  rewardsAvailable: number;
  rewardDescription: string;
  /** Marca visible de tarjeta de ejemplo (no pertenece a un cliente). */
  sample?: boolean;
  /** Al montar, anima los sellos desde este índice (p. ej. el sello recién registrado). */
  highlightFrom?: number;
  /** Al montar, anima la casilla de recompensa (tarjeta recién completada). */
  highlightReward?: boolean;
  className?: string;
  /** Fuera de «open» no se prometen visitas; cerrado, las recompensas están guardadas y no disponibles. */
  program?: ProgramState;
  theme: CardTheme;
};

export function PassportCard({
  stampsBalance,
  stampsRequired,
  rewardsAvailable,
  rewardDescription,
  sample,
  highlightFrom,
  highlightReward,
  className,
  program = "open",
  theme,
}: Props) {
  const progress = describeProgress({ stampsBalance, stampsRequired, rewardsAvailable });
  const closed = program === "closed";
  const complete = !progress.hasReward && progress.remaining === 0;
  const saved = rewardsAvailable === 1 ? "1 recompensa guardada" : `${rewardsAvailable} recompensas guardadas`;
  const onSecondary = readableTextOn(theme.secondary);

  // Sellos que deben animarse: los nuevos respecto al render anterior
  // (patrón de React “ajustar estado cuando cambian las props”).
  const [seen, setSeen] = useState({ filled: progress.filled, rewards: rewardsAvailable });
  const [fresh, setFresh] = useState<{ from: number; reward: boolean; key: number }>({
    from: highlightFrom ?? progress.filled,
    reward: Boolean(highlightReward),
    key: 0,
  });
  if (seen.filled !== progress.filled || seen.rewards !== rewardsAvailable) {
    if (rewardsAvailable > seen.rewards) setFresh({ from: stampsRequired, reward: true, key: fresh.key + 1 });
    else if (progress.filled > seen.filled) setFresh({ from: seen.filled, reward: false, key: fresh.key + 1 });
    setSeen({ filled: progress.filled, rewards: rewardsAvailable });
  }

  return (
    <figure
      aria-label={`Tarjeta de fidelidad${sample ? " de ejemplo" : ""} de ${theme.businessName}: ${closed && progress.hasReward ? saved : complete ? "completa" : progress.label}`}
      className={`relative overflow-hidden rounded-[2rem] border p-6 shadow-[0_25px_55px_-25px_rgba(15,23,42,.5)] sm:p-8 ${className ?? ""}`}
      style={{ backgroundColor: theme.background, color: theme.text, borderColor: `${theme.text}33` }}
    >
      <div className="flex items-center gap-4">
        {theme.logoUrl ? (
          <Image src={theme.logoUrl} width={64} height={64} alt={`Logo de ${theme.businessName}`} unoptimized className="h-16 w-16 shrink-0 rounded-2xl bg-white object-contain p-1.5" />
        ) : (
          <span aria-hidden="true" className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl text-3xl font-black" style={{ backgroundColor: theme.secondary, color: onSecondary }}>
            {theme.businessName.slice(0, 1)}
          </span>
        )}
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.18em]">Tarjeta de fidelidad</p>
          <p className="mt-1 break-words text-2xl font-bold leading-tight">{theme.businessName}</p>
        </div>
      </div>
      <div aria-hidden="true" className="mt-8 grid grid-cols-5 gap-2 sm:gap-3">
        {Array.from({ length: stampsRequired }, (_, i) => {
          const done = i < progress.filled;
          const animate = done && i >= fresh.from;
          return (
            <span
              key={`${i}-${animate ? fresh.key : "s"}`}
              className="grid aspect-square place-items-center rounded-full border-2 text-sm font-bold sm:text-lg"
              style={{
                backgroundColor: done ? theme.secondary : "transparent",
                borderColor: theme.secondary,
                color: done ? onSecondary : theme.text,
                ["--giro" as string]: "0deg",
                animation: animate ? `sello-cae 620ms cubic-bezier(.2,.9,.3,1.25) ${(i - fresh.from) * 160}ms both` : undefined,
              }}
            >
              {done ? "✓" : i + 1}
            </span>
          );
        })}
      </div>
      <figcaption className="mt-7 flex flex-wrap items-end justify-between gap-3 border-t pt-5" style={{ borderColor: `${theme.text}55` }}>
        <span className="min-w-0">
          <strong className="block text-xl">{progress.hasReward ? (closed ? "Recompensa guardada" : "¡Recompensa disponible!") : complete ? "Tarjeta completa" : `${progress.filled} de ${stampsRequired} sellos`}</strong>
          <span className="mt-1 block break-words text-sm">
            {progress.hasReward ? rewardDescription : complete ? (program === "open" ? "Tu premio sale en tu próxima visita" : "Tu premio saldrá cuando se vuelvan a sumar sellos") : progress.remaining === 1 ? "Te falta 1 sello" : `Faltan ${progress.remaining} sellos`}
          </span>
        </span>
        <span
          className="rounded-full px-3 py-1.5 text-xs font-bold uppercase tracking-wide"
          style={{ backgroundColor: theme.secondary, color: onSecondary, animation: fresh.reward ? "sello-cae 700ms cubic-bezier(.2,.9,.3,1.2) both" : undefined, ["--giro" as string]: "0deg" }}
        >
          {rewardsAvailable > 0 ? `${rewardsAvailable} ${closed ? "en tu tarjeta" : "por canjear"}` : complete ? "Completa" : program === "open" ? "Sigue sumando" : "En pausa"}
        </span>
      </figcaption>
    </figure>
  );
}
