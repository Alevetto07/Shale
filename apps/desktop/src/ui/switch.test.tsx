import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Switch } from "./switch";
import { SwitchRow } from "./switch-row";

afterEach(() => cleanup());

describe("Switch", () => {
  it("keeps the knob inside the track classes and forwards disabled", () => {
    render(<Switch checked disabled aria-label="Timelapse" onCheckedChange={vi.fn()} />);
    const control = screen.getByRole("switch", { name: "Timelapse" });
    expect(control.className).toContain("ui-switch");
    expect(control.querySelector(".ui-switch__thumb")).toBeTruthy();
    expect((control as HTMLButtonElement).disabled).toBe(true);
    expect(control.getAttribute("data-state")).toBe("checked");
  });
});

describe("SwitchRow", () => {
  it("aligns the label with a switch that can be disabled", () => {
    render(
      <SwitchRow checked={false} disabled onChange={vi.fn()}>
        Bed levelling
      </SwitchRow>,
    );
    const control = screen.getByRole("switch", { name: "Bed levelling" });
    expect((control as HTMLButtonElement).disabled).toBe(true);
    expect(control.closest(".ui-switch-row")?.getAttribute("data-disabled")).toBe("1");
  });
});
