import type { CSSProperties } from "react";
import { resolvePaint, type UIModifier, type UIModifierAlign } from "@/runtime/contracts/ui";

const ALIGN_SELF: Record<UIModifierAlign, CSSProperties["alignSelf"]> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
};

/**
 * Translate a Compose-style `Modifier(...)` into inline style. Unknown keys
 * never reach this point: `contracts/ui.ts` validates the shape and
 * `modifierField()` in `src/runtime/api/ui-api.ts` strips anything else.
 */
export function modifierStyle(modifier: UIModifier): CSSProperties {
  const style: CSSProperties = {};
  if (modifier.padding !== undefined) style.padding = modifier.padding;
  if (modifier.paddingHorizontal !== undefined) style.paddingInline = modifier.paddingHorizontal;
  if (modifier.paddingVertical !== undefined) style.paddingBlock = modifier.paddingVertical;
  if (modifier.width !== undefined) {
    style.width = modifier.width;
    style.flex = "0 0 auto";
  }
  if (modifier.minWidth !== undefined) style.minWidth = modifier.minWidth;
  if (modifier.maxWidth !== undefined) style.maxWidth = modifier.maxWidth;
  if (modifier.fill !== undefined && modifier.fill > 0) style.flex = `${modifier.fill} 1 0%`;
  if (modifier.rounded !== undefined) style.borderRadius = modifier.rounded;
  if (modifier.radius !== undefined) style.borderRadius = modifier.radius;
  if (modifier.align !== undefined) style.alignSelf = ALIGN_SELF[modifier.align];
  const { height, minHeight, maxHeight, margin, border, borderColor, shadow, opacity, aspectRatio } = modifier;
  if (height !== undefined) style.height = height;
  if (minHeight !== undefined) style.minHeight = minHeight;
  if (maxHeight !== undefined) style.maxHeight = maxHeight;
  if (margin !== undefined) style.margin = margin;
  if (modifier.fillMaxWidth) style.width = "100%";
  if (modifier.fillMaxHeight) style.height = "100%";
  if (style.width !== undefined && modifier.maxWidth === undefined) style.maxWidth = "100%";
  if (aspectRatio !== undefined) style.aspectRatio = aspectRatio;
  if (opacity !== undefined) style.opacity = opacity;
  const resolvedBorderColor = resolvePaint(borderColor);
  if (border !== undefined) style.border = border + "px solid " + (resolvedBorderColor ?? "currentColor");
  if (shadow !== undefined) style.boxShadow = shadow ? "0 " + shadow / 2 + "px " + shadow + "px #0003" : "none";
  const bg = resolvePaint(modifier.background);
  if (bg) style.background = bg;
  const fg = resolvePaint(modifier.color);
  if (fg) style.color = fg;
  if (modifier.fontSize) style.fontSize = modifier.fontSize;
  if (modifier.fontWeight) style.fontWeight = modifier.fontWeight;
  if (modifier.fontFamily === "mono") {
    style.fontFamily = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  } else if (modifier.fontFamily === "sans") {
    style.fontFamily = "var(--font-sans)";
  } else if (modifier.fontFamily === "serif") {
    style.fontFamily = "Georgia, Cambria, 'Times New Roman', Times, serif";
  }
  if (modifier.noWrap) style.whiteSpace = "nowrap";
  if (modifier.textAlign) style.textAlign = modifier.textAlign;
  if (modifier.overflow) style.overflow = modifier.overflow;
  if (modifier.cursor) style.cursor = modifier.cursor;
  if (modifier.visible === false) style.display = "none";
  if (modifier.disabled) {
    style.pointerEvents = "none";
    if (style.opacity === undefined) style.opacity = 0.55;
  }
  return style;
}
