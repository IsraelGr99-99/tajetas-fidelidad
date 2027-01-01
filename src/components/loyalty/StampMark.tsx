import type { StampIcon } from "@/domain/loyalty/branding";

const LINE = { fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Dibujos propios en 24×24, de trazo grueso o relleno para que se distingan a 20 px. */
export const MARKS: Record<StampIcon, React.ReactNode> = {
  check: <path {...LINE} strokeWidth={3} d="m5 12.5 4.6 4.6L19 7.5" />,
  star: <path fill="currentColor" d="m12 2.8 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8L12 2.8Z" />,
  heart: <path fill="currentColor" d="M12 20.5S3 15.2 3 9.1A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 9 2.1c0 6.1-9 11.4-9 11.4Z" />,
  coffee: <g {...LINE}><path fill="currentColor" d="M4.5 10h11.5v5a4.5 4.5 0 0 1-4.5 4.5H9A4.5 4.5 0 0 1 4.5 15v-5Z" /><path d="M16.5 11.5h1.2a2.4 2.4 0 0 1 0 4.8h-1.5M8 3.5v2.7M12.3 3.5v2.7" /></g>,
  food: <g {...LINE}><path d="M7.5 11.5v9M4.5 3.5v5a3 3 0 0 0 6 0v-5M7.5 3.5v5M16.8 14.5v6" /><path fill="currentColor" d="M16.8 3.5c2 1.3 2.9 3.7 2.9 6.3 0 2-.8 4-2.9 4.7V3.5Z" /></g>,
  cake: <g {...LINE}><path fill="currentColor" d="M4.5 13.5h15v6.5h-15z" /><path d="M7.5 13.5V10M12 13.5V10M16.5 13.5V10M7.5 5.5v.8M12 5.5v.8M16.5 5.5v.8" /></g>,
  scissors: <g {...LINE}><circle cx="6.2" cy="6.5" r="2.7" /><circle cx="6.2" cy="17.5" r="2.7" /><path d="M8.5 8.2 20 17.5M8.5 15.8 20 6.5" /></g>,
  paw: <g fill="currentColor"><ellipse cx="5" cy="11.3" rx="2" ry="2.6" /><ellipse cx="9.3" cy="6.5" rx="2.1" ry="2.9" /><ellipse cx="14.7" cy="6.5" rx="2.1" ry="2.9" /><ellipse cx="19" cy="11.3" rx="2" ry="2.6" /><path d="M12 11.3c3 0 5.7 3.2 5.7 6 0 2-1.3 3-2.9 3-1.1 0-1.8-.5-2.8-.5s-1.7.5-2.8.5c-1.6 0-2.9-1-2.9-3 0-2.8 2.7-6 5.7-6Z" /></g>,
  flower: <g fill="currentColor"><circle cx="12" cy="5.8" r="3.4" /><circle cx="17.9" cy="10.1" r="3.4" /><circle cx="15.65" cy="17" r="3.4" /><circle cx="8.35" cy="17" r="3.4" /><circle cx="6.1" cy="10.1" r="3.4" /><circle cx="12" cy="12" r="2.1" /></g>,
  bag: <g {...LINE}><path fill="currentColor" d="M5.5 9h13l1 11.5h-15L5.5 9Z" /><path d="M8.7 9V7a3.3 3.3 0 0 1 6.6 0v2" /></g>,
};

/** Dibujo del sello. Siempre decorativo: el avance se dice con texto. Toma el color de donde se pone. */
export function StampMark({ icon, className = "h-[56%] w-[56%]" }: { icon: StampIcon; className?: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>{MARKS[icon]}</svg>;
}
