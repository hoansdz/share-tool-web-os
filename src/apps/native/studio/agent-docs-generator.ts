import { osFs } from "@/lib/os-fs";
import { joinPath } from "@/lib/path";
import { AUTOLANG_DOC_SECTIONS, type AutolangDocBlock, type AutolangDocSection } from "./autolang-docs";

function renderBlockMarkdown(block: AutolangDocBlock): string {
  switch (block.kind) {
    case "paragraph":
      return block.text;
    case "bullets":
      return block.items.map((item) => `- ${item}`).join("\n");
    case "code":
      return `\`\`\`${block.language ?? ""}\n${block.code}\n\`\`\``;
    case "table": {
      const header = `| ${block.columns.join(" | ")} |`;
      const sep = `| ${block.columns.map(() => "---").join(" | ")} |`;
      const rows = block.rows.map((row) => `| ${row.join(" | ")} |`).join("\n");
      return [header, sep, rows].join("\n");
    }
  }
}

function renderSectionMarkdown(section: AutolangDocSection): string {
  const parts = [`# ${section.title}`, "", section.summary, ""];
  for (const block of section.blocks) {
    parts.push(renderBlockMarkdown(block), "");
  }
  return parts.join("\n").trimEnd() + "\n";
}

export function buildDefaultProjectAgentsMd(engine: "autolang" | "quickjs" = "autolang"): string {
  const engineNotes =
    engine === "quickjs"
      ? [
          "- This project uses the QuickJS engine (`main.js`).",
          "- Use `os.*` services declared in `manifest.json` permissions.",
        ]
      : [
          "- This project uses the Autolang engine (`main.atl`, `autolang-compiler` 0.0.39 / Go `v0.0.7`).",
          "- Use static `Os*` services and supported UI enums (`Tone`, `ButtonTone`, `SplitDirection`, etc.).",
          "- Read and write JSON through `@json` classes with `std/json`; never build JSON strings by hand. Fields that may be missing must be nullable.",
          "- In `schedule/`, declare `input`/`output` in the manifest, read `getInput()` fields directly and call `setOutput(...)` with named arguments or one `@json` object.",
          "- Do not use removed legacy flat APIs (`os_fs_*`, `ui_*`, `os.fs.*`).",
          "- Validate edits with `atl check .` or `webos project validate`.",
        ];

  return [
    "# WebOS Application Development",
    "",
    "This project is a WebOS application managed by App Studio.",
    "",
    "## Guidelines",
    "",
    "- Read `.webos/docs/overview.md` and relevant SDK docs before editing.",
    "- Inspect `manifest.json` and the existing project structure first.",
    ...engineNotes,
    "- Preserve existing application behavior unless explicitly requested.",
    "- Respect client, `shared/`, and `schedule/` module boundaries.",
    "- Report compilation errors and unresolved issues clearly.",
    "- Do not deploy schedules without explicit user approval.",
    "- Every schedule with required input needs `\"test\": { \"input\": { ... } }` in its `schedule/<name>.manifest.json`: the server runs each schedule once and rejects the deployment if any fails.",
    "- Do not modify credentials, SSH keys, or authentication configuration.",
    "",
    "## Useful CLI Commands",
    "",
    "- `atl check .` — compile and check the current project",
    "- `webos project validate` — validate `manifest.json` and compile",
    "- `webos project tree` — list project files",
    "- `webos docs <query>` — search WebOS & Autolang SDK documentation",
    "- `webos schedule validate` — validate `schedule/*.manifest.json` files",
    "- `webos preview` — open the active project in App Studio",
    "",
  ].join("\n");
}

/**
 * Generates `.webos/docs/*.md` from App Studio's single source of truth (`AUTOLANG_DOC_SECTIONS`)
 * and creates a default `AGENTS.md` only when one does not already exist (never overwrites user instructions).
 */
export async function ensureProjectAgentDocs(
  projectRoot: string,
  engine: "autolang" | "quickjs" = "autolang",
): Promise<{ created: string[] }> {
  const created: string[] = [];
  const docsDir = joinPath(joinPath(projectRoot, ".webos"), "docs");
  await osFs.mkdir(docsDir);

  // Write index/overview
  const overviewPath = joinPath(docsDir, "overview.md");
  const indexLines = [
    "# WebOS Autolang SDK Documentation",
    "",
    "Auto-generated from App Studio SDK documentation for AI coding agents.",
    "",
    "## Sections",
    "",
    ...AUTOLANG_DOC_SECTIONS.map((s) => `- [${s.title}](./${s.id}.md) — ${s.summary}`),
    "",
  ];
  await osFs.writeText(overviewPath, indexLines.join("\n"));
  created.push(".webos/docs/overview.md");

  for (const section of AUTOLANG_DOC_SECTIONS) {
    const fileName = `${section.id}.md`;
    const filePath = joinPath(docsDir, fileName);
    await osFs.writeText(filePath, renderSectionMarkdown(section));
    created.push(`.webos/docs/${fileName}`);
  }

  // Never overwrite user-authored AGENTS.md
  const agentsPath = joinPath(projectRoot, "AGENTS.md");
  const hasAgents = await osFs.exists(agentsPath);
  if (!hasAgents) {
    await osFs.writeText(agentsPath, buildDefaultProjectAgentsMd(engine));
    created.push("AGENTS.md");
  }

  return { created };
}
