import { asNumber, asString } from "../../../../api/native-spec";
import { defineAutolangModule, joinParts, specNatives } from "../framework/define";
import type { AutolangNativeContext } from "../framework/types";
import { toFsEntryDto } from "./fs-entry";

// Build nested nodes on the host. Recursing over native DTO arrays in the
// Autolang VM can corrupt the serialized widget on populated home volumes.
function treeNodes({ api, pool }: AutolangNativeContext, root: string) {
  let remaining = 800;
  function visit(dir: string, depth: number): object[] {
    if (depth > 3 || remaining <= 0) return [];
    const nodes: object[] = [];
    for (const entry of api.fs.listEntries(dir)) {
      if (!remaining || nodes.length >= 200) break;
      const id = entry.path;
      if (!id || id.length > 256) continue;
      const label = id.split("/").pop()?.slice(0, 160);
      if (!label) continue;
      remaining--;
      nodes.push(entry.kind === "dir"
        ? { id, label, kind: "dir", expanded: depth === 0, children: visit(id, depth + 1) }
        : { id, label, kind: "file", badge: (label.includes(".") ? label.split(".").pop() || "txt" : "txt").slice(0, 32) });
    }
    return nodes;
  }
  const built = visit(root, 0);
  return built.map((node) => pool.alloc(node));
}

