const TONES = {
  ok: "border-emerald-300 bg-emerald-50 text-emerald-900",
  warn: "border-amber-300 bg-amber-50 text-amber-950",
  danger: "border-rose-300 bg-rose-50 text-rose-950",
  neutral: "border-slate-300 bg-slate-50 text-slate-800",
} as const;

export function Chip({ tone, children }: { tone: keyof typeof TONES; children: React.ReactNode }) {
  return <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${TONES[tone]}`}>{children}</span>;
}
