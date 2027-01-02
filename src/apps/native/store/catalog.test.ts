import { describe, expect, it } from "vitest";
import { STORE_APPS } from "./catalog";

describe("App Store catalog", () => {
  it("marks App Studio templates as removable, Autolang-based, and owned by WebOS Admin", () => {
    for (const appId of ["calculator", "focus-clock"]) {
      const app = STORE_APPS.find((item) => item.id === appId);
      if (!app) throw new Error(`missing ${appId}`);
      expect(app.builtIn).toBe(false);
      expect(app.author).toBe("WebOS Admin");
      expect(app.supportsMobile).toBe(true);
      expect(app.badge).toBe("Autolang");
    }
  });

  it("lists a single editor for Markdown, text and code", () => {
    expect(STORE_APPS.filter(item => ["notepad-pro", "markdown-preview", "editor"].includes(item.id))
      .map(item => item.id)).toEqual(["editor"]);
  });

  it("keeps native system apps built in and declares mobile support explicitly", () => {
    for (const appId of ["files", "editor", "terminal", "settings"]) {
      const app = STORE_APPS.find((item) => item.id === appId);
      if (!app) throw new Error(`missing ${appId}`);
      expect(app.builtIn).toBe(true);
      expect(app.supportsMobile).toBe(true);
    }
    const studio = STORE_APPS.find((item) => item.id === "app-studio");
    if (!studio) throw new Error("missing app-studio");
    expect(studio.builtIn).toBe(true);
    expect(studio.supportsMobile).toBe(false);
  });

  it("lists uptime-monitor as an installable Autolang app in the dev category", () => {
    const app = STORE_APPS.find((item) => item.id === "uptime-monitor");
    if (!app) throw new Error("missing uptime-monitor");
    expect(app.builtIn).toBe(false);
    expect(app.category).toBe("dev");
    expect(app.supportsMobile).toBe(true);
    expect(app.badge).toBe("Autolang");
    expect(app.available).toBe(true);
  });

  it("lists save-game as an installable Autolang app in the dev category", () => {
    const app = STORE_APPS.find((item) => item.id === "save-game");
    expect(app).toMatchObject({ builtIn: false, category: "dev", supportsMobile: true, badge: "Autolang", available: true });
  });

  it("lists journal as an installable Autolang utility app with notebook icon", () => {
    const app = STORE_APPS.find((item) => item.id === "journal");
    if (!app) throw new Error("missing journal");
    expect(app.builtIn).toBe(false);
    expect(app.category).toBe("utility");
    expect(app.icon).toBe("notebook");
    expect(app.supportsMobile).toBe(true);
    expect(app.badge).toBe("Autolang");
    expect(app.available).toBe(true);
  });

  it("lists assistant as an installable Autolang utility app with calendar icon", () => {
    const app = STORE_APPS.find((item) => item.id === "assistant");
    if (!app) throw new Error("missing assistant");
    expect(app.builtIn).toBe(false);
    expect(app.category).toBe("utility");
    expect(app.icon).toBe("calendar");
    expect(app.supportsMobile).toBe(true);
    expect(app.badge).toBe("Autolang");
    expect(app.available).toBe(true);
  });

  it("no longer ships calculator, markdown-preview or focus-clock as public folders", async () => {
    const { existsSync } = await import("node:fs");
    for (const appId of ["calculator", "markdown-preview", "focus-clock"]) {
      expect(existsSync(`public/apps/${appId}`)).toBe(false);
    }
  });
});