export const OS_FS = defineAutolangModule({
  id: "os/fs",
  category: "os",
  autoImport: false,
  description: "Hệ thống tệp ảo, đường dẫn, tìm kiếm và FilePicker: OsFs, OsPath, OsSearch, FilePicker",
  deps: ["os/core", "os/storage", "app/core"],
  services: {
    OsFs: "Thao tác tệp và thư mục trong ~/ theo quyền đã khai báo.",
    OsPath: "Ghép, tách và chuẩn hóa đường dẫn tệp.",
    OsSearch: "Tìm kiếm tệp và nội dung trong ~/ theo quyền đọc.",
  },
  source: joinParts(
    `enum FilePickerMode {
    FILE,
    DIR,
    SAVE
}

fun __filePickerModeStr(mode: FilePickerMode): String {
    return when (mode) {
        FilePickerMode.DIR -> "dir"
        FilePickerMode.SAVE -> "save"
        else -> "file"
    }
}

class GrepHit(val path: String, val line: Int, val text: String)

class FileWriteResult(val ok: Bool, val path: String, val bytes: Int, val error: String)

class SearchPage(val itemsJson: String, val total: Int, val offset: Int, val limit: Int, val hasMore: Bool, val truncated: Bool, val skipped: Int)

fun __cloneGrepHits(raw: Array<GrepHit>): Array<GrepHit> {
    var out: Array<GrepHit> = []
    var i: Int = 0
    while (i < raw.size()) {
        val h = raw[i]
        out.add(GrepHit(h.path + "", h.line, h.text + ""))
        i = i + 1
    }
    return out
}

@no_constructor
class OsFs {
    @native("__os_oop_fs_exists")
    static fun exists(path: String): Bool

    @native("__os_oop_fs_is_file")
    static fun isFile(path: String): Bool

    @native("__os_oop_fs_is_dir")
    static fun isDir(path: String): Bool

    @native("__os_oop_fs_read_text")
    static fun readText(path: String): String

    @native("__os_oop_fs_write_text")
    static fun writeText(path: String, data: String): Void

    @native("__os_oop_fs_remove")
    static fun remove(path: String): Bool

    @native("__os_oop_fs_mkdir")
    static fun mkdir(path: String): Bool

    @native("__os_oop_fs_tree_nodes")
    static fun treeNodes(dir: String = ""): String[]

    @native("__os_oop_fs_list")
    static fun __listRaw(dir: String): Array<FsEntry>

    static fun list(dir: String = ""): Array<FsEntry> {
        return __cloneFsEntries(OsFs.__listRaw(dir))
    }

    @native("__os_oop_fs_stat")
    static fun __statRaw(path: String): FsEntry?

    static fun stat(path: String): FsEntry? {
        val hit = OsFs.__statRaw(path)
        if (hit == null) { return null }
        return FsEntry(hit.path + "", hit.kind + "", hit.size, hit.updatedAt)
    }

    @native("__os_oop_fs_copy")
    static fun copy(src: String, dest: String): Void

    @native("__os_oop_fs_move")
    static fun move(src: String, dest: String): Void


    @native("__os_oop_fs_append_text")
    static fun appendText(path: String, data: String): Void

    @native("__os_oop_fs_write_atomic")
    static fun __writeAtomicRaw(path: String, data: String): FileWriteResult

    static fun writeAtomic(path: String, data: String): FileWriteResult {
        val r = OsFs.__writeAtomicRaw(path, data)
        return FileWriteResult(r.ok, r.path + "", r.bytes, r.error + "")
    }

    @native("__os_oop_fs_walk")
    static fun __walkRaw(dir: String, maxDepth: Int): Array<FsEntry>

    static fun walk(dir: String = "", maxDepth: Int = 4): Array<FsEntry> {
        return __cloneFsEntries(OsFs.__walkRaw(dir, maxDepth))
    }

    @native("__os_oop_fs_open")
    static fun open(path: String, mode: String): Int

    @native("__os_oop_fs_read")
    static fun read(fd: Int): String

    @native("__os_oop_fs_write")
    static fun write(fd: Int, data: String): Void

    @native("__os_oop_fs_flush")
    static fun flush(fd: Int): Void

    @native("__os_oop_fs_close")
    static fun close(fd: Int): Void
}

@no_constructor
class OsPath {
    @native("__os_oop_path_join")
    static fun join(a: String, b: String): String

    @native("__os_oop_path_dirname")
    static fun dirname(path: String): String

    @native("__os_oop_path_basename")
    static fun basename(path: String): String

    @native("__os_oop_path_ext")
    static fun ext(path: String): String

    @native("__os_oop_path_normalize")
    static fun normalize(path: String): String

    @native("__os_oop_path_relative")
    static fun relative(from: String, to: String): String

    @native("__os_oop_path_without_ext")
    static fun withoutExtension(path: String): String

    @native("__os_oop_path_change_ext")
    static fun changeExtension(path: String, newExt: String): String

    @native("__os_oop_path_equals")
    static fun equals(a: String, b: String): Bool
}

@no_constructor
class OsSearch {
    @native("__os_oop_search_find_in_files")
    static fun __findInFilesRaw(query: String, dir: String, caseSensitive: Bool): Array<GrepHit>

    static fun findInFiles(query: String, dir: String = "", caseSensitive: Bool = false): Array<GrepHit> {
        return __cloneGrepHits(OsSearch.__findInFilesRaw(query, dir, caseSensitive))
    }

    @native("__os_oop_search_find_files")
    static fun __findFilesRaw(query: String, dir: String): Array<FsEntry>

    static fun findFiles(query: String, dir: String = ""): Array<FsEntry> {
        return __cloneFsEntries(OsSearch.__findFilesRaw(query, dir))
    }

    @native("__os_oop_search_find_paged")
    static fun __findPagedRaw(query: String, dir: String, offset: Int, limit: Int): SearchPage

    static fun findPaged(query: String, dir: String = "", offset: Int = 0, limit: Int = 50): SearchPage {
        val p = OsSearch.__findPagedRaw(query, dir, offset, limit)
        return SearchPage(p.itemsJson + "", p.total, p.offset, p.limit, p.hasMore, p.truncated, p.skipped)
    }

    @native("__os_oop_search_grep_paged")
    static fun __grepPagedRaw(query: String, dir: String, caseSensitive: Bool, offset: Int, limit: Int): SearchPage

    static fun grepPaged(query: String, dir: String = "", caseSensitive: Bool = false, offset: Int = 0, limit: Int = 50): SearchPage {
        val p = OsSearch.__grepPagedRaw(query, dir, caseSensitive, offset, limit)
        return SearchPage(p.itemsJson + "", p.total, p.offset, p.limit, p.hasMore, p.truncated, p.skipped)
    }
}`,
    specNatives("__ui_file_picker"),
    `fun FilePicker(
    id: String,
    label: String,
    value: String,
    mode: FilePickerMode = FilePickerMode.FILE,
    startDir: String = "",
    placeholder: String = "",
    height: Int = 320,
    emptyText: String = "",
    modifier: String = "",
    onChange: (String) -> Void = __os_noop_str
): Widget {
    if (__os_dispatch_active == 1 && OsUi.changed(id)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_file_picker(id, label, value, __filePickerModeStr(mode), startDir, placeholder, height, emptyText, modifier)
}`,
  ),
  natives: (context) => ({
    // OsFs
    __os_oop_fs_exists: (path) => context.api.fs.exists(asString(path)) === 1,
    __os_oop_fs_is_file: (path) => context.api.fs.statEntry(asString(path))?.kind === "file",
    __os_oop_fs_is_dir: (path) => context.api.fs.statEntry(asString(path))?.kind === "dir",
    __os_oop_fs_read_text: (path) => context.api.fs.readText(asString(path)),
    __os_oop_fs_write_text: (path, data) => {
      context.api.fs.writeText(asString(path), asString(data));
    },
    __os_oop_fs_remove: (path) => context.api.fs.remove(asString(path)) === 1,
    __os_oop_fs_mkdir: (path) => context.api.fs.mkdir(asString(path)) === 1,
    __os_oop_fs_tree_nodes: dir => treeNodes(context, asString(dir)),
    __os_oop_fs_list: (dir) => context.api.fs.listEntries(asString(dir)).map(toFsEntryDto),
    __os_oop_fs_stat: (path) => {
      const clean = asString(path);
      const entry = context.api.fs.statEntry(clean);
      if (!entry) return null;
      return {
        path: String(entry.path ?? clean),
        kind: String(entry.kind ?? "file"),
        size: typeof entry.size === "number" && Number.isFinite(entry.size) ? Math.trunc(entry.size) : 0,
        updatedAt:
          typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt)
            ? Math.trunc(entry.updatedAt)
            : 0,
      };
    },
    __os_oop_fs_copy: (src, dest) => {
      context.api.fs.copy(asString(src), asString(dest));
    },
    __os_oop_fs_move: (src, dest) => {
      context.api.fs.move(asString(src), asString(dest));
    },
    __os_oop_fs_append_text: (path, data) => {
      context.api.fs.appendText(asString(path), asString(data));
    },
    __os_oop_fs_write_atomic: (path, data) => {
      const res = context.api.fs.writeAtomic(asString(path), asString(data));
      return {
        ok: Boolean(res.ok),
        path: String(res.path ?? ""),
        bytes: Math.trunc(res.bytes || 0),
        error: String(res.error ?? ""),
      };
    },
    __os_oop_fs_walk: (dir, maxDepth) => context.api.fs.walk(asString(dir), asNumber(maxDepth)).map(toFsEntryDto),
    __os_oop_fs_open: (path, mode) => context.api.fs.open(asString(path), asString(mode)),
    __os_oop_fs_read: (fd) => context.api.fs.read(asNumber(fd)),
    __os_oop_fs_write: (fd, data) => {
      context.api.fs.write(asNumber(fd), asString(data));
    },
    __os_oop_fs_flush: (fd) => {
      context.api.fs.flush(asNumber(fd));
    },
    __os_oop_fs_close: (fd) => {
      context.api.fs.close(asNumber(fd));
    },

    // OsPath
    __os_oop_path_join: (a, b) => context.api.path.join(asString(a), asString(b)),
    __os_oop_path_dirname: (path) => context.api.path.dirname(asString(path)),
    __os_oop_path_basename: (path) => context.api.path.basename(asString(path)),
    __os_oop_path_ext: (path) => context.api.path.ext(asString(path)),
    __os_oop_path_normalize: (path) => context.api.path.normalize(asString(path)),
    __os_oop_path_relative: (from, to) => context.api.path.relative(asString(from), asString(to)),
    __os_oop_path_without_ext: (path) => context.api.path.withoutExtension(asString(path)),
    __os_oop_path_change_ext: (path, newExt) => context.api.path.changeExtension(asString(path), asString(newExt)),
    __os_oop_path_equals: (a, b) => context.api.path.equals(asString(a), asString(b)),

    // OsSearch
    __os_oop_search_find_in_files: (query, dir, caseSensitive) =>
      context.api.search.findInFiles(asString(query), asString(dir), Boolean(caseSensitive)).map((hit) => ({
        path: String(hit.path),
        line: Math.trunc(hit.line),
        text: String(hit.text),
      })),
    __os_oop_search_find_files: (query, dir) =>
      context.api.search.findFiles(asString(query), asString(dir)).map(toFsEntryDto),
    __os_oop_search_find_paged: (query, dir, offset, limit) => {
      const page = context.api.search.findPaged(asString(query), asString(dir), asNumber(offset), asNumber(limit));
      return {
        itemsJson: JSON.stringify(page.items.map(toFsEntryDto)),
        total: Math.trunc(page.total),
        offset: Math.trunc(page.offset),
        limit: Math.trunc(page.limit),
        hasMore: Boolean(page.hasMore),
        truncated: Boolean(page.truncated),
        skipped: Math.trunc(page.skipped),
      };
    },
    __os_oop_search_grep_paged: (query, dir, caseSensitive, offset, limit) => {
      const page = context.api.search.grepPaged(
        asString(query),
        asString(dir),
        Boolean(caseSensitive),
        asNumber(offset),
        asNumber(limit),
      );
      return {
        itemsJson: JSON.stringify(page.items),
        total: Math.trunc(page.total),
        offset: Math.trunc(page.offset),
        limit: Math.trunc(page.limit),
        hasMore: Boolean(page.hasMore),
        truncated: Boolean(page.truncated),
        skipped: Math.trunc(page.skipped),
      };
    },
  }),
});
