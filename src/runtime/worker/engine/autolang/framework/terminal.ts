import { defineAutolangModule, joinParts, specNatives } from "./define";

export const APP_TERMINAL = defineAutolangModule({
  id: "app/terminal",
  category: "app",
  autoImport: false,
  description: "TerminalApplication và các hàm dòng lệnh CLI",
  deps: [],
  source: joinParts(
    specNatives("__os_term_print", "__os_term_println", "__os_term_args", "__os_term_command", "__os_term_prompt", "__os_term_password", "__os_term_progress", "__os_term_clear", "__os_term_color", "__os_term_exit"),
    `class TerminalApplication {
    fun onStart() {}
    fun onInput(value: String) {}
    fun onInterrupt() {}
}

fun print(text: String) { __os_term_print(text) }
fun println(text: String = "") { __os_term_println(text) }
fun args(): String[] { return __os_term_args() }
fun command(): String { return __os_term_command() }
fun prompt(text: String) { __os_term_prompt(text) }
fun readPassword(text: String) { __os_term_password(text) }
fun progress(value: Int) { __os_term_progress(value) }
fun clear() { __os_term_clear() }
fun color(value: String) { __os_term_color(value) }
fun exit(code: Int = 0) { __os_term_exit(code) }`,
  ),
});
