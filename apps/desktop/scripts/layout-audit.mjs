#!/usr/bin/env node
/**
 * Layout audit for the mocked desktop UI.
 *
 * Checks, at each theme and window size:
 * - no horizontal page overflow
 * - switches keep the knob inside the track and inside the card padding
 * - controls stay inside their cards
 * - text boxes do not overlap
 * - the Bambu Cloud status, heading, and switch labels share one typeface
 *
 *   node scripts/layout-audit.mjs --url http://127.0.0.1:1420
 *   node scripts/layout-audit.mjs --shots ../../docs/screens/layout
 */
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const desktop = path.dirname(fileURLToPath(import.meta.url + "/.."));
const require = createRequire(path.join(desktop, "package.json"));
const { chromium } = require("playwright");

const AUDIT_BUDGET_MS = 12 * 60 * 1000;
const ACTION_TIMEOUT_MS = 20_000;
const NAV_TIMEOUT_MS = 20_000;

const THEMES = ["deep-field", "saturn", "nebula", "lunar"];
const VIEWPORTS = [
  { name: "1280x800", width: 1280, height: 800, dpr: 1 },
  { name: "1920x1080", width: 1920, height: 1080, dpr: 1 },
  { name: "1024x768", width: 1024, height: 768, dpr: 1 },
  { name: "1280x800@1.5", width: 1280, height: 800, dpr: 1.5 },
];

const SCREENS = [
  { id: "home", path: "/?mock=home&recents=1", ready: ".home-pane, .start" },
  { id: "prepare", path: "/?mock=workspace-preview&pane=prepare", ready: ".workspace" },
  { id: "preview", path: "/?mock=workspace-preview&pane=preview", ready: ".workspace" },
  { id: "device-lan", path: "/?mock=device-lan&pane=device", ready: ".device" },
  { id: "device-cloud-in", path: "/?mock=device-cloud-in&pane=device", ready: ".cloud-panel" },
  { id: "device-cloud-out", path: "/?mock=device-cloud-out&pane=device", ready: ".cloud-panel" },
  { id: "models", path: "/?mock=workspace-preview&pane=models", ready: ".models-view, .models-layout, main" },
];

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function listArg(name, fallback) {
  const raw = arg(name, "");
  if (!raw) return fallback;
  return raw.split(",").map((item) => item.trim()).filter(Boolean);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function buildMock() {
  await new Promise((resolve, reject) => {
    const child = spawn("npm", ["run", "build"], {
      cwd: desktop,
      env: { ...process.env, VITE_SHALE_MOCK: "1" },
      // Ignore stdin so npm cannot sit on an open CI pipe.
      stdio: ["ignore", "inherit", "inherit"],
      shell: process.platform === "win32",
    });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`mock build exited ${code}`))));
  });
}

function killTree(child, signal) {
  if (!child?.pid || child.exitCode != null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // already gone
    }
  }
}

async function stopServer(child) {
  if (!child || child.exitCode != null) return;
  const exited = new Promise((resolve) => {
    if (child.exitCode != null) resolve();
    else child.once("exit", () => resolve());
  });
  killTree(child, "SIGTERM");
  const finished = await Promise.race([
    exited.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 3000)),
  ]);
  if (!finished && child.exitCode == null) killTree(child, "SIGKILL");
  child.unref();
}

