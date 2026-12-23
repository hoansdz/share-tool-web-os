import { describe, expect, it } from "vitest";
import { buildAnalysisShadow } from "./autolang-analysis-shadow";

describe("buildAnalysisShadow", () => {
  it("only moves a source without constructors down", () => {
    const shadow = buildAnalysisShadow("fun a() { }", 3);
    expect(shadow.source).toBe("\n\n\nfun a() { }");
    expect(shadow.toShadow(4)).toBe(7);
    expect(shadow.toOriginal(7)).toBe(4);
    expect(shadow.toOriginal(0)).toBeNull();
  });

  it("repeats a constructor as a method and maps both copies back", () => {
    const source = "class A(){ val x: Int\n constructor(n: Int) { super(k = n, 2)\n this.x = n } }";
    const shadow = buildAnalysisShadow(source, 0);
    expect(shadow.source).toContain("var x: Int");
    expect(shadow.source).toContain("fun ctorShadow0(n: Int) {");
    expect(shadow.source.match(/super/g)).toHaveLength(1);
    const offset = source.indexOf("x = n");
    const mapped = shadow.toShadow(offset);
    expect(mapped).toBeGreaterThan(shadow.source.indexOf("ctorShadow0"));
    expect(shadow.source.slice(mapped, mapped + 5)).toBe("x = n");
    expect(shadow.toOriginal(mapped)).toBe(offset);
  });

  it("ignores constructors in comments and incomplete ones", () => {
    const source = "// constructor() { }\nclass A { constructor( ";
    expect(buildAnalysisShadow(source, 0).source).toBe(source);
  });
});
