import { useId } from "react";
import { CHECKLIST_ITEMS, isChecklistKey, type ChecklistKey } from "../lib/vistoriaInspectionShared";

type Props = {
  value: ChecklistKey | "";
  onChange: (next: ChecklistKey | "") => void;
  label?: string;
  hint?: string;
  disabled?: boolean;
};

/** Seleção do item da vistoria (Lanternagem, Elétrica etc.) para alterações registadas fora da vistoria. */
export function OcorrenciaVistoriaItemSelect({
  value,
  onChange,
  label = "Item da vistoria",
  hint,
  disabled = false,
}: Props) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label className="text-sm font-medium text-[hsl(var(--foreground))]" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value;
          onChange(isChecklistKey(v) ? v : "");
        }}
        className="h-10 w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm"
      >
        <option value="">— Selecionar —</option>
        {CHECKLIST_ITEMS.map((item) => (
          <option key={item.key} value={item.key}>
            {item.label}
          </option>
        ))}
      </select>
      {hint ? <p className="text-xs text-[hsl(var(--muted-foreground))]">{hint}</p> : null}
    </div>
  );
}
