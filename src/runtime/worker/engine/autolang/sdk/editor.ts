import { asNumber, asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_EDITOR = defineAutolangModule({
  id: "os/editor",
  category: "os",
  autoImport: false,
  description: "Định dạng, tô sáng cú pháp và phân tích văn bản: OsEditor, OsFormat, OsText",
  deps: ["os/core"],
  services: {
    OsEditor: "Định dạng và tô sáng cú pháp mã nguồn.",
    OsFormat: "Định dạng mã nguồn và JSON an toàn.",
    OsText: "Thống kê, tìm đếm, thay thế và tách dòng văn bản.",
  },
  source: `class TextStats(val lines: Int, val words: Int, val chars: Int, val bytes: Int)

class ReplaceResult(val text: String, val count: Int)

@no_constructor
class OsEditor {
    @native("__os_oop_editor_format")
    static fun format(text: String, language: String = "auto"): String

    @native("__os_oop_editor_highlight")
    static fun highlight(text: String, language: String = "auto"): String

    @native("__os_oop_editor_highlight_range")
    static fun highlightRange(text: String, language: String = "auto", startLine: Int = 1, maxLines: Int = 500): String

    @native("__os_oop_editor_detect")
    static fun detect(pathOrLang: String): String
}

@no_constructor
class OsFormat {
    @native("__os_oop_format_code")
    static fun code(text: String, language: String = "auto"): String

    @native("__os_oop_format_json")
    static fun json(text: String, pretty: Bool = true): String

    @native("__os_oop_format_minify_json")
    static fun minifyJson(text: String): String

    @native("__os_oop_format_detect")
    static fun detect(pathOrLang: String): String

    @native("__os_oop_format_currency")
    static fun currency(amount: Double, code: String = "VND"): String

    @native("__os_oop_format_number")
    static fun number(value: Double, decimals: Int = 0): String

    @native("__os_oop_format_file_size")
    static fun fileSize(bytes: Int): String

    @native("__os_oop_format_percent")
    static fun percent(value: Double, decimals: Int = 1): String
}

@no_constructor
class OsText {
    @native("__os_oop_text_stats")
    static fun stats(text: String): TextStats

    @native("__os_oop_text_count_chars")
    static fun countCharacters(text: String): Int

    @native("__os_oop_text_truncate")
    static fun truncate(text: String, maxChars: Int, suffix: String = "..."): String

    @native("__os_oop_text_find_count")
    static fun findCount(text: String, query: String, matchCase: Bool = false): Int

    @native("__os_oop_text_replace_all")
    static fun __replaceAllRaw(text: String, search: String, replacement: String, matchCase: Bool): ReplaceResult

    static fun replaceAll(text: String, search: String, replacement: String, matchCase: Bool = false): ReplaceResult {
        val r = OsText.__replaceAllRaw(text, search, replacement, matchCase)
        return ReplaceResult(r.text + "", r.count)
    }

    @native("__os_oop_text_lines")
    static fun lines(text: String): String[]
}`,
  natives: ({ api }) => ({
    // OsEditor
    __os_oop_editor_format: (text, language) => api.editor.format(asString(text), asString(language || "auto")),
    __os_oop_editor_highlight: (text, language) =>
      JSON.stringify(api.editor.highlight(asString(text), asString(language || "auto"))),
    __os_oop_editor_highlight_range: (text, language, startLine, maxLines) =>
      JSON.stringify(
        api.editor.highlightRange(
          asString(text),
          asString(language || "auto"),
          asNumber(startLine),
          asNumber(maxLines),
        ),
      ),
    __os_oop_editor_detect: (pathOrLang) => api.editor.detect(asString(pathOrLang)),

    // OsFormat
    __os_oop_format_code: (text, language) => api.format.code(asString(text), asString(language || "auto")),
    __os_oop_format_json: (text, pretty) => api.format.json(asString(text), Boolean(pretty)),
    __os_oop_format_minify_json: (text) => api.format.minifyJson(asString(text)),
    __os_oop_format_detect: (pathOrLang) => api.format.detect(asString(pathOrLang)),
    __os_oop_format_currency: (amount, code) => api.format.currency(asNumber(amount), asString(code || "VND")),
    __os_oop_format_number: (value, decimals) => api.format.number(asNumber(value), asNumber(decimals)),
    __os_oop_format_file_size: (bytes) => api.format.fileSize(asNumber(bytes)),
    __os_oop_format_percent: (value, decimals) => api.format.percent(asNumber(value), asNumber(decimals)),

    // OsText
    __os_oop_text_stats: (text) => api.text.stats(asString(text)),
    __os_oop_text_count_chars: (text) => api.text.countCharacters(asString(text)),
    __os_oop_text_truncate: (text, maxChars, suffix) =>
      api.text.truncate(asString(text), asNumber(maxChars), asString(suffix)),
    __os_oop_text_find_count: (text, query, matchCase) =>
      api.text.findAll(asString(text), asString(query), Boolean(matchCase)).length,
    __os_oop_text_replace_all: (text, search, replacement, matchCase) =>
      api.text.replaceAll(asString(text), asString(search), asString(replacement), Boolean(matchCase)),
    __os_oop_text_lines: (text) => api.text.lines(asString(text)),
  }),
});
