/**
 * Timing and hold logic for the distortion wave.
 * The band starts fast, eases out at the far edge, then the colour fades.
 * Nothing here starts a timer: the component drives it, and only while playing.
 */

export const WAVE_MIN_MS = 1000;
export const WAVE_MAX_MS = 1500;
export const WAVE_SLOW_MS = 4000;
export const CROSSFADE_MS = 320;

/** Travel (0–1 along the eased path) at which the crest covers the middle. */
export const CREST_TRAVEL = 0.5;

export type DistortionAxis = "x" | "y" | "auto";
export type DistortionTint = "success" | "neutral" | "send";
export type ResolvedAxis = "x" | "y";

export type Rgb = readonly [number, number, number];

export type WaveMode = "idle" | "wave" | "crossfade";

export interface WaveClock {
  mode: WaveMode;
  /** 0–1 linear time through the effect. */
  linear: number;
  elapsedMs: number;
  durationMs: number;
  crestFired: boolean;
  axis: ResolvedAxis;
  /** Dev capture. Travel is linear so the middle of the sweep stays on screen. */
  slow: boolean;
}

export function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  const span = edge1 - edge0;
  if (span === 0) return value >= edge1 ? 1 : 0;
  const t = clamp01((value - edge0) / span);
  return t * t * (3 - 2 * t);
}

/** Ease-out cubic: a fast start, then almost no movement near the far edge. */
export function waveTravel(linear: number): number {
  const t = clamp01(linear);
  return 1 - (1 - t) ** 3;
}

/**
 * Band centre in element space. Negative and past 1 sit just outside the box
 * so the glass enters and leaves rather than popping at the rim.
 */
export function bandCentre(linear: number, slow = false): number {
  const travel = slow ? clamp01(linear) : waveTravel(linear);
  return -0.18 + travel * 1.36;
}

/** Full strength until the band has arrived, then a fade to nothing. */
export function waveIntensity(linear: number): number {
  const t = clamp01(linear);
  if (t <= 0.82) return 1;
  return 1 - smoothstep(0.82, 1, t);
}

/** Rim light comes up as the band arrives, then fades with the colour. */
export function rimAmount(linear: number): number {
  return smoothstep(0.6, 0.8, linear) * waveIntensity(linear);
}

/** Degrees around the border, one pass as the wave finishes. */
export function rimAngle(linear: number): number {
  const t = clamp01((linear - 0.55) / 0.45);
  return waveTravel(t) * 360;
}

/** Wide bars take a little longer than tall cards. Both stay inside 1.0–1.5 s. */
export function waveDurationMs(axis: ResolvedAxis, slow = false): number {
  if (slow) return WAVE_SLOW_MS;
  return axis === "x" ? 1360 : 1180;
}

/** Dev-only capture hook. `?wave=slow` stretches one pass to about four seconds. */
export function waveSlowRequested(search: string): boolean {
  return new URLSearchParams(search).get("wave") === "slow";
}

/** How long a wave may run before a caller reveals state on its own. */
export function captureWaveMs(): number {
  if (!import.meta.env.DEV || typeof window === "undefined") return WAVE_MAX_MS;
  return waveSlowRequested(window.location.search) ? WAVE_SLOW_MS : WAVE_MAX_MS;
}

export function resolveAxis(axis: DistortionAxis, width: number, height: number): ResolvedAxis {
  if (axis === "x" || axis === "y") return axis;
  if (width <= 0 && height <= 0) return "x";
  return width >= height ? "x" : "y";
}

export function initialClock(): WaveClock {
  return {
    mode: "idle",
    linear: 0,
    elapsedMs: 0,
    durationMs: 0,
    crestFired: false,
    axis: "x",
    slow: false,
  };
}

export function beginWave(opts: { reduced: boolean; axis: ResolvedAxis; slow?: boolean }): WaveClock {
  if (opts.reduced) {
    return {
      mode: "crossfade",
      linear: 0,
      elapsedMs: 0,
      durationMs: CROSSFADE_MS,
      crestFired: false,
      axis: opts.axis,
      slow: false,
    };
  }
  return {
    mode: "wave",
    linear: 0,
    elapsedMs: 0,
    durationMs: waveDurationMs(opts.axis, opts.slow === true),
    crestFired: false,
    axis: opts.axis,
    slow: opts.slow === true,
  };
}

export interface WaveStep {
  clock: WaveClock;
  fireCrest: boolean;
  done: boolean;
}

