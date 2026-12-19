import { describe, expect, it } from "vitest";
import { detectLanguage, formatCode, minifyJson, tokenizeLine } from "./code-formatter";

describe("code-formatter", () => {
  it("detects languages by filename extension or hint", () => {
    expect(detectLanguage("/home/Apps/app/main.js")).toBe("js");
    expect(detectLanguage("/home/Apps/app/main.atl")).toBe("atl");
    expect(detectLanguage("config.json")).toBe("json");
    expect(detectLanguage("index.html")).toBe("html");
    expect(detectLanguage("styles.css")).toBe("css");
    expect(detectLanguage("README.md")).toBe("md");
    expect(detectLanguage("0001_init.sql")).toBe("sql");
    expect(detectLanguage("notes.txt")).toBe("txt");
  });

  it("formats JSON, JS, Autolang, CSS, HTML, Markdown, SQL cleanly", () => {
    expect(formatCode('{"b":2,"a":[1,2]}', "json")).toBe('{\n  "b": 2,\n  "a": [\n    1,\n    2\n  ]\n}\n');
    expect(minifyJson('{\n  "a": 1,\n  "b": true\n}')).toBe('{"a":1,"b":true}');

    const js = formatCode("function demo() {\nconst x = 1;\nif (x) {\nreturn x;\n}\n}", "js");
    expect(js).toBe("function demo() {\n  const x = 1;\n  if (x) {\n    return x;\n  }\n}\n");

    const atl = formatCode("class App extends Application {\nconstructor() {\nsuper()\n}\n}", "atl");
    expect(atl).toBe("class App extends Application {\n    constructor() {\n        super()\n    }\n}\n");

    const css = formatCode(".btn{color:red;padding:4px;}", "css");
    expect(css).toContain(".btn {\n  color: red;\n  padding: 4px;\n}");

    const html = formatCode("<div><p>Xin chào</p></div>", "html");
    expect(html).toBe("<div>\n  <p>Xin chào</p>\n</div>\n");

    const md = formatCode("#Tiêu đề\n\n\n-  Mục 1   ", "md");
    expect(md).toBe("# Tiêu đề\n\n- Mục 1\n");

    const sql = formatCode("select id, name from profiles where role = 'admin' order by id", "sql");
    expect(sql).toContain("SELECT id, name\nFROM profiles\nWHERE role = 'admin'\nORDER BY id");
  });

  it("tokenizes comments, keywords, strings and numbers", () => {
    const tokens = tokenizeLine('const x = 42; // ghi chú "string"', "js");
    expect(tokens.some((t) => t.kind === "keyword" && t.text === "const")).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.text === "42")).toBe(true);
    expect(tokens.some((t) => t.kind === "comment")).toBe(true);
  });
});
