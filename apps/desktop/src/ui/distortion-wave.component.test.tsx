import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DistortionWave, useCrestHold } from "./distortion-wave";

function mockReducedMotion(reduce: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DistortionWave", () => {
  it("draws nothing and runs no loop while idle", () => {
    mockReducedMotion(false);
    const onCrest = vi.fn();
    const { container } = render(
      <DistortionWave trigger={0} onCrest={onCrest} target="slice-pill">
        <span>Slice</span>
      </DistortionWave>,
    );
    const host = container.querySelector(".distortion-wave");
    expect(host?.getAttribute("data-playing")).toBe("0");
    expect(host?.getAttribute("data-mode")).toBe("idle");
    expect(container.querySelector("canvas")).toBeNull();
    expect(onCrest).not.toHaveBeenCalled();
  });

  it("crossfades instead of distorting when reduced motion is requested", async () => {
    mockReducedMotion(true);
    const onCrest = vi.fn();
    const { container, rerender } = render(
      <DistortionWave trigger={0} onCrest={onCrest} tint="success">
        <span>Slicing layers</span>
      </DistortionWave>,
    );
    rerender(
      <DistortionWave trigger={1} onCrest={onCrest} tint="success">
        <span>Slicing layers</span>
      </DistortionWave>,
    );
    await waitFor(() => {
      expect(container.querySelector(".distortion-wave")?.getAttribute("data-ran")).toBe("crossfade");
    });
    expect(container.querySelector(".distortion-wave__gl")).toBeNull();
    await waitFor(() => expect(onCrest).toHaveBeenCalledTimes(1), { timeout: 2000 });
    await waitFor(() => {
      expect(container.querySelector(".distortion-wave")?.getAttribute("data-playing")).toBe("0");
    });
  });

  it("calls onCrest immediately when the effect is switched off", async () => {
    mockReducedMotion(false);
    const onCrest = vi.fn();
    const { rerender, container } = render(
      <DistortionWave trigger={0} enabled={false} onCrest={onCrest}>
        <span>Send and print</span>
      </DistortionWave>,
    );
    rerender(
      <DistortionWave trigger={1} enabled={false} onCrest={onCrest}>
        <span>Send and print</span>
      </DistortionWave>,
    );
    await waitFor(() => expect(onCrest).toHaveBeenCalledTimes(1));
    expect(container.querySelector(".distortion-wave")?.getAttribute("data-playing")).toBe("0");
    expect(container.querySelector("canvas")).toBeNull();
  });
});

describe("useCrestHold", () => {
  it("keeps the slicing face until the crest", async () => {
    const { renderHook, act } = await import("@testing-library/react");
    const { result, rerender } = renderHook(
      (props: { face: string; sig: string; token: number; enabled: boolean }) =>
        useCrestHold(props.face, props.sig, props.token, props.enabled),
      { initialProps: { face: "Slicing layers", sig: "busy", token: 0, enabled: true } },
    );
    rerender({ face: "1 h 11 m", sig: "done", token: 1, enabled: true });
    expect(result.current.shown).toBe("Slicing layers");
    expect(result.current.running).toBe(true);
    expect(result.current.trigger).toBe(1);
    act(() => result.current.onCrest());
    expect(result.current.shown).toBe("1 h 11 m");
    expect(result.current.running).toBe(false);
  });
});
