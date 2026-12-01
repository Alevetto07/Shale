import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloudState = vi.fn();
const cloudDevices = vi.fn();
const cloudLogin = vi.fn();
const cloudVerify = vi.fn();
const cloudSignOut = vi.fn();
const cloudSetRegion = vi.fn();
const cloudLoginWeb = vi.fn();
const cloudSend = vi.fn();

vi.mock("./api", () => ({
  cloudState: (...args: unknown[]) => cloudState(...args),
  cloudDevices: (...args: unknown[]) => cloudDevices(...args),
  cloudLogin: (...args: unknown[]) => cloudLogin(...args),
  cloudVerify: (...args: unknown[]) => cloudVerify(...args),
  cloudSignOut: (...args: unknown[]) => cloudSignOut(...args),
  cloudSetRegion: (...args: unknown[]) => cloudSetRegion(...args),
  cloudLoginWeb: (...args: unknown[]) => cloudLoginWeb(...args),
  cloudSend: (...args: unknown[]) => cloudSend(...args),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { CloudPanel } from "./CloudPanel";

const signedIn = {
  signedIn: true,
  account: "Bambu account",
  host: "https://api.bambulab.com",
};

beforeEach(() => {
  cleanup();
  cloudState.mockReset();
  cloudDevices.mockReset();
  cloudLogin.mockReset();
  cloudVerify.mockReset();
  cloudSignOut.mockReset();
  cloudSetRegion.mockReset();
  cloudLoginWeb.mockReset();
  cloudSend.mockReset();
});

describe("CloudPanel", () => {
  it("shows the sign-in form when the saved session was refused", async () => {
    cloudState.mockResolvedValue(signedIn);
    cloudDevices.mockRejectedValue(
      "The saved Bambu session is no longer accepted. Sign in again with your email and password. If Bambu asks for a code, enter the email verification code or the authenticator code.",
    );
    render(<CloudPanel taskName="plate" />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByText(/Sign in again with your email and password/)).toBeTruthy();
    expect(screen.queryByText(/asking the cloud for the printers/)).toBeNull();
  });

  it("shows a network error and the next action instead of waiting forever", async () => {
    cloudState.mockResolvedValue(signedIn);
    cloudDevices.mockRejectedValue(
      "GET /v1/iot-service/api/user/bind could not be reached: connection refused",
    );
    render(<CloudPanel taskName="plate" />);
    expect(await screen.findByText(/could not be reached/)).toBeTruthy();
    expect(screen.getByText(/Refresh to try again, or sign out and sign in again/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
    expect(screen.queryByText(/asking the cloud for the printers/)).toBeNull();
  });

  it("says when the account has no printers", async () => {
    cloudState.mockResolvedValue(signedIn);
    cloudDevices.mockResolvedValue([]);
    render(<CloudPanel taskName="plate" />);
    expect(await screen.findByText("No printers on this account.")).toBeTruthy();
    expect(screen.queryByText(/asking the cloud for the printers/)).toBeNull();
  });

  it("asks for the email code, then the authenticator code", async () => {
    cloudState.mockResolvedValue({
      signedIn: false,
      account: null,
      host: "https://api.bambulab.com",
    });
    cloudLogin
      .mockResolvedValueOnce({ needsCode: true, tfaKey: "key-1", kind: "email" })
      .mockResolvedValueOnce({ needsCode: true, tfaKey: "tfa-key", kind: "authenticator" });
    render(<CloudPanel taskName="plate" />);

    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "a@b.c" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Bambu sent a six-digit code to that address.")).toBeTruthy();
    expect(screen.getByLabelText("Email code")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter the code from your authenticator app.")).toBeTruthy();
    expect(screen.getByLabelText("Authenticator code")).toBeTruthy();
  });
});
