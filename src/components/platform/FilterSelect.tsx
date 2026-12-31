import { inputClass, labelClass } from "@/components/ui/form";

type Option = { url: string; label: string; group?: string };

/** Lista desplegable de un filtro que viaja en la dirección. Agrupa las opciones si traen grupo. */
export function FilterSelect({ id, label, options, value, empty }: { id: string; label: string; options: readonly Option[]; value: string; empty?: string }) {
  const groups = [...new Set(options.map((o) => o.group))];
  const items = (list: readonly Option[]) => list.map((o) => <option key={o.url} value={o.url}>{o.label}</option>);
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={labelClass}>{label}</label>
      <select id={id} name={id} defaultValue={value} className={inputClass}>
        {empty ? <option value="">{empty}</option> : null}
        {groups.map((g) => (g ? <optgroup key={g} label={g}>{items(options.filter((o) => o.group === g))}</optgroup> : items(options)))}
      </select>
    </div>
  );
}
