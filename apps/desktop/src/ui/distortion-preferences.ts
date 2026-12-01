/** Preference for the distortion wave. On unless the user has switched it off. */

export const DISTORTION_WAVE_KEY = "shale.distortion-wave";

export const DISTORTION_WAVE_LABEL = "Distortion waves";

export const DISTORTION_WAVE_HINT =
  "A glass wave plays when slicing finishes, a file is sent to the printer, or a plate action completes. The colour follows the theme. Reduced motion uses a crossfade.";

export function readDistortionWaves(): boolean {
  try {
    return window.localStorage.getItem(DISTORTION_WAVE_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeDistortionWaves(on: boolean): void {
  try {
    window.localStorage.setItem(DISTORTION_WAVE_KEY, on ? "1" : "0");
  } catch {
    // private mode or blocked storage
  }
}
