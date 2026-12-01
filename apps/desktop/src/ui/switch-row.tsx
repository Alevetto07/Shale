import { useId, type ReactNode } from "react";
import { Switch } from "./switch";

export function SwitchRow({
  checked,
  onChange,
  disabled = false,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="ui-switch-row" data-disabled={disabled ? "1" : undefined}>
      <span id={id}>{children}</span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-labelledby={id} />
    </div>
  );
}
