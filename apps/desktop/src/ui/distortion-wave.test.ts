import { describe, expect, it } from "vitest";
import {
  bandCentre,
  bandPlacement,
  beginWave,
  crestRelease,
  createCrestHold,
  crossfadeOpacity,
  reduceCrestHold,
  resolveAxis,
  rimAmount,
  stepWave,
  tintPalette,
  visibleHold,
  waveDurationMs,
  waveIntensity,
  waveSlowRequested,
  waveTravel,
  WAVE_MAX_MS,
  WAVE_MIN_MS,
  CROSSFADE_MS,
} from "./distortion-timing";
import { paintDisplacement } from "./distortion-wave";
import { DISTORTION_WAVE_HINT, DISTORTION_WAVE_LABEL, readDistortionWaves, writeDistortionWaves } from "./distortion-preferences";

describe("distortion wave timing", () => {
  it("starts fast and eases out at the far edge", () => {
    const early = waveTravel(0.25);
    const late = waveTravel(1) - waveTravel(0.75);
    expect(early).toBeGreaterThan(0.5);
    expect(early).toBeGreaterThan(late * 4);
    expect(waveTravel(0)).toBe(0);
    expect(waveTravel(1)).toBeCloseTo(1);
  });

  it("keeps both axes inside 1.0 to 1.5 seconds", () => {
    for (const axis of ["x", "y"] as const) {
      const duration = waveDurationMs(axis);
      expect(duration).toBeGreaterThanOrEqual(WAVE_MIN_MS);
      expect(duration).toBeLessThanOrEqual(WAVE_MAX_MS);
    }
    expect(waveDurationMs("x")).toBeGreaterThan(waveDurationMs("y"));
    const slow = beginWave({ reduced: false, axis: "x", slow: true });
    expect(slow.durationMs).toBe(4000);
    let clock = slow;
    for (let step = 0; step < 125; step += 1) clock = stepWave(clock, 16).clock;
    expect(bandCentre(clock.linear, true)).toBeGreaterThan(0.4);
    expect(bandCentre(clock.linear, true)).toBeLessThan(0.62);
    expect(waveSlowRequested("?wave=slow")).toBe(true);
    expect(waveSlowRequested("?pane=prepare")).toBe(false);
  });

  it("fades intensity and the rim to zero at the end", () => {
    expect(waveIntensity(0.4)).toBe(1);
    expect(waveIntensity(1)).toBe(0);
    expect(waveIntensity(0.93)).toBeLessThan(waveIntensity(0.84));
    expect(rimAmount(0.2)).toBe(0);
    expect(rimAmount(0.72)).toBeGreaterThan(0);
    expect(rimAmount(1)).toBe(0);
  });

  it("fires the crest once, while the band covers the middle", () => {
    let clock = beginWave({ reduced: false, axis: "x" });
    expect(clock.durationMs).toBeGreaterThanOrEqual(WAVE_MIN_MS);
    let fires = 0;
    let centre = -1;
    for (let step = 0; step < 200; step += 1) {
      const next = stepWave(clock, 16);
      if (next.fireCrest) {
        fires += 1;
        centre = bandCentre(next.clock.linear);
      }
      clock = next.clock;
      if (next.done) break;
    }
    expect(fires).toBe(1);
    expect(centre).toBeGreaterThan(0.35);
    expect(centre).toBeLessThan(0.7);
    expect(clock.mode).toBe("idle");
    expect(waveIntensity(1)).toBe(0);
    const extra = stepWave(clock, 32);
    expect(extra.fireCrest).toBe(false);
    expect(extra.done).toBe(false);
  });

  it("uses a short crossfade, and swaps at the clear frame, when motion is reduced", () => {
    let clock = beginWave({ reduced: true, axis: "y" });
    expect(clock.mode).toBe("crossfade");
    expect(clock.durationMs).toBe(CROSSFADE_MS);
    expect(clock.durationMs).toBeLessThan(WAVE_MIN_MS);
    expect(crossfadeOpacity(0)).toBe(1);
    expect(crossfadeOpacity(0.5)).toBe(0);
    expect(crossfadeOpacity(1)).toBe(1);

    let fires = 0;
    let opacityAtCrest = 1;
    for (let step = 0; step < 80; step += 1) {
      const next = stepWave(clock, 16);
      if (next.fireCrest) {
        fires += 1;
        opacityAtCrest = crossfadeOpacity(next.clock.linear);
      }
      clock = next.clock;
      if (next.done) break;
    }
    expect(fires).toBe(1);
    expect(opacityAtCrest).toBeLessThan(0.08);
    expect(clock.mode).toBe("idle");
  });

  it("does nothing while idle", () => {
    const clock = beginWave({ reduced: false, axis: "x" });
    const idle = stepWave({ ...clock, mode: "idle" }, 500);
    expect(idle.fireCrest).toBe(false);
    expect(idle.done).toBe(false);
    expect(idle.clock.mode).toBe("idle");
    expect(idle.clock.elapsedMs).toBe(0);
  });

  it("picks the axis from the shape, and honours an explicit one", () => {
    expect(resolveAxis("auto", 240, 48)).toBe("x");
    expect(resolveAxis("auto", 80, 220)).toBe("y");
    expect(resolveAxis("y", 240, 48)).toBe("y");
    expect(resolveAxis("x", 80, 220)).toBe("x");
    expect(bandPlacement("x", 0.5).left).toBe("50%");
    expect(bandPlacement("y", 0).top).toBe("100%");
    expect(bandPlacement("y", 1).top).toBe("0%");
  });
});