async function previewServer() {
  const port = await freePort();
  const viteJs = path.join(desktop, "node_modules", "vite", "bin", "vite.js");
  // Launch vite itself, in its own process group, so the audit can kill it.
  // Spawning npx left vite reparented and holding the stdio pipe, and Node
  // then waited forever after the checks had already passed.
  const child = spawn(
    process.execPath,
    [viteJs, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      cwd: desktop,
      env: { ...process.env, VITE_SHALE_MOCK: "1", CI: "1" },
      stdio: ["ignore", "inherit", "inherit"],
      detached: process.platform !== "win32",
      windowsHide: true,
    },
  );
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(base, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return { child, base };
    } catch {
      if (child.exitCode != null) break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  await stopServer(child);
  throw new Error("vite preview did not start");
}

function withTheme(url, theme) {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}uiStyle=${theme}`;
}

async function measure(page) {
  return page.evaluate(() => {
    const issues = [];
    const clips = (value) => value === "hidden" || value === "auto" || value === "scroll" || value === "clip";
    const visibleBox = (el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return null;
      let left = rect.left;
      let right = rect.right;
      let top = rect.top;
      let bottom = rect.bottom;
      let node = el.parentElement;
      while (node && node !== document.documentElement) {
        const style = getComputedStyle(node);
        if (clips(style.overflowX) || clips(style.overflowY)) {
          const box = node.getBoundingClientRect();
          if (clips(style.overflowX)) {
            left = Math.max(left, box.left);
            right = Math.min(right, box.right);
          }
          if (clips(style.overflowY)) {
            top = Math.max(top, box.top);
            bottom = Math.min(bottom, box.bottom);
          }
        }
        node = node.parentElement;
      }
      if (right - left < 4 || bottom - top < 4) return null;
      return { left, right, top, bottom };
    };

    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth + 2) {
      issues.push({
        kind: "horizontal-overflow",
        where: "document",
        extra: root.scrollWidth - root.clientWidth,
      });
    }

    const family = (value) => value.split(",")[0].replace(/["']/g, "").trim().toLowerCase();

    document.querySelectorAll(".ui-switch").forEach((el) => {
      const thumb = el.querySelector(".ui-switch__thumb");
      if (!thumb) return;
      const track = el.getBoundingClientRect();
      const knob = thumb.getBoundingClientRect();
      if (track.width < 2) return;
      const label = (el.closest(".ui-switch-row")?.innerText || el.getAttribute("aria-label") || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 48);
      const slack = {
        left: knob.left - track.left,
        right: track.right - knob.right,
        top: knob.top - track.top,
        bottom: track.bottom - knob.bottom,
      };
      if (slack.left < -0.5 || slack.right < -0.5 || slack.top < -0.5 || slack.bottom < -0.5) {
        issues.push({
          kind: "knob-outside-track",
          label,
          slack: Object.fromEntries(Object.entries(slack).map(([key, value]) => [key, +value.toFixed(2)])),
        });
      }
      const card = el.closest(
        ".cloud-panel, .device-panel, .device-live, .ui-dialog, .panel, .frame, .slice-dock",
      );
      if (card) {
        const box = card.getBoundingClientRect();
        const style = getComputedStyle(card);
        const padRight = parseFloat(style.paddingRight) || 0;
        const padLeft = parseFloat(style.paddingLeft) || 0;
        const innerRight = box.right - padRight;
        const innerLeft = box.left + padLeft;
        if (knob.right > innerRight + 0.5 || knob.left < innerLeft - 0.5) {
          issues.push({
            kind: "knob-outside-padding",
            label,
            card: card.className.toString().slice(0, 60),
            past: +Math.max(knob.right - innerRight, innerLeft - knob.left).toFixed(2),
          });
        }
      }
    });

    const cards = document.querySelectorAll(
      ".cloud-panel, .device-panel, .device-card, .device-live, .ui-dialog, .settings-shell, .setup-wizard, .slice-dock, .job-card, .home-card, .start-panel-sheet, .frame",
    );
    cards.forEach((card) => {
      const box = card.getBoundingClientRect();
      if (box.width < 8 || box.height < 8) return;
      if (card.scrollWidth > card.clientWidth + 2) {
        issues.push({
          kind: "card-overflow",
          card: card.className.toString().slice(0, 70),
          extra: card.scrollWidth - card.clientWidth,
        });
      }
      card.querySelectorAll("button, input, select, textarea, .ui-switch, .ui-slider__thumb").forEach((control) => {
        const rect = visibleBox(control);
        if (!rect) return;
        const style = getComputedStyle(control);
        if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return;
        if (rect.right > box.right + 1.5 || rect.left < box.left - 1.5) {
          const name = (control.getAttribute("aria-label") || control.innerText || control.className || "")
            .toString()
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 40);
          issues.push({
            kind: "control-escapes-card",
            name,
            card: card.className.toString().slice(0, 60),
            past: +Math.max(rect.right - box.right, box.left - rect.left).toFixed(2),
          });
        }
      });
    });

    const cloud = document.querySelector(".cloud-panel");
    if (cloud) {
      const line = cloud.querySelector(".cloud-line");
      const legend = cloud.querySelector("legend");
      const row = cloud.querySelector(".ui-switch-row");
      if (line && row) {
        const lineFamily = family(getComputedStyle(line).fontFamily);
        const rowFamily = family(getComputedStyle(row).fontFamily);
        const legendFamily = legend ? family(getComputedStyle(legend).fontFamily) : rowFamily;
        if (lineFamily !== rowFamily || legendFamily !== rowFamily) {
          issues.push({
            kind: "mixed-font",
            line: lineFamily,
            legend: legendFamily,
            labels: rowFamily,
          });
        }
      }
      const field = cloud.querySelector(".send-options");
      const previous = field?.previousElementSibling;
      if (legend && previous) {
        const gap = legend.getBoundingClientRect().top - previous.getBoundingClientRect().bottom;
        if (gap < 12) {
          issues.push({ kind: "print-options-tight", gap: +gap.toFixed(2) });
        }
      }
    }

    const skip = (el) =>
      Boolean(
        el.closest(
          ".viewport-mock, .plate-field, .ui-sidebar, canvas, svg, [data-sonner-toaster], .toaster",
        ),
      );
    const leaves = [...document.querySelectorAll("p, span, label, legend, h1, h2, h3, a, li, button, dd, dt")]
      .filter((el) => {
        if (skip(el)) return false;
        const rect = visibleBox(el);
        if (!rect) return false;
        el.__visible = rect;
        if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
          return false;
        }
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return false;
        return [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim().length > 0);
      })
      .slice(0, 280);
    const overlaps = [];
    for (let i = 0; i < leaves.length; i += 1) {
      for (let j = i + 1; j < leaves.length; j += 1) {
        const a = leaves[i];
        const b = leaves[j];
        if (a.contains(b) || b.contains(a)) continue;
        if (a.closest("button, a, label") && a.closest("button, a, label") === b.closest("button, a, label")) continue;
        const layerOf = (node) =>
          node.closest(
            ".ui-dialog, .ui-command-palette, .setup-wizard, .ui-dropdown, [data-sonner-toaster], [data-sonner-toast]",
          );
        const layerA = layerOf(a);
        const layerB = layerOf(b);
        if (layerA !== layerB) continue;
        const ar = a.__visible;
        const br = b.__visible;
        const ix = Math.min(ar.right, br.right) - Math.max(ar.left, br.left);
        const iy = Math.min(ar.bottom, br.bottom) - Math.max(ar.top, br.top);
        if (ix < 8 || iy < 8) continue;
        const smaller = Math.min(ar.width * ar.height, br.width * br.height);
        if ((ix * iy) / smaller < 0.45) continue;
        overlaps.push({
          a: (a.innerText || "").replace(/\s+/g, " ").trim().slice(0, 32),
          b: (b.innerText || "").replace(/\s+/g, " ").trim().slice(0, 32),
        });
        if (overlaps.length >= 6) break;
      }
      if (overlaps.length >= 6) break;
    }
    if (overlaps.length) issues.push({ kind: "text-overlap", sample: overlaps });

    return issues;
  });
}

async function main() {
  const themes = listArg("--themes", THEMES);
  const widths = listArg("--widths", null);
  const viewports = widths
    ? VIEWPORTS.filter((viewport) => widths.includes(String(viewport.width)) || widths.includes(viewport.name))
    : VIEWPORTS;
  const shotsDir = arg("--shots", "");
  const givenUrl = arg("--url", "");
  let child = null;
  let base = givenUrl;
  const budget = setTimeout(() => {
    console.error(`layout audit exceeded ${AUDIT_BUDGET_MS}ms`);
    if (child) killTree(child, "SIGKILL");
    process.exit(1);
  }, AUDIT_BUDGET_MS);
  const onSignal = () => {
    if (child) killTree(child, "SIGKILL");
    process.exit(1);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  let browser = null;
  const found = [];

  try {
    if (!base) {
      await buildMock();
      const preview = await previewServer();
      child = preview.child;
      base = preview.base;
    }
    if (shotsDir) await mkdir(shotsDir, { recursive: true });
    browser = await chromium.launch({
      timeout: 30_000,
      args: ["--use-angle=swiftshader-webgl", "--enable-webgl", "--ignore-gpu-blocklist"],
    });
    for (const viewport of viewports) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: viewport.dpr,
      });
      context.setDefaultTimeout(ACTION_TIMEOUT_MS);
      context.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
      const page = await context.newPage();
      for (const theme of themes) {
        for (const screen of SCREENS) {
          const errors = [];
          const onError = (err) => errors.push(err.message);
          page.on("pageerror", onError);
          await page.goto(base + withTheme(screen.path, theme), { waitUntil: "domcontentloaded" });
          await page.locator(screen.ready).first().waitFor({ timeout: 15_000 });
          await page.waitForTimeout(450);
          const issues = await measure(page);
          for (const issue of issues) {
            found.push({ screen: screen.id, theme, viewport: viewport.name, ...issue });
          }
          for (const message of errors) {
            found.push({ screen: screen.id, theme, viewport: viewport.name, kind: "page-error", message });
          }
          page.off("pageerror", onError);
          if (
            shotsDir &&
            screen.id === "device-cloud-in" &&
            (theme === "lunar" || theme === "deep-field")
          ) {
            const panel = page.locator(".cloud-panel");
            if (await panel.count()) {
              await panel.screenshot({
                path: path.join(shotsDir, `cloud-${theme}-${viewport.name}.png`),
              });
            }
            await page.screenshot({
              path: path.join(shotsDir, `device-cloud-${theme}-${viewport.name}.png`),
            });
          }
        }

        if (viewport.name === "1280x800" || viewport.name === "1024x768") {
          await page.goto(base + withTheme("/?mock=home&recents=1", theme), { waitUntil: "domcontentloaded" });
          await page.locator(".home-pane, .start").first().waitFor({ timeout: 15_000 });
          const settings = page.getByRole("button", { name: "Settings" }).first();
          if (await settings.count()) {
            await settings.click();
            await page.waitForTimeout(400);
            const issues = await measure(page);
            for (const issue of issues) found.push({ screen: "settings", theme, viewport: viewport.name, ...issue });
            if (shotsDir && theme === "lunar" && viewport.name === "1280x800") {
              await page.screenshot({ path: path.join(shotsDir, "settings-lunar-1280x800.png") });
            }
          }

          await page.goto(base + withTheme("/?mock=home&setup=1", theme), { waitUntil: "domcontentloaded" });
          await page.locator(".setup-wizard, .ui-dialog").first().waitFor({ timeout: 15_000 });
          await page.waitForTimeout(300);
          const wizardIssues = await measure(page);
          for (const issue of wizardIssues) {
            found.push({ screen: "setup-wizard", theme, viewport: viewport.name, ...issue });
          }
          if (shotsDir && theme === "lunar" && viewport.name === "1280x800") {
            await page.screenshot({ path: path.join(shotsDir, "wizard-lunar-1280x800.png") });
          }

          await page.goto(base + withTheme("/?mock=device-lan&pane=device", theme), {
            waitUntil: "domcontentloaded",
          });
          await page.locator(".device").first().waitFor({ timeout: 15_000 });
          const send = page.getByRole("button", { name: "Send and print" });
          if (await send.count()) {
            await send.click();
            await page.locator(".ui-dialog").first().waitFor({ timeout: 8_000 });
            await page.waitForTimeout(300);
            const dialogIssues = await measure(page);
            for (const issue of dialogIssues) {
              found.push({ screen: "send-dialog", theme, viewport: viewport.name, ...issue });
            }
            if (shotsDir && theme === "lunar" && viewport.name === "1280x800") {
              await page.locator(".ui-dialog").first().screenshot({
                path: path.join(shotsDir, "send-dialog-lunar-1280x800.png"),
              });
            }
            await page.keyboard.press("Escape");
          }

          await page.goto(base + withTheme("/?mock=device-cloud-in&pane=device", theme), {
            waitUntil: "domcontentloaded",
          });
          await page.locator(".cloud-panel").first().waitFor({ timeout: 15_000 });
          const sendPlate = page.locator(".cloud-device button").first();
          if (await sendPlate.count()) {
            await sendPlate.click();
            await page.locator("[data-sonner-toast], [data-sonner-toaster] li").first().waitFor({ timeout: 8_000 }).catch(() => undefined);
            await page.waitForTimeout(250);
            const toastIssues = await measure(page);
            for (const issue of toastIssues) {
              found.push({ screen: "toast", theme, viewport: viewport.name, ...issue });
            }
            if (shotsDir && theme === "lunar" && viewport.name === "1280x800") {
              await page.screenshot({ path: path.join(shotsDir, "toast-lunar-1280x800.png") });
            }
          }

          const search = page.getByRole("button", { name: /Search/ }).first();
          if (await search.count()) {
            await search.click();
            await page.locator(".ui-command-palette").first().waitFor({ timeout: 8_000 }).catch(() => undefined);
            await page.waitForTimeout(200);
            const paletteIssues = await measure(page);
            for (const issue of paletteIssues) {
              found.push({ screen: "command-palette", theme, viewport: viewport.name, ...issue });
            }
            await page.keyboard.press("Escape");
          }

          if (theme === "lunar" && viewport.name === "1280x800") {
            const probe = page.locator(".cloud-panel .ui-switch").first();
            if (await probe.count()) {
              await probe.focus();
              await page.keyboard.press("Tab");
              await page.keyboard.press("Shift+Tab");
              const focus = await probe.evaluate((el) => {
                el.focus();
                const style = getComputedStyle(el);
                const visible = el.matches(":focus-visible") || el.matches(":focus");
                return {
                  visible,
                  outlineStyle: style.outlineStyle,
                  outlineWidth: style.outlineWidth,
                };
              });
              if (!focus.visible || focus.outlineStyle === "none" || parseFloat(focus.outlineWidth) === 0) {
                found.push({
                  screen: "device-cloud-in",
                  theme,
                  viewport: viewport.name,
                  kind: "missing-focus-ring",
                  ...focus,
                });
              }
              await probe.evaluate((el) => {
                el.disabled = true;
              });
              const disabled = await probe.evaluate((el) => {
                const style = getComputedStyle(el);
                const thumb = el.querySelector(".ui-switch__thumb");
                const track = el.getBoundingClientRect();
                const knob = thumb.getBoundingClientRect();
                return {
                  cursor: style.cursor,
                  opacity: style.opacity,
                  past: knob.right - track.right,
                };
              });
              if (disabled.cursor !== "not-allowed" || Number(disabled.opacity) < 0.9 || disabled.past > 0.5) {
                found.push({
                  screen: "device-cloud-in",
                  theme,
                  viewport: viewport.name,
                  kind: "disabled-switch",
                  ...disabled,
                });
              }
            }
          }
        }
      }
      await context.close();
    }
  } finally {
    clearTimeout(budget);
    if (browser) await browser.close();
    if (child) await stopServer(child);
  }

  const summary = {
    themes,
    viewports: viewports.map((viewport) => viewport.name),
    issues: found.length,
    found,
  };
  const out = arg("--report", "");
  if (out) {
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, JSON.stringify(summary, null, 2));
  }
  if (found.length) {
    console.error(JSON.stringify(found, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify({ ok: true, themes, viewports: viewports.map((item) => item.name) }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
