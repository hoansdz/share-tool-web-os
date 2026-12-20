import { describe, expect, it } from "vitest";
import { createAutolangLanguageService, tokenize } from "../index";

const MODELS_SOURCE = `
// User profile info
class Profile(
    val avatar: String,
    val address: String,
    val birthday: String
)

// Application user
class User(
    val name: String,
    val email: String,
    val age: Int,
    val profile: Profile
) {
    // Returns URL of user avatar
    fun getAvatar(): String {
        return this.profile.avatar
    }
}

enum Role {
    ADMIN,
    USER,
    GUEST
}

// Fetch the signed-in user
fun getCurrentUser(): User {
    val p = Profile(avatar = "a.png", address = "Hanoi", birthday = "2000-01-01")
    return User(name = "Hoan", email = "hoan@webos.local", age = 25, profile = p)
}
`;

describe("Autolang Language Service", () => {
  it("tokenizes comments, raw strings, escaped strings, annotations, and identifiers accurately", () => {
    const src = `
      // comment with user.name
      /* nested /* block */ comment */
      @import("shared/models")
      val s = "hello \\"world\\""
      val raw = """multi
      line"""
      val x = 42
    `;
    const tokens = tokenize(src, false);
    expect(tokens.some((t) => t.kind === "comment")).toBe(false);
    expect(tokens.some((t) => t.kind === "annotation" && t.value === "@import")).toBe(true);
    expect(tokens.some((t) => t.kind === "string" && t.value.includes("world"))).toBe(true);
    expect(tokens.some((t) => t.kind === "string" && t.value.startsWith('"""'))).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.value === "42")).toBe(true);
  });

  it("supports function return type inference, class member completion, and chained member completion", () => {
    const ls = createAutolangLanguageService();
    ls.updateFile("shared/models.atl", MODELS_SOURCE);

    const mainSrc = `
val user = getCurrentUser()
user.
user.profile.
`;
    ls.updateFile("main.atl", mainSrc);

    const userDotOffset = mainSrc.indexOf("user.") + "user.".length;
    const userItems = ls.getCompletions("main.atl", userDotOffset);
    expect(userItems.map((i) => i.label)).toEqual(
      expect.arrayContaining(["name", "email", "age", "profile", "getAvatar()"]),
    );
    expect(userItems.find((i) => i.label === "name")?.detail).toBe("String");
    expect(userItems.find((i) => i.label === "age")?.detail).toBe("Int");
    expect(userItems.find((i) => i.label === "profile")?.detail).toBe("Profile");
    expect(userItems.find((i) => i.label === "getAvatar()")?.detail).toBe("String");

    const profileDotOffset = mainSrc.indexOf("user.profile.") + "user.profile.".length;
    const profileItems = ls.getCompletions("main.atl", profileDotOffset);
    expect(profileItems.map((i) => i.label)).toEqual(
      expect.arrayContaining(["avatar", "address", "birthday"]),
    );
    expect(profileItems.find((i) => i.label === "avatar")?.detail).toBe("String");
  });

  it("supports named argument completion showing only unfilled parameters and signature help", () => {
    const ls = createAutolangLanguageService();
    ls.registerVirtualModule(
      "scheduler_client",
      `
      @no_constructor
      class Scheduler {
        // Trigger abc schedule
        static fun abc(taskName: String, name: String, limit: Int = 100, language: String = "vi"): String {
          return taskName
        }
      }
      `,
      "client",
    );

    const src = `Scheduler.abc(taskName = "t1", `;
    ls.updateFile("main.atl", src);

    const comps = ls.getCompletions("main.atl", src.length);
    const labels = comps.map((c) => c.label);
    expect(labels).not.toContain("taskName =");
    expect(labels).toEqual(expect.arrayContaining(["name =", "limit =", "language ="]));

    const sig = ls.getSignatureHelp("main.atl", src.length);
    expect(sig).not.toBeNull();
    expect(sig?.activeParameter).toBe(1);
    expect(sig?.parameters).toHaveLength(4);
  });

  it("isolates virtual SDK modules by CompilerTarget (client vs schedule)", () => {
    const ls = createAutolangLanguageService();
    ls.registerVirtualModule(
      "os_task",
      `class OsTask { static fun setProgress(percent: Int): Void {} }`,
      "schedule",
    );
    ls.registerVirtualModule(
      "os_scheduler",
      `class OsScheduler { static fun list(): String { return "[]" } }`,
      "client",
    );

    const schedSrc = "OsTask.";
    ls.updateFile("schedule/job.atl", schedSrc);
    expect(ls.getCompletions("schedule/job.atl", schedSrc.length).some((i) => i.label === "setProgress()")).toBe(true);

    const clientLeakSrc = "OsTask.";
    ls.updateFile("main.atl", clientLeakSrc);
    expect(ls.getCompletions("main.atl", clientLeakSrc.length)).toHaveLength(0);

    const clientOkSrc = "OsScheduler.";
    ls.updateFile("main.atl", clientOkSrc);
    expect(ls.getCompletions("main.atl", clientOkSrc.length).some((i) => i.label === "list()")).toBe(true);
  });

  it("supports cross-file definition, hover docs, auto-import, find references, and semantic rename", () => {
    const ls = createAutolangLanguageService();
    ls.updateFile("shared/models.atl", MODELS_SOURCE);
    ls.registerVirtualModule(
      "os/net",
      `class OsNet { static fun get(url: String): String { return "" } }`,
      "all",
    );

    const mainSrc = `
// Keep getCurrentUser untouched in comments and "getCurrentUser" in strings
val user = getCurrentUser()
val email = user.email
`;
    ls.updateFile("main.atl", mainSrc);

    const callIdx = mainSrc.indexOf("getCurrentUser()");
    const def = ls.getDefinition("main.atl", callIdx + 2);
    expect(def?.file).toBe("shared/models.atl");

    const hover = ls.getHover("main.atl", callIdx + 2);
    expect(hover?.title).toContain("fun getCurrentUser(): User");
    expect(hover?.documentation).toContain("Fetch the signed-in user");

    const emailIdx = mainSrc.indexOf("user.email") + 6;
    const emailHover = ls.getHover("main.atl", emailIdx);
    expect(emailHover?.title).toBe("User.email: String");

    // Auto-import edit for unimported virtual module symbol
    const mainEndComps = ls.getCompletions("main.atl", mainSrc.length);
    const osNetComp = mainEndComps.find((c) => c.label === "OsNet");
    expect(osNetComp?.additionalTextEdits?.[0].newText).toBe('@import("os/net")\n');

    // Semantic references & rename skip comments and strings
    const refs = ls.findReferences("main.atl", callIdx + 2);
    expect(refs.every((r) => !(r.file === "main.atl" && r.line === 2))).toBe(true);

    const edits = ls.renameSymbol("main.atl", callIdx + 2, "fetchActiveUser");
    expect(edits.length).toBeGreaterThanOrEqual(2);
    expect(edits.every((e) => e.newText === "fetchActiveUser")).toBe(true);
  });

  it("performs incremental indexing without reparsing unchanged files", () => {
    const ls = createAutolangLanguageService();
    ls.updateFile("a.atl", "val a: Int = 1");
    const afterFirst = ls.getStats().reparseCount;
    ls.updateFile("a.atl", "val a: Int = 1");
    expect(ls.getStats().reparseCount).toBe(afterFirst);
    ls.updateFile("a.atl", "val a: Int = 2");
    expect(ls.getStats().reparseCount).toBe(afterFirst + 1);
  });

  it("reports duplicate top-level declarations via fast diagnostics", () => {
    const ls = createAutolangLanguageService();
    ls.updateFile("dup.atl", "fun foo(): Int { return 1 }\nfun foo(): Int { return 2 }");
    const diags = ls.getDiagnostics("dup.atl");
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain("foo");
  });

  it("provides global stdlib & std/* module autocomplete, hover, and auto-import", () => {
    const ls = createAutolangLanguageService();
    const src = `
val d = Date.now()
d.
val resp = Http.get("https://example.com")
resp.
val j = Json.parse("{}")
j.
`;
    ls.updateFile("main.atl", src);

    const dateDot = src.indexOf("d.") + 2;
    const dateItems = ls.getCompletions("main.atl", dateDot);
    expect(dateItems.map((i) => i.label)).toEqual(
      expect.arrayContaining(["getYear()", "year()", "addDays()", "format()", "toISOString()"]),
    );

    const httpDot = src.indexOf("resp.") + 5;
    const httpItems = ls.getCompletions("main.atl", httpDot);
    expect(httpItems.map((i) => i.label)).toEqual(
      expect.arrayContaining(["status", "ok", "body", "text()", "isOk()"]),
    );

    const jsonDot = src.indexOf("j.") + 2;
    const jsonItems = ls.getCompletions("main.atl", jsonDot);
    expect(jsonItems.map((i) => i.label)).toEqual(
      expect.arrayContaining(["getString()", "optString()", "stringify()", "has()"]),
    );

    // Auto-import for std/bytes
    const endItems = ls.getCompletions("main.atl", src.length);
    const bytesItem = endItems.find((i) => i.label === "Bytes");
    expect(bytesItem?.additionalTextEdits?.[0].newText).toBe('@import("std/bytes")\n');
  });

  it("parses let, typealias, destructuring, nullable suffix, both generic syntaxes, extension functions, and enum methods", () => {
    const ls = createAutolangLanguageService();
    const src = `
typealias CustomerId = String
let (x, y) = [10, 20]
val email? = "a@b.com"
fun identity<T>(v: T): T { return v }
fun <T> wrap(v: T): T { return v }
fun String.shout(): String { return this }
enum Color {
    RED,
    GREEN;
    fun label(): String { return "color" }
}
`;
    ls.updateFile("modern.atl", src);
    const comps = ls.getCompletions("modern.atl", src.length);
    const labels = comps.map((c) => c.label);
    expect(labels).toEqual(
      expect.arrayContaining(["x", "y", "email", "identity", "wrap", "Color"]),
    );

    const emailHover = ls.getHover("modern.atl", src.indexOf("email") + 1);
    expect(emailHover?.title).toContain("Any?");

    // Magic constants & new operators tokenize cleanly
    const toks = tokenize(`val a = __LINE__; val b = a === 1; val c = 0..<5; val d = x ?? y`, false);
    expect(toks.some((t) => t.value === "===")).toBe(true);
    expect(toks.some((t) => t.value === "..<")).toBe(true);
    expect(toks.some((t) => t.value === "??")).toBe(true);
    expect(toks.some((t) => t.value === "__LINE__")).toBe(true);
  });

  it("emits LLM-tolerant warnings with Quick Fixes for type aliases, .push()/.append(), and import normalization", () => {
    const ls = createAutolangLanguageService();
    const src = `
import crm.*
val items: List<String> = []
items.push("a")
val count: int = 1
`;
    ls.updateFile("llm.atl", src);
    const warns = ls.getDiagnostics("llm.atl").filter((d) => d.severity === "warn");
    expect(warns.some((w) => w.quickFix?.newText === '@import("crm")')).toBe(true);
    expect(warns.some((w) => w.quickFix?.newText === "Array")).toBe(true);
    expect(warns.some((w) => w.quickFix?.newText === ".add")).toBe(true);
    expect(warns.some((w) => w.quickFix?.newText === ": Int")).toBe(true);
  });
});
