import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolButton } from "./ui";

const render = (props: { tone?: "primary"; active?: boolean }) =>
  renderToStaticMarkup(createElement(ToolButton, { ...props, children: "Mở" }));

describe("ToolButton", () => {
  it("keeps primary and active buttons readable on hover", () => {
    expect(render({})).toContain("hover:bg-white");
    expect(render({ tone: "primary" })).not.toContain("hover:bg-white");
    expect(render({ active: true })).not.toContain("hover:bg-white");
  });
});
