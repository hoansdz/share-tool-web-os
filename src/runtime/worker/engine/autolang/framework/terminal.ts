import { joinParts, sliceNative } from "../sdk/source-slice";

export const FRAMEWORK_TERMINAL_SOURCE = joinParts(
  sliceNative("__os_term_print"),
  sliceNative("__os_term_println"),
  sliceNative("__os_term_args"),
  sliceNative("__os_term_command"),
  sliceNative("__os_term_prompt"),
  sliceNative("__os_term_password"),
  sliceNative("__os_term_progress"),
  sliceNative("__os_term_clear"),
  sliceNative("__os_term_color"),
  sliceNative("__os_term_exit"),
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
);
