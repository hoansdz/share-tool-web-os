import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { listBuiltInApps, nativeManifest } from "@/apps/registry";
import { MobileAppGrid } from "./MobileWorkspace";

it("uses native history links for mobile apps and excludes desktop-only apps", () => {
  const apps = listBuiltInApps().map(nativeManifest);
  const desktop = { ...apps[0], id: "desktop-only", supportsMobile: false };
  const html = renderToStaticMarkup(createElement(MobileAppGrid, { apps: [...apps, desktop] }));
  for (const app of apps.filter((item) => item.supportsMobile)) expect(html).toContain('href="/share/' + app.id + '"');
  for (const app of apps.filter((item) => !item.supportsMobile)) expect(html).not.toContain('href="/share/' + app.id + '"');
  expect(html).not.toContain("desktop-only");
  expect(html).not.toContain('target="_blank"');
  expect(html).not.toContain("<button");
});
