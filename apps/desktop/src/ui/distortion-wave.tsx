import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "./cn";
import { useReducedMotion } from "./use-reduced-motion";
import {
  bandCentre,
  bandPlacement,
  beginWave,
  clamp01,
  crestRelease,
  crossfadeOpacity,
  createCrestHold,
  reduceCrestHold,
  resolveAxis,
  rimAmount,
  rimAngle,
  stepWave,
  tintPalette,
  visibleHold,
  waveIntensity,
  waveSlowRequested,
  WAVE_MAX_MS,
  type CrestHold,
  type DistortionAxis,
  type DistortionTint,
  type ResolvedAxis,
  type WaveClock,
} from "./distortion-timing";
import { applyTintVars, createWavePainter, readThemeAccent, themeIsLight, type WavePainter } from "./distortion-wave-gl";
import "./distortion-wave.css";

export interface DistortionWaveProps {
  /** Changes to start a wave. The value on the first render does not play. */
  trigger: number;
  axis?: DistortionAxis;
  tint?: DistortionTint;
  /** Called once, while the crest covers the element. */
  onCrest?: () => void;
  /** When false, `onCrest` runs immediately and nothing is drawn. */
  enabled?: boolean;
  /** `fill` stretches with a card. `hug` wraps a pill in a toolbar. */
  layout?: "fill" | "hug";
  /** Marks the surface for tests. Not shown to anyone. */
  target?: string;
  className?: string;
  children: ReactNode;
}

const MAP_W = 64;
const MAP_H = 32;

function slowWave(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === "undefined") return false;
  return waveSlowRequested(window.location.search);
}

function wantsReducedMotion(fromHook: boolean): boolean {
  if (fromHook) return true;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Neutral grey is no displacement. The band carries a soft glass offset. */
export function paintDisplacement(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  centre: number,
  axis: ResolvedAxis,
  intensity: number,
): void {
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = width === 1 ? 0 : x / (width - 1);
      const v = height === 1 ? 0 : y / (height - 1);
      const along = axis === "x" ? u : 1 - v;
      const across = axis === "x" ? v : u;
      const band = along - centre;
      const crest = Math.exp(-band * band * 22);
      const noise = hash2(x * 0.37, y * 0.41) - 0.5;
      const wave = Math.sin(across * 11 + centre * 6);
      const mag = crest * clamp01(intensity);
      const dx = (axis === "x" ? noise * 78 : wave * 36) * mag;
      const dy = (axis === "y" ? noise * 78 : wave * 32) * mag;
      const index = (y * width + x) * 4;
      data[index] = Math.max(0, Math.min(255, Math.round(128 + dx)));
      data[index + 1] = Math.max(0, Math.min(255, Math.round(128 + dy)));
      data[index + 2] = 128;
      data[index + 3] = 255;
    }
  }
}

/**
 * Keeps the previous face on screen until `onCrest`. Idle updates pass through,
 * so a progress bar is not frozen waiting for a wave that has not started.
 */
export function useCrestHold<T>(value: T, signature: string, token: number, enabled: boolean) {
  const [state, setState] = useState<CrestHold<T>>(() => createCrestHold(value, signature, token));
  const latest = useRef({ value, signature });
  latest.current = { value, signature };

  const next = reduceCrestHold(state, value, signature, token, enabled);
  if (next !== state) setState(next);

  const onCrest = useCallback(() => {
    setState((current) => crestRelease(current, latest.current.value, latest.current.signature));
  }, []);

  return {
    shown: visibleHold(next, value),
    trigger: next.trigger,
    running: next.running,
    onCrest,
  };
}

