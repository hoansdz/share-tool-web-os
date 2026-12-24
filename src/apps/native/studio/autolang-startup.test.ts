import { describe, expect, it } from "vitest";
import { findStartupNetworkCalls } from "./autolang-startup";

const app = (body: string) => `class Demo extends Application {\n${body}\n}`;
const found = (files: Record<string, string>) =>
  findStartupNetworkCalls(files).map((item) => `${item.file}:${item.line}:${item.column}`);

describe("findStartupNetworkCalls", () => {
  it("follows helpers called from the constructor, across files and recursion", () => {
    const files = {
      "main.atl": app("    constructor() {\n        super()\n        this.load()\n    }\n    fun load(): Void {\n        this.load()\n        state()\n    }"),
      "lib/store.atl": "fun state(): String {\n    return OsScheduler.list(\"sync\")\n}",
    };
    expect(found(files)).toEqual(["lib/store.atl:2:12"]);
    expect(findStartupNetworkCalls(files)[0]).toMatchObject({ severity: "warn", code: "NETWORK_IN_CONSTRUCTOR" });
  });

  it("reports a field initialiser", () => {
    expect(found({ "main.atl": app("    var left: Int = OsAi.remaining()\n    constructor() { super() }") })).toEqual(["main.atl:2:21"]);
  });

  it("accepts calls from onCreate and events, local storage, comments and other classes", () => {
    const files = {
      "main.atl":
        app('    var items: Array<Item> = loadItems()\n    constructor() {\n        super()\n        // OsCloud.readText("a")\n        OsData.readText("a")\n    }\n    @override\n    fun onCreate() {\n        OsCloud.readTextAsync("a", "a")\n    }\n    fun save(): Void { Scheduler.sync().start() }') +
        '\nclass Other {\n    constructor() {\n        OsCloud.readText("b")\n    }\n}\nfun loadItems(): Array<Item> { return [] }',
      "schedule/sync.atl": "fun loadItems(): Void { OsCloud.list() }",
    };
    expect(found(files)).toEqual([]);
  });
});
