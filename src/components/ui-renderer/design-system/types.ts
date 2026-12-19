import type { ReactNode } from "react";
import type { UIButtonTone, UIButtonSize, UINode } from "@/runtime/contracts/ui";

export type RenderChildFn = (node: UINode, key?: string) => ReactNode;

export function buttonToneClass(tone?: UIButtonTone): string {
  switch (tone) {
    case "secondary":
      return "os-button-secondary";
    case "ghost":
      return "os-button-ghost";
    case "outline":
      return "os-button-outline";
    case "danger":
      return "os-button-danger";
    case "success":
      return "os-button-success";
    case "link":
      return "os-button-link";
    default:
      return "os-button-primary";
  }
}

export function buttonSizeClass(size?: UIButtonSize): string {
  if (size === "sm") return "os-button-sm";
  if (size === "lg") return "os-button-lg";
  return "";
}