export function DistortionWave({
  trigger,
  axis = "auto",
  tint = "neutral",
  onCrest,
  enabled = true,
  layout = "fill",
  target,
  className,
  children,
}: DistortionWaveProps) {
  const reducedHook = useReducedMotion();
  const hostRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<SVGFEImageElement>(null);
  const dispRef = useRef<SVGFEDisplacementMapElement>(null);
  const mapRef = useRef<HTMLCanvasElement | null>(null);
  const painterRef = useRef<WavePainter | null>(null);
  const clockRef = useRef<WaveClock | null>(null);
  const crestRef = useRef(onCrest);
  const axisRef = useRef(axis);
  const tintRef = useRef(tint);
  const enabledRef = useRef(enabled);
  const reducedRef = useRef(reducedHook);
  crestRef.current = onCrest;
  axisRef.current = axis;
  tintRef.current = tint;
  enabledRef.current = enabled;
  reducedRef.current = reducedHook;

  const reactId = useId().replace(/:/g, "");
  const filterId = `dw-${reactId}`;
  const seenTrigger = useRef(trigger);
  const [runId, setRunId] = useState(0);
  const [phase, setPhase] = useState<"idle" | "wave" | "crossfade">("idle");
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (seenTrigger.current === trigger) return;
    seenTrigger.current = trigger;
    if (!enabledRef.current) {
      crestRef.current?.();
      return;
    }
    const reduced = wantsReducedMotion(reducedRef.current);
    setPhase(reduced ? "crossfade" : "wave");
    setRunId((id) => id + 1);
  }, [trigger]);

  useEffect(() => {
    if (enabled) return;
    stopRef.current?.();
  }, [enabled]);

  useEffect(() => {
    if (runId === 0 || phase === "idle") return;
    const host = hostRef.current;
    const content = contentRef.current;
    if (!host || !content) return;

    const rect = host.getBoundingClientRect();
    const resolved = resolveAxis(axisRef.current, rect.width, rect.height);
    const reduced = wantsReducedMotion(reducedRef.current) || phase === "crossfade";
    const clock = beginWave({ reduced, axis: resolved, slow: slowWave() });
    clockRef.current = clock;
    let crestFired = false;
    let finished = false;
    let frame = 0;
    let last = performance.now();
    let raf = 0;
    let painter: WavePainter | null = null;

    const release = () => {
      content.style.filter = "";
      content.style.opacity = "";
      host.dataset.playing = "0";
      host.dataset.mode = "idle";
      delete host.dataset.centre;
      host.style.removeProperty("--dw-alpha");
      host.style.removeProperty("--dw-rim");
      host.style.removeProperty("--dw-rim-alpha");
    };

    const child = content.firstElementChild instanceof HTMLElement ? content.firstElementChild : null;
    const radius = child ? getComputedStyle(child).borderRadius : "";
    if (radius) host.style.setProperty("--dw-radius", radius);
    host.dataset.playing = "1";
    host.dataset.axis = resolved;
    host.dataset.mode = clock.mode;
    host.dataset.ran = clock.mode;

    const light = themeIsLight();
    host.dataset.light = light ? "1" : "0";
    const tints = tintPalette(tintRef.current, readThemeAccent());
    applyTintVars(host, tints, light);

    if (!reduced && canvasRef.current) {
      painter = createWavePainter(canvasRef.current);
      painterRef.current = painter;
    }
    host.dataset.fallback = !reduced && !painter ? "1" : "0";

    let map: HTMLCanvasElement | null = null;
    let mapCtx: CanvasRenderingContext2D | null = null;
    if (!reduced) {
      try {
        map = mapRef.current ?? document.createElement("canvas");
        map.width = MAP_W;
        map.height = MAP_H;
        mapRef.current = map;
        mapCtx = map.getContext("2d");
      } catch {
        map = null;
        mapCtx = null;
      }
    }

    let safety = 0;
    const finish = (forceCrest: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(safety);
      window.cancelAnimationFrame(raf);
      if (forceCrest && !crestFired) {
        crestFired = true;
        try {
          crestRef.current?.();
        } catch {
          // The parent owns the failure; the overlay still has to come down.
        }
      }
      painter?.dispose();
      painter = null;
      painterRef.current = null;
      release();
      stopRef.current = null;
      setPhase("idle");
    };

    safety = window.setTimeout(() => finish(true), (clock.durationMs || WAVE_MAX_MS) + 280);
    stopRef.current = () => finish(true);

    const tick = () => {
      if (finished) return;
      const now = performance.now();
      const current = clockRef.current;
      if (!current || current.mode === "idle") {
        finish(false);
        return;
      }
      const step = stepWave(current, now - last);
      last = now;
      clockRef.current = step.clock;
      frame += 1;
      if (step.fireCrest && !crestFired) {
        crestFired = true;
        try {
          crestRef.current?.();
        } catch {
          // See finish().
        }
      }
      const linear = step.clock.linear;
      if (current.mode === "crossfade") {
        content.style.opacity = String(crossfadeOpacity(linear));
      } else {
        const centre = bandCentre(linear, current.slow);
        const intensity = waveIntensity(linear);
        host.dataset.centre = centre.toFixed(3);
        host.style.setProperty("--dw-alpha", intensity.toFixed(3));
        host.style.setProperty("--dw-rim", `${rimAngle(linear)}deg`);
        host.style.setProperty("--dw-rim-alpha", rimAmount(linear).toFixed(3));
        const place = bandPlacement(current.axis, centre);
        if (bandRef.current) {
          bandRef.current.style.left = place.left;
          bandRef.current.style.top = place.top;
        }
        const canvas = canvasRef.current;
        const bounds = host.getBoundingClientRect();
        if (canvas && bounds.width >= 2 && bounds.height >= 2) {
          canvas.style.width = `${Math.round(bounds.width)}px`;
          canvas.style.height = `${Math.round(bounds.height)}px`;
          host.dataset.gl = `${canvas.clientWidth}x${canvas.clientHeight}`;
        }
        if (map && mapCtx && frame % 2 === 0) {
          try {
            const pixels = mapCtx.createImageData(MAP_W, MAP_H);
            paintDisplacement(pixels.data, MAP_W, MAP_H, centre, current.axis, intensity);
            mapCtx.putImageData(pixels, 0, 0);
            const url = map.toDataURL("image/png");
            const image = imageRef.current;
            if (image) {
              image.setAttribute("href", url);
              image.setAttributeNS("http://www.w3.org/1999/xlink", "href", url);
              const filter = image.parentNode;
              if (filter) {
                filter.removeChild(image);
                filter.insertBefore(image, filter.firstChild);
              }
            }
            dispRef.current?.setAttribute("scale", ((current.axis === "x" ? 130 : 110) * intensity).toFixed(1));
            if (intensity > 0.02) content.style.filter = `url(#${filterId})`;
          } catch {
            content.style.filter = "";
          }
        }
        try {
          painter?.draw({
            centre,
            intensity,
            axis: current.axis,
            time: current.elapsedMs / 1000,
            light,
            tints,
          });
        } catch {
          painter?.dispose();
          painter = null;
          host.dataset.fallback = "1";
        }
      }
      if (step.done) {
        finish(false);
        return;
      }
      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => {
      finished = true;
      window.cancelAnimationFrame(raf);
      window.clearTimeout(safety);
      painter?.dispose();
      painter = null;
      painterRef.current = null;
      stopRef.current = null;
      release();
    };
  }, [runId, phase, filterId]);

  const playing = phase !== "idle";
  const sparks = [18, 42, 63, 81];

  return (
    <div
      ref={hostRef}
      className={cn("distortion-wave", className)}
      data-layout={layout}
      data-playing={playing ? "1" : "0"}
      data-mode={phase === "idle" ? "idle" : phase}
      data-wave-target={target}
    >
      <div ref={contentRef} className="distortion-wave__content">
        {children}
      </div>
      {playing && phase === "wave" ? (
        <>
          <div className="distortion-wave__overlay" aria-hidden="true">
            <div ref={bandRef} className="distortion-wave__band">
              <span className="distortion-wave__frost" />
              <span className="distortion-wave__tint" />
              <span className="distortion-wave__trail" />
              <span className="distortion-wave__crest" />
              <span className="distortion-wave__lead" />
              {sparks.map((at) => (
                <i key={at} className="distortion-wave__spark" style={{ left: `${at}%`, top: `${(at * 3) % 70 + 12}%` }} />
              ))}
            </div>
            <canvas ref={canvasRef} className="distortion-wave__gl" />
            <div className="distortion-wave__rim" />
          </div>
          <svg className="distortion-wave__svg" aria-hidden="true" width="0" height="0">
            <filter id={filterId} x="-25%" y="-25%" width="150%" height="150%" colorInterpolationFilters="sRGB">
              <feImage
                ref={imageRef}
                result="map"
                x="0%"
                y="0%"
                width="100%"
                height="100%"
                preserveAspectRatio="none"
              />
              <feDisplacementMap
                ref={dispRef}
                in="SourceGraphic"
                in2="map"
                scale="0"
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </svg>
        </>
      ) : null}
    </div>
  );
}
