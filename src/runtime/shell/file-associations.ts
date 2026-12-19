import { extension, HOME, normalizeFsPath } from "@/lib/path";
import type { FileAssociation, ToolManifest } from "@/runtime/contracts/manifest";
import { isPathAllowed } from "@/runtime/worker/host/PathSandbox";

export const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "atl",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "json",
  "css",
  "scss",
  "html",
  "htm",
  "xml",
  "svg",
  "yml",
  "yaml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "env",
  "log",
  "csv",
  "tsv",
  "sh",
  "bash",
  "ps1",
  "py",
  "rb",
  "rs",
  "go",
  "c",
  "h",
  "cpp",
  "hpp",
  "java",
  "kt",
  "kts",
  "swift",
  "sql",
  "gitignore",
  "lock",
]);

export function isTextFile(path: string): boolean {
  const ext = extension(path);
  if (!ext) return true;
  return TEXT_EXTENSIONS.has(ext);
}

/** Convert `/home/Documents/a.md` to sandbox-relative `Documents/a.md`. */
export function relativeHomePath(virtualPath: string): string {
  const normalized = normalizeFsPath(virtualPath);
  if (normalized === HOME) return "";
  if (normalized.startsWith(`${HOME}/`)) return normalized.slice(HOME.length + 1);
  return normalized.replace(/^\/+/, "");
}

export interface FileAccessCheck {
  allowed: boolean;
  reason?: string;
}

export function canAppReadVirtualPath(manifest: ToolManifest, virtualPath: string): FileAccessCheck {
  if (manifest.engine === "native") {
    return { allowed: true };
  }
  const fsPerm = manifest.permissions.fs;
  if (!fsPerm?.read) {
    return { allowed: false, reason: "Ứng dụng chưa khai báo quyền đọc tệp" };
  }
  const rel = relativeHomePath(virtualPath);
  if (!rel || !isPathAllowed(rel, fsPerm.paths)) {
    return { allowed: false, reason: "Ngoài phạm vi thư mục được cấp phép" };
  }
  return { allowed: true };
}

export interface FileAssociationMatch {
  association: FileAssociation;
  /** Higher means more specific: 3 = exact ext, 2 = text/*, 1 = wildcard *. */
  specificity: number;
}

export function matchFileAssociation(manifest: ToolManifest, virtualPath: string): FileAssociationMatch | null {
  const associations = manifest.fileAssociations;
  if (!associations || associations.length === 0) return null;

  const ext = extension(virtualPath);
  const textLike = isTextFile(virtualPath);
  let best: FileAssociationMatch | null = null;

  for (const association of associations) {
    for (const pattern of association.extensions) {
      let specificity = 0;
      if (ext && pattern === ext) {
        specificity = 3;
      } else if (pattern === "text/*" && textLike) {
        specificity = 2;
      } else if (pattern === "*") {
        specificity = 1;
      }
      if (specificity > 0 && (!best || specificity > best.specificity)) {
        best = { association, specificity };
      }
    }
  }

  return best;
}

export interface OpenWithCandidate {
  manifest: ToolManifest;
  association: FileAssociation;
  specificity: number;
  allowed: boolean;
  reason?: string;
}

export function listCompatibleApps(
  manifests: readonly ToolManifest[],
  virtualPath: string,
): OpenWithCandidate[] {
  const out: OpenWithCandidate[] = [];
  for (const manifest of manifests) {
    const match = matchFileAssociation(manifest, virtualPath);
    if (!match) continue;
    const access = canAppReadVirtualPath(manifest, virtualPath);
    out.push({
      manifest,
      association: match.association,
      specificity: match.specificity,
      allowed: access.allowed,
      reason: access.reason,
    });
  }

  return out.sort((a, b) => {
    if (a.allowed !== b.allowed) return a.allowed ? -1 : 1;
    if (a.specificity !== b.specificity) return b.specificity - a.specificity;
    // Prefer dedicated viewer/editor roles cleanly, with system editor prioritized for text editing.
    if (a.manifest.id === "editor" && b.manifest.id !== "editor") return -1;
    if (b.manifest.id === "editor" && a.manifest.id !== "editor") return 1;
    return a.manifest.name.localeCompare(b.manifest.name, "vi");
  });
}

export function resolveDefaultAppForFile(
  manifests: readonly ToolManifest[],
  virtualPath: string,
): ToolManifest | null {
  const candidates = listCompatibleApps(manifests, virtualPath).filter((item) => item.allowed);
  if (candidates.length === 0) return null;
  // For plain text / code files, keep Editor as the default double-click handler when available.
  if (isTextFile(virtualPath)) {
    const editor = candidates.find((item) => item.manifest.id === "editor");
    if (editor) return editor.manifest;
  }
  return candidates[0].manifest;
}

export function supportsMultipleInstances(manifest?: Pick<ToolManifest, "multiInstance"> | null): boolean {
  return manifest?.multiInstance !== false;
}
