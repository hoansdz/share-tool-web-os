import { defineAutolangModule } from "../define";

export const UI_CANVAS = defineAutolangModule({
  id: "ui/canvas",
  category: "ui",
  autoImport: false,
  description: "Canvas vector an toàn",
  deps: ["app/core", "os/core"],
  source: `@native("__ui_canvas")
fun __ui_canvas(width: Int, height: Int, commandsJson: String, modifier: String): String

fun Canvas(width: Int, height: Int, commandsJson: String, modifier: String = ""): Widget {
    return __ui_canvas(width, height, commandsJson, modifier)
}`,
});
