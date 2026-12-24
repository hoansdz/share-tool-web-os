import { describe, expect, it } from "vitest";
import { SDK_MODULES } from "@/runtime/worker/engine/autolang/sdk/registry";
import { AUTOLANG_DOC_SECTIONS, autolangDocsPlainText } from "./autolang-docs";

const SDK_SOURCE = SDK_MODULES.map((mod) => mod.source).join("\n\n");

describe("Autolang docs in App Studio", () => {
  const text = autolangDocsPlainText();

  it("lists every public SDK method and DTO field in the API reference", () => {
    const api = AUTOLANG_DOC_SECTIONS.find(section => section.id === "api")!;
    const rows = api.blocks.flatMap(block => block.kind === "table" ? block.rows : []);
    const reference = new Map(rows.map(([name, value]) => [name, value]));
    for (const [, name, body] of SDK_SOURCE.matchAll(/^class (Os\w*) \{([^]*?)^\}/gm)) {
      const signatures = Array.from(
        body.matchAll(/static fun ((?!__)\w+(?:<\w+>)?\([^)]*\): [\w<>?\[\]]+)/g),
        ([, signature]) => name + "." + signature.replace(/\s+/g, " ").replace("( ", "(").replace(" )", ")"),
      );
      // `xAsync(requestId, ...)` follows one rule, explained in its own section, so the table lists `x` only.
      const background = signatures.filter((signature) => signature.includes("Async("));
      const listed = signatures.filter((signature) => !background.includes(signature));
      const twins = listed.map((signature) =>
        signature.replace("(", "Async(requestId: String, ").replace(", )", ")").replace(/\): .*$/, "): Void"),
      );
      for (const signature of background) expect(twins).toContain(signature);
      expect(reference.get(name)?.split("\n"), name).toEqual(listed);
    }
    for (const [, name, fields] of SDK_SOURCE.matchAll(/^class (\w+)\(val (.*)\)/gm)) {
      expect(reference.get(name), name).toBe(fields.replaceAll("val ", ""));
    }
  });

  it("includes lifecycle, compiler and integration guidance with valid JSON examples", () => {
    for (const topic of ["onFileChanged", "onAsyncResult", "startAsync", "onOpenFile", "autolang-compiler 0.0.39", "/api/autolang/compile-all", "/api/mcp"]) {
      expect(text).toContain(topic);
    }
    for (const section of AUTOLANG_DOC_SECTIONS) {
      for (const block of section.blocks) {
        if (block.kind === "code" && block.language === "json") {
          expect(() => JSON.parse(block.code), section.id).not.toThrow();
        }
      }
    }
  });

  it("has ordered, unique sections with content", () => {
    expect(AUTOLANG_DOC_SECTIONS.length).toBeGreaterThanOrEqual(10);
    const ids = new Set(AUTOLANG_DOC_SECTIONS.map((section) => section.id));
    expect(ids.size).toBe(AUTOLANG_DOC_SECTIONS.length);
    for (const section of AUTOLANG_DOC_SECTIONS) {
      expect(section.title.trim().length).toBeGreaterThan(0);
      expect(section.summary.trim().length).toBeGreaterThan(0);
      expect(section.blocks.length).toBeGreaterThan(0);
    }
  });

  it("documents mobile support, sharing, C5 and storage APIs", () => {
    expect(text).toContain("supportsMobile");
    expect(text).toContain("không hỗ trợ điện thoại");
    expect(text).toContain("/share/");
    expect(text).toContain("?shared=");
    expect(text).toContain("C5");
    expect(text).toContain("TypeScript engine");
    expect(text).toContain("trình quản lý phụ thuộc");
    expect(text).toContain("OsState.set");
    expect(text).toContain("OsData.readText");
    expect(text).toContain("OsSchedule.set");
    expect(text).toContain("OsDb");
    expect(text).toContain("ButtonTone");
    expect(text).toContain("Tone");
    expect(text).not.toContain("os_state_set");
    expect(text).not.toContain("os_data_read_text");
    expect(text).not.toContain("os_schedule_set");
    expect(text).toContain("App Studio");
  });

  it("is written in Vietnamese and warns about constructor()", () => {
    expect(text).toMatch(/Ứng dụng|giao diện|quyền/);
    expect(text).toContain("constructor()");
    expect(text).toContain("super()");
  });

  it("contains at least one complete manifest and Autolang example", () => {
    const codeBlocks = AUTOLANG_DOC_SECTIONS.flatMap((section) =>
      section.blocks.filter((block) => block.kind === "code"),
    );
    expect(codeBlocks.some((block) => block.language === "json" && block.code.includes('"engine"'))).toBe(true);
    expect(
      codeBlocks.some((block) => block.language === "autolang" && block.code.includes("extends Application")),
    ).toBe(true);
  });
});
