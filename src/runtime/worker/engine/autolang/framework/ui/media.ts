import { joinParts } from "../../sdk/source-slice";
import { osEnum, osFun, sdkNative } from "./ui-slice";

export const UI_MEDIA_SOURCE = joinParts(
  osEnum("ImageFit"),
  osFun("__imageFitStr"),
  sdkNative("WebView"),
  sdkNative("__ui_image"),
  `fun Image(
    src: String,
    alt: String = "",
    fit: ImageFit = ImageFit.CONTAIN,
    modifier: String = ""
): Widget {
    return __ui_image(src, alt, __imageFitStr(fit), modifier)
}`,
);