describe("distortion wave tints", () => {
  it("uses greens and yellows for success, blues and cyans for send, and the accent when neutral", () => {
    const accent: [number, number, number] = [0.2, 0.3, 0.9];
    const success = tintPalette("success", accent);
    expect(success.some(([r, g, b]) => g > r && g > b && g > 0.6)).toBe(true);
    expect(success.some(([r, g, b]) => r > 0.75 && g > 0.65 && r > b)).toBe(true);
    const send = tintPalette("send", accent);
    expect(send.some(([r, g, b]) => b > 0.85 && b > r && b > g * 0.9)).toBe(true);
    expect(send.some(([r, g, b]) => g > 0.75 && b > 0.75 && r < 0.5)).toBe(true);
    const neutral = tintPalette("neutral", accent);
    expect(neutral[0]).toEqual(accent);
  });
});

describe("distortion wave hold", () => {
  it("shows progress immediately and holds the previous face until the crest", () => {
    let state = createCrestHold("idle", "idle", 0);
    state = reduceCrestHold(state, "slicing", "slicing", 0, true);
    expect(visibleHold(state, "slicing")).toBe("slicing");
    expect(state.trigger).toBe(0);

    state = reduceCrestHold(state, "1 h 11 m", "done", 1, true);
    expect(state.running).toBe(true);
    expect(state.trigger).toBe(1);
    expect(visibleHold(state, "1 h 11 m")).toBe("slicing");

    state = crestRelease(state, "1 h 11 m", "done");
    expect(state.running).toBe(false);
    expect(visibleHold(state, "1 h 11 m")).toBe("1 h 11 m");
  });

  it("does not play when the effect is switched off", () => {
    let state = createCrestHold("slicing", "slicing", 0);
    state = reduceCrestHold(state, "done", "done", 1, false);
    expect(state.running).toBe(false);
    expect(state.trigger).toBe(0);
    expect(visibleHold(state, "done")).toBe("done");
  });

  it("reveals at once if the effect is switched off mid-wave", () => {
    let state = reduceCrestHold(createCrestHold("slicing", "slicing", 0), "done", "done", 1, true);
    expect(state.running).toBe(true);
    state = reduceCrestHold(state, "done", "done", 1, false);
    expect(state.running).toBe(false);
    expect(visibleHold(state, "done")).toBe("done");
  });
});

describe("displacement map", () => {
  it("leaves the field neutral outside the band and pushes pixels inside it", () => {
    const width = 32;
    const height = 8;
    const data = new Uint8ClampedArray(width * height * 4);
    paintDisplacement(data, width, height, 0.5, "x", 1);
    let crestShift = 0;
    let edgeShift = 0;
    for (let y = 0; y < height; y += 1) {
      edgeShift = Math.max(edgeShift, Math.abs(data[(y * width) * 4] - 128));
      crestShift = Math.max(crestShift, Math.abs(data[(y * width + 16) * 4] - 128));
    }
    expect(edgeShift).toBeLessThan(8);
    expect(crestShift).toBeGreaterThan(8);

    const calm = new Uint8ClampedArray(width * height * 4);
    paintDisplacement(calm, width, height, 0.5, "x", 0);
    expect(calm[(4 * width + 16) * 4]).toBe(128);
  });
});

describe("distortion wave preference", () => {
  it("is on unless it has been switched off, and the copy stays in British English", () => {
    localStorage.clear();
    expect(readDistortionWaves()).toBe(true);
    writeDistortionWaves(false);
    expect(readDistortionWaves()).toBe(false);
    expect(localStorage.getItem("shale.distortion-wave")).toBe("0");
    writeDistortionWaves(true);
    expect(readDistortionWaves()).toBe(true);
    const copy = `${DISTORTION_WAVE_LABEL} ${DISTORTION_WAVE_HINT}`.toLowerCase();
    expect(copy).toContain("colour");
    expect(copy).not.toContain("deep field");
    expect(copy).not.toContain("deep-field");
  });
});
