import { describe, expect, it } from "vitest";
import {
  findAllReferences,
  findDefinition,
  getAutolangSdkMetadata,
  getCompletions,
  getHoverInfo,
  getSignatureHelp,
  renameSymbolAcrossFiles,
} from "./autolang-language-service";

describe("autolang-language-service", () => {
  it("extracts core Os* services, enums, DTOs, and widgets directly from OS_SDK_SOURCE", () => {
    const sdk = getAutolangSdkMetadata();
    expect(sdk.services.has("OsFs")).toBe(true);
    expect(sdk.services.has("OsState")).toBe(true);
    expect(sdk.services.has("OsUi")).toBe(true);
    expect(sdk.enums.has("Tone")).toBe(true);
    expect(sdk.enums.get("Tone")?.members).toContain("INFO");
    expect(sdk.dtos.has("FsEntry")).toBe(true);
    expect(sdk.widgets.has("Button")).toBe(true);
    expect(sdk.widgets.has("Input")).toBe(true);
  });

  it("provides member completions for OsFs. and Tone.", () => {
    const fsCode = "OsFs.";
    const fsItems = getCompletions(fsCode, fsCode.length).items;
    expect(fsItems.some((item) => item.label === "readText")).toBe(true);
    expect(fsItems.some((item) => item.label === "writeText")).toBe(true);
    expect(fsItems.some((item) => item.label === "treeNodes")).toBe(true);

    const toneCode = "Tone.";
    const toneItems = getCompletions(toneCode, toneCode.length).items;
    expect(toneItems.map((i) => i.label)).toEqual(expect.arrayContaining(["INFO", "WARN", "ERROR"]));

    const customCode = "enum TaskState {\n  TODO, // dang cho\n  DONE\n}\nval s = TaskState.";
    const customItems = getCompletions(customCode, customCode.length).items;
    expect(customItems.map((i) => i.label)).toEqual(["TODO", "DONE"]);

    const otherFileCode = "val role = Role.";
    const otherFileItems = getCompletions(
      otherFileCode,
      otherFileCode.length,
      { "shared/types.atl": 'enum Role(val label: String) {\n  ADMIN("Admin"),\n  USER("User")\n}' },
      "main.atl",
    ).items;
    expect(otherFileItems.map((i) => i.label)).toEqual(["ADMIN", "USER"]);
  });

  it("provides signature help with active parameter tracking inside calls", () => {
    const call1 = "OsFs.writeText(\"a.txt\", ";
    const sig1 = getSignatureHelp(call1, call1.length);
    expect(sig1).not.toBeNull();
    expect(sig1?.callable.name).toBe("writeText");
    expect(sig1?.activeParamIndex).toBe(1);

    const call2 = "Button(label = \"Lưu\"";
    const sig2 = getSignatureHelp(call2, call2.length);
    expect(sig2).not.toBeNull();
    expect(sig2?.callable.name).toBe("Button");
    expect(sig2?.activeParamIndex).toBe(0);
  });

  it("provides hover docs for SDK members and project symbols", () => {
    const code = "val title = OsFs.readText(\"a.txt\")";
    const hover = getHoverInfo(code, code.indexOf("readText") + 2);
    expect(hover?.symbol).toBe("OsFs.readText");
    expect(hover?.signature).toContain("readText");
  });

  it("finds definitions, references, and renames symbols across files", () => {
    const files = {
      "main.atl": "val count = 1\nfun run() {\n  return helperName(count)\n}",
      "lib/helper.atl": "fun helperName(v: Int): Int {\n  return v + 1\n}",
    };

    const def = findDefinition(files["main.atl"], files["main.atl"].indexOf("helperName") + 2, files, "main.atl");
    expect(def?.path).toBe("lib/helper.atl");
    expect(def?.line).toBe(1);

    const refs = findAllReferences("helperName", files);
    expect(refs).toHaveLength(2);

    const renamed = renameSymbolAcrossFiles("helperName", "computeNext", files);
    expect(renamed.changeCount).toBe(2);
    expect(renamed.updatedFiles["main.atl"]).toContain("computeNext(count)");
    expect(renamed.updatedFiles["lib/helper.atl"]).toContain("fun computeNext(");
  });
});
