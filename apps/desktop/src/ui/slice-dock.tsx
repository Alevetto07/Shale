import { Button } from "./button";
import { DistortionWave, useCrestHold } from "./distortion-wave";

export interface SliceDockProps {
  busy: boolean;
  /** Named stage while a slice is running. */
  stage: string | null;
  /** 0–1 while busy. */
  fraction: number | null;
  disabled: boolean;
  onSlice: () => void;
  time: string | null;
  filament: string | null;
  weight: string | null;
  cost: string | null;
  /** Bumps when a slice succeeds, so the estimate arrives under the crest. */
  completeToken?: number;
  /** Settings toggle. On when omitted. */
  effects?: boolean;
}

/// Pinned under the settings column. The button names the stage while the
/// engine runs, then the same bar shows the estimate.
export function SliceDock(props: SliceDockProps) {
  const face = {
    busy: props.busy,
    stage: props.stage,
    fraction: props.fraction,
    time: props.time,
    filament: props.filament,
    weight: props.weight,
    cost: props.cost,
    disabled: props.disabled,
  };
  const signature = [
    face.busy ? 1 : 0,
    face.stage ?? "",
    face.fraction ?? "",
    face.time ?? "",
    face.filament ?? "",
    face.weight ?? "",
    face.cost ?? "",
    face.disabled ? 1 : 0,
  ].join("|");
  const hold = useCrestHold(face, signature, props.completeToken ?? 0, props.effects !== false);
  const shown = hold.shown;
  const stats = [
    shown.time ? ["Time", shown.time] : null,
    shown.filament ? ["Filament", shown.filament] : null,
    shown.weight ? ["Weight", shown.weight] : null,
    shown.cost ? ["Cost", shown.cost] : null,
  ].filter((item): item is [string, string] => item !== null);

  return (
    <DistortionWave
      trigger={hold.trigger}
      axis="x"
      tint="success"
      enabled={props.effects !== false}
      onCrest={hold.onCrest}
      target="slice-summary"
      className="slice-dock-wave"
    >
    <div className="slice-dock">
      {shown.busy && (
        <div className="slice-dock__meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((shown.fraction ?? 0) * 100)} aria-label={shown.stage ?? "Slicing"}>
          <span style={{ width: `${Math.max(6, Math.min(100, (shown.fraction ?? 0.08) * 100))}%` }} />
        </div>
      )}
      {stats.length > 0 && !shown.busy && (
        <dl className="slice-dock__stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <Button variant="primary" size="lg" className="slice-dock__go" disabled={shown.disabled} onClick={props.onSlice}>
        {shown.busy ? shown.stage || "Slicing layers" : "Slice"}
      </Button>
    </div>
    </DistortionWave>
  );
}
