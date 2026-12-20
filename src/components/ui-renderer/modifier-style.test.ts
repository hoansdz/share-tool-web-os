import { describe, expect, it } from "vitest";
import { modifierStyle } from "./modifier-style";

describe("modifierStyle", () => {
  it("maps every supported option", () => {
    expect(modifierStyle({ padding: 12 })).toEqual({ padding: 12 });
    expect(modifierStyle({ rounded: 999 })).toEqual({ borderRadius: 999 });
    expect(modifierStyle({ width: 160 })).toEqual({ width: 160, maxWidth: "100%", flex: "0 0 auto" });
    expect(modifierStyle({ fill: 2 })).toEqual({ flex: "2 1 0%" });
    expect(modifierStyle({ align: "center" })).toEqual({ alignSelf: "center" });
  });

  it("maps the align keywords to flex values", () => {
    expect(modifierStyle({ align: "start" }).alignSelf).toBe("flex-start");
    expect(modifierStyle({ align: "end" }).alignSelf).toBe("flex-end");
    expect(modifierStyle({ align: "stretch" }).alignSelf).toBe("stretch");
  });

  it("keeps fill = 0 as intrinsic size", () => {
    expect(modifierStyle({ fill: 0 })).toEqual({});
  });

  it("ignores an empty modifier", () => {
    expect(modifierStyle({})).toEqual({});
  });
});

it("maps paint, typography, dimensions and effects", () => {
  expect(modifierStyle({
    background: "#fff", color: "#000", fontSize: 18, fontWeight: "bold", textAlign: "center",
    fontFamily: "mono", noWrap: true,
    fillMaxWidth: true, fillMaxHeight: true, height: 128, margin: 4, border: 1, borderColor: "#333",
    opacity: 0.75, aspectRatio: 1.5, shadow: 4,
  })).toMatchObject({
    background: "#fff", color: "#000", fontSize: 18, fontWeight: "bold", textAlign: "center",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace", whiteSpace: "nowrap",
    width: "100%", height: "100%", margin: 4, border: "1px solid #333",
    opacity: 0.75, aspectRatio: 1.5, boxShadow: "0 2px 4px #0003",
  });
});
