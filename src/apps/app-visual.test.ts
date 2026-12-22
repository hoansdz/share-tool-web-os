import { describe, expect, it } from "vitest";
import { resolveAppVisual } from "./app-visual";
import { STORE_APPS } from "./native/store/catalog";
import { PROJECT_TEMPLATES } from "./native/studio/templates";

describe("resolveAppVisual", () => {
  it("gives every store app its catalog icon, whatever its manifest says", () => {
    for (const app of STORE_APPS) {
      expect(resolveAppVisual(app.id, { icon: "notebook", engine: "autolang" }), app.id).toEqual({
        icon: app.icon,
        accent: app.accent,
      });
      expect(resolveAppVisual(app.id), app.id).toEqual({ icon: app.icon, accent: app.accent });
    }
  });

  it("uses a known manifest icon for user apps and falls back otherwise", () => {
    expect(resolveAppVisual("my-app", { icon: "terminal", engine: "quickjs" })).toEqual({ icon: "terminal", accent: "cyan" });
    expect(resolveAppVisual("my-app", { icon: "khong-co", engine: "autolang" })).toEqual({ icon: "notebook", accent: "amber" });
    expect(resolveAppVisual("my-app")).toEqual({ icon: "notebook", accent: "amber" });
  });

  it("tells the utility apps apart", () => {
    const seen = STORE_APPS.filter((app) => !app.builtIn).map((app) => `${app.icon}/${app.accent}`);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("lists the same version as the starter template it installs", () => {
    for (const app of STORE_APPS) {
      const template = PROJECT_TEMPLATES.find((item) => item.id === app.id);
      if (template?.version) expect(app.version, app.id).toBe(template.version);
    }
  });
});
