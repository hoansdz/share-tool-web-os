import { expect, it } from "vitest";
import { prepareAutolangEntrySource } from "./AutolangEngineAdapter";

const source = `class App extends Application {
    var tab: String = rememberSaveable("tab", "home")
}
class Cli extends TerminalApplication {
    var count = rememberSaveable("count", 2)
}`;

it("saves only the fields of the class that runs in a hybrid app", () => {
  const gui = prepareAutolangEntrySource(source);
  expect(gui).toContain('var tab: String = __os_restore_string("tab", "home")');
  expect(gui).toContain("var count = 2\n");

  const cli = prepareAutolangEntrySource(source, true);
  expect(cli).toContain('var tab: String = "home"');
  expect(cli).toContain('var count: Int = __os_restore_int("count", 2)');
  expect(gui + cli).not.toContain("rememberSaveable");
});