export function stepWave(clock: WaveClock, dtMs: number): WaveStep {
  if (clock.mode === "idle") {
    return { clock, fireCrest: false, done: false };
  }
  const duration = Math.max(1, clock.durationMs);
  const elapsed = Math.min(duration, clock.elapsedMs + Math.max(0, dtMs));
  const linear = elapsed / duration;
  const travel = clock.mode === "crossfade" || clock.slow ? linear : waveTravel(linear);
  const mark = clock.mode === "crossfade" ? 0.5 : CREST_TRAVEL;
  const fireCrest = !clock.crestFired && travel >= mark;
  const done = elapsed >= duration - 0.001;
  return {
    clock: {
      mode: done ? "idle" : clock.mode,
      linear: done ? 1 : linear,
      elapsedMs: elapsed,
      durationMs: clock.durationMs,
      crestFired: clock.crestFired || fireCrest,
      axis: clock.axis,
      slow: clock.slow,
    },
    fireCrest,
    done,
  };
}

/** Opacity of a simple crossfade. The swap sits at the fully clear frame. */
export function crossfadeOpacity(linear: number): number {
  const t = clamp01(linear);
  if (t < 0.5) return 1 - t * 2;
  return (t - 0.5) * 2;
}

export interface CrestHold<T> {
  shown: T;
  shownSig: string;
  prevToken: number;
  trigger: number;
  running: boolean;
}

export function createCrestHold<T>(value: T, signature: string, token: number): CrestHold<T> {
  return { shown: value, shownSig: signature, prevToken: token, trigger: 0, running: false };
}

/**
 * While a wave is running, `shown` stays on the face from before the token
 * changed. Idle updates follow `value` so a progress tick is not held back.
 */
export function reduceCrestHold<T>(
  state: CrestHold<T>,
  value: T,
  signature: string,
  token: number,
  enabled: boolean,
): CrestHold<T> {
  if (!enabled && state.running) {
    return { ...state, shown: value, shownSig: signature, prevToken: token, running: false };
  }
  if (token !== state.prevToken) {
    if (enabled && token > state.prevToken) {
      return { ...state, prevToken: token, trigger: state.trigger + 1, running: true };
    }
    return { ...state, prevToken: token, shown: value, shownSig: signature, running: false };
  }
  if (!state.running && signature !== state.shownSig) {
    return { ...state, shown: value, shownSig: signature };
  }
  return state;
}

export function crestRelease<T>(state: CrestHold<T>, value: T, signature: string): CrestHold<T> {
  if (!state.running && state.shownSig === signature) return state;
  return { ...state, running: false, shown: value, shownSig: signature };
}

export function visibleHold<T>(state: CrestHold<T>, value: T): T {
  return state.running ? state.shown : value;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/** Three iridescent stops. Neutral follows the theme accent; the others keep their own hues. */
export function tintPalette(tint: DistortionTint, accent: Rgb): readonly [Rgb, Rgb, Rgb] {
  if (tint === "success") {
    return [
      mix([0.32, 0.86, 0.46], accent, 0.12),
      mix([0.97, 0.84, 0.26], accent, 0.1),
      mix([0.62, 0.95, 0.58], accent, 0.08),
    ];
  }
  if (tint === "send") {
    return [
      mix([0.2, 0.52, 0.98], accent, 0.1),
      mix([0.25, 0.9, 0.93], accent, 0.08),
      mix([0.45, 0.7, 1], accent, 0.1),
    ];
  }
  return [accent, mix(accent, [1, 1, 1], 0.42), mix(accent, [0.62, 0.84, 1], 0.48)];
}

export function rgbCss(rgb: Rgb, alpha = 1): string {
  const red = Math.round(clamp01(rgb[0]) * 255);
  const green = Math.round(clamp01(rgb[1]) * 255);
  const blue = Math.round(clamp01(rgb[2]) * 255);
  const a = Math.round(clamp01(alpha) * 1000) / 1000;
  return `rgba(${red}, ${green}, ${blue}, ${a})`;
}

export function parseCssColor(raw: string): Rgb | null {
  const text = raw.trim();
  const hex = /^#([\da-f]{6})$/i.exec(text);
  if (hex) {
    const value = Number.parseInt(hex[1], 16);
    return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(text);
  if (!rgb) return null;
  return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
}

/** Centre of the glass band, in percent, plus which CSS edge it hangs from. */
export function bandPlacement(
  axis: ResolvedAxis,
  centre: number,
): { left: string; top: string } {
  if (axis === "x") {
    return { left: `${centre * 100}%`, top: "0%" };
  }
  return { left: "0%", top: `${(1 - centre) * 100}%` };
}
