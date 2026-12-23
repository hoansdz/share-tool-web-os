import { defineAutolangModule, joinParts, specNatives } from "../define";

export const UI_MEDIA = defineAutolangModule({
  id: "ui/media",
  category: "ui",
  autoImport: false,
  description: "ImageFit, Image, WebView",
  deps: ["app/core", "os/core"],
  source: joinParts(
    `enum ImageFit {
    CONTAIN,
    COVER,
    FILL,
    NONE,
    SCALE_DOWN
}

fun __imageFitStr(fit: ImageFit): String {
    return when (fit) {
        ImageFit.COVER -> "cover"
        ImageFit.FILL -> "fill"
        ImageFit.NONE -> "none"
        ImageFit.SCALE_DOWN -> "scale-down"
        else -> "contain"
    }
}`,
    specNatives("WebView", "__ui_image"),
    `fun Image(
    src: String,
    alt: String = "",
    fit: ImageFit = ImageFit.CONTAIN,
    modifier: String = ""
): Widget {
    return __ui_image(src, alt, __imageFitStr(fit), modifier)
}`,
  ),
});
