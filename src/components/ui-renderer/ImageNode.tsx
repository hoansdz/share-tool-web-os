import { useEffect, useState } from "react";
import { imageOrigin, isAssetImage, isInlineImage, type AssetEntry, type UINode } from "@/runtime/contracts/ui";
import { modifierStyle } from "./modifier-style";

const MAX_BYTES = 8 * 1024 * 1024;
const SAFE_IMAGE_MIME_RE = /^image\/(png|jpeg|gif|webp|avif)$/i;

function resolveAssetDataUrl(
  src: string,
  assets?: Readonly<Record<string, AssetEntry>>,
): string | null {
  if (!assets) return null;
  const relPath = src.slice("asset:".length);
  const entry = Object.prototype.hasOwnProperty.call(assets, relPath)
    ? assets[relPath]
    : Object.prototype.hasOwnProperty.call(assets, `assets/${relPath}`)
      ? assets[`assets/${relPath}`]
      : undefined;
  if (!entry || !SAFE_IMAGE_MIME_RE.test(entry.mime)) return null;
  const dataUrl = `data:${entry.mime};base64,${entry.data}`;
  return isInlineImage(dataUrl) ? dataUrl : null;
}

export async function loadRemoteImage(src: string, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(src, {
    signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
  });
  const mime = response.headers.get("content-type")?.split(";")[0].trim() ?? "";
  if (!response.ok || !response.body || !/^image\/(png|jpeg|gif|webp|avif)$/i.test(mime)) {
    throw new Error("Unsupported image");
  }
  const reader = response.body.getReader();
  const parts: BlobPart[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error("Image too large");
    }
    parts.push(value.slice());
  }
  return new Blob(parts, { type: mime });
}

export function ImageNode({ node, allowedOrigins, assets }: {
  node: Extract<UINode, { type: "image" }>;
  allowedOrigins?: readonly string[];
  assets?: Readonly<Record<string, AssetEntry>>;
}) {
  const { src, alt = "", fit = "contain" } = node;
  const inline = isInlineImage(src);
  const asset = isAssetImage(src);
  const assetUrl = asset ? resolveAssetDataUrl(src, assets) : null;
  const origin = imageOrigin(src);
  const permitted = inline || asset || (origin && allowedOrigins?.includes(origin));
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (inline || asset || !permitted) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    loadRemoteImage(src, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [asset, inline, permitted, src]);

  const style = modifierStyle(node.modifier ?? {});
  if (asset && !assetUrl) {
    return <span role="status" className="text-xs text-[var(--os-muted)]" style={style}>
      {"Không tìm thấy tài nguyên ảnh"}
      {alt && " · " + alt}
    </span>;
  }
  if (!permitted || failed || (!inline && !asset && !url)) {
    return <span role="status" className="text-xs text-[var(--os-muted)]" style={style}>
      {!permitted ? "Nguồn ảnh chưa được cấp quyền" : failed ? "Không tải được ảnh" : "Đang tải ảnh…"}
      {alt && " · " + alt}
    </span>;
  }
  const resolvedSrc = inline ? src : asset ? assetUrl! : url;
  return <img src={resolvedSrc} alt={alt} decoding="async" onError={() => setFailed(true)}
    style={{ maxWidth: "100%", alignSelf: "start", objectFit: fit, ...style }} />;
}
