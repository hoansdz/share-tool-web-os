import { afterEach, describe, expect, it } from "vitest";
import {
  buildFontFamilyMap,
  clearAppAssets,
  extractFontAssets,
  getAppAssets,
  setAppAssets,
} from "./app-assets";

describe("app-assets registry", () => {
  afterEach(() => {
    clearAppAssets("demo-app");
    clearAppAssets("other-app");
  });

  it("stores, retrieves, replaces, and clears assets per app", () => {
    expect(getAppAssets("demo-app")).toBeUndefined();

    const assets = {
      "assets/logo.png": { mime: "image/png", data: "AAAA" },
    };
    setAppAssets("demo-app", assets);
    expect(getAppAssets("demo-app")).toEqual(assets);
    expect(getAppAssets("other-app")).toBeUndefined();

    setAppAssets("demo-app", {});
    expect(getAppAssets("demo-app")).toBeUndefined();

    setAppAssets("demo-app", assets);
    clearAppAssets("demo-app");
    expect(getAppAssets("demo-app")).toBeUndefined();
  });

  it("ignores empty appId", () => {
    setAppAssets("", { "assets/a.png": { mime: "image/png", data: "AAAA" } });
    expect(getAppAssets("")).toBeUndefined();
    clearAppAssets("");
  });

  it("builds deterministic CSS font family maps for supported font MIME types only", () => {
    const assets = {
      "assets/MyFont.woff2": { mime: "font/woff2", data: "AAAA" },
      "assets/sub/Heading Bold.ttf": { mime: "FONT/TTF", data: "BBBB" },
      "assets/icon.png": { mime: "image/png", data: "CCCC" },
      "assets/legacy.eot": { mime: "application/vnd.ms-fontobject", data: "DDDD" },
      "assets/body.otf": { mime: "font/otf", data: "EEEE" },
      "assets/mono.woff": { mime: "font/woff", data: "FFFF" },
    };

    expect(buildFontFamilyMap("my.app/demo", assets)).toEqual({
      "assets/MyFont.woff2": "webos-app-my-app-demo-MyFont",
      "assets/sub/Heading Bold.ttf": "webos-app-my-app-demo-Heading-Bold",
      "assets/body.otf": "webos-app-my-app-demo-body",
      "assets/mono.woff": "webos-app-my-app-demo-mono",
    });
    expect(buildFontFamilyMap("demo-app", undefined)).toEqual({});
  });

  it("extracts font assets with safe family names and skips empty or non-font entries", () => {
    const assets = {
      "assets/MyFont.woff2": { mime: "font/woff2", data: "AAAA" },
      "assets/empty.woff": { mime: "font/woff", data: "" },
      "assets/logo.webp": { mime: "image/webp", data: "BBBB" },
      "assets/fonts/Inter Regular.otf": { mime: "font/otf", data: "CCCC" },
    };

    expect(extractFontAssets(assets)).toEqual([
      { path: "assets/MyFont.woff2", family: "MyFont", mime: "font/woff2", data: "AAAA" },
      { path: "assets/fonts/Inter Regular.otf", family: "Inter-Regular", mime: "font/otf", data: "CCCC" },
    ]);

    expect(extractFontAssets(assets, "note app")).toEqual([
      { path: "assets/MyFont.woff2", family: "webos-app-note-app-MyFont", mime: "font/woff2", data: "AAAA" },
      { path: "assets/fonts/Inter Regular.otf", family: "webos-app-note-app-Inter-Regular", mime: "font/otf", data: "CCCC" },
    ]);

    expect(extractFontAssets(undefined)).toEqual([]);
  });
});
