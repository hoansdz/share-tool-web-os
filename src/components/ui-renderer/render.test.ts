import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadRemoteImage } from "./ImageNode";
import { expect, it, vi } from "vitest";
import { ContextMenuProvider } from "@/components/shell/ContextMenu";
import { SchemaRenderer } from "./SchemaRenderer";
import { validateUiJson } from "@/runtime/contracts/ui";

it("renders the standalone app content without shell chrome and applies styles directly to text", () => {
  const result = validateUiJson(JSON.stringify({ root: {
    type: "text", value: "Hello", modifier: { background: "#112233", color: "#ffffff", textAlign: "center", fontSize: 18 },
  }}));
  if (!result.ok) throw new Error(result.error);
  const html = renderToStaticMarkup(createElement(ContextMenuProvider, {
    children: createElement(SchemaRenderer, { instanceId: "shared", schema: result.schema }),
  }));
  expect(html).toContain("background:#112233");
  expect(html).toContain("text-align:center");
  expect(html).toContain("font-size:18px");
  expect(html).toContain(">Hello<");
  expect(html).not.toContain("os-taskbar");
});

it("renders inline images but blocks unlisted image origins inside columns", () => {
  const result = validateUiJson(JSON.stringify({ root: { type: "column", children: [
    { type: "image", src: "data:image/png;base64,AAAA", alt: "inline", fit: "cover" },
    { type: "image", src: "https://cdn.example.org/a.png", alt: "blocked" },
    { type: "image", src: "https://cdn.example.com/a.png", alt: "permitted" },
  ] } }));
  if (!result.ok) throw new Error(result.error);
  const html = renderToStaticMarkup(createElement(ContextMenuProvider, {
    children: createElement(SchemaRenderer, {
      instanceId: "shared", schema: result.schema, allowedOrigins: ["https://cdn.example.com"],
    }),
  }));
  expect(html).toContain('alt="inline"');
  expect(html).toContain("object-fit:cover");
  expect(html).toContain("Nguồn ảnh chưa được cấp quyền · blocked");
  expect(html).toContain("Đang tải ảnh… · permitted");
  expect(html).not.toContain("https://cdn.example.org");
});

it("rejects unsafe image sources", () => {
  for (const src of ["javascript:alert(1)", "data:image/svg+xml;base64,AAAA", "http://example.org/a.png", "https://x:y@example.org/image"]) {
    expect(validateUiJson(JSON.stringify({ root: { type: "image", src } })).ok).toBe(false);
  }
});

it("omits credentials, rejects redirects and only accepts supported image responses", async () => {
  const fetchImage = vi.fn()
    .mockResolvedValueOnce(new Response(new Uint8Array([1, 2]), { headers: { "Content-Type": "image/png" } }))
    .mockResolvedValueOnce(new Response("<html/>", { headers: { "Content-Type": "text/html" } }))
    .mockResolvedValueOnce(new Response(new Uint8Array(8388609), { headers: { "Content-Type": "image/png" } }));
  vi.stubGlobal("fetch", fetchImage);
  try {
    const src = "https://cdn.example.org/a.png";
    const signal = new AbortController().signal;
    expect(await loadRemoteImage(src, signal)).toMatchObject({ type: "image/png", size: 2 });
    expect(fetchImage).toHaveBeenCalledWith(src, {
      signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    });
    await expect(loadRemoteImage(src, signal)).rejects.toThrow("Unsupported image");
    await expect(loadRemoteImage(src, signal)).rejects.toThrow("Image too large");
  } finally {
    vi.unstubAllGlobals();
  }
});
