const LABELS = ["Tu correo", "Segundo paso", "Tu negocio"];

export function SignupSteps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol aria-label="Pasos del registro" className="grid grid-cols-3 gap-2 text-xs font-semibold">
      {LABELS.map((label, index) => {
        const done = index + 1 < current;
        const active = index + 1 === current;
        return (
          <li key={label} aria-current={active ? "step" : undefined} className={`border-t-4 pt-2 ${active ? "border-blue-600 text-slate-950" : done ? "border-emerald-600 text-slate-800" : "border-slate-200 text-slate-600"}`}>
            <span aria-hidden="true">{done ? "✓" : `${index + 1}.`}</span> {label}{done ? <span className="sr-only"> (listo)</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
