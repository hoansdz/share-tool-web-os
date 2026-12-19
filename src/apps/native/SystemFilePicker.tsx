"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUp, ChevronRight, FileText, Folder, House, Search } from "lucide-react";
import { osFs, type FsEntry } from "@/lib/os-fs";
import { basename, dirname, extension, HOME, isInside, normalizeFsPath } from "@/lib/path";
import { Dialog, ToolButton } from "./ui";

const filters = [
  ["Tất cả tệp (*.*)", ""],
  ["Văn bản (*.txt, *.log)", "txt log"],
  ["Markdown (*.md)", "md markdown"],
  ["Mã nguồn", "atl js jsx ts tsx css html sql json xml"],
];

export function SystemFilePicker({ saving, initialPath, onPick, close, folder = false, startDir, allowed, title }: {
  saving: boolean;
  folder?: boolean;
  startDir?: string;
  title?: string;
  allowed?(path:string, navigating:boolean): boolean;
  initialPath?: string;
  onPick(path: string): Promise<boolean>;
  close(): void;
}) {
  const [history, setHistory] = useState([startDir ?? (initialPath ? dirname(initialPath) : HOME)]);
  const [index, setIndex] = useState(0);
  const dir = history[index];
  const [name, setName] = useState(saving && initialPath ? basename(initialPath) : "");
  const [entries, setEntries] = useState<FsEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [overwrite, setOverwrite] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    if (allowed && !allowed(dir,true)) { setEntries([]); setError("Không có quyền duyệt thư mục."); return; }
    osFs.list(dir).then(items => {
      if (live) setEntries(items.filter(row => (!folder || row.kind === "dir") && (!allowed || allowed(row.path,row.kind === "dir"))).sort((a,b) => a.kind === b.kind ? a.name.localeCompare(b.name, "vi", { numeric: true }) : a.kind === "dir" ? -1 : 1));
    }).catch(e => { if (live) { setEntries([]); setError(String(e)); } });
    return () => { live = false; };
  }, [dir, allowed, folder]);

  function navigate(path: string, position?: number) {
    if (busy || dir === path || !isInside(path, HOME)) return;
    if (allowed && !allowed(path,true)) { setError("Thư mục nằm ngoài quyền truy cập."); return; }
    if (position === undefined) setHistory([...history.slice(0, index + 1), path]);
    setIndex(position ?? index + 1);
    setEntries(null);
    setQuery("");
    setError("");
    setOverwrite("");
    if (!saving) setName("");
  }

  async function choose(value: string) {
    if ((!folder && !value.trim()) || busy) return;
    setError("");
    try {
      const path = folder ? dir : normalizeFsPath(value.trim(),dir);
      if (allowed && !allowed(path,false)) throw new Error("Ứng dụng không có quyền chọn đường dẫn này.");
      if (!isInside(path, HOME)) throw new Error("Chọn tệp trong thư mục cá nhân.");
      const stat = await osFs.stat(path);
      if (stat?.kind === "dir" && !folder) return navigate(path);
      if (folder && stat?.kind !== "dir") throw new Error("Không tìm thấy thư mục.");
      if (!saving && !stat) throw new Error("Không tìm thấy tệp.");
      if (saving && stat && path !== overwrite) {
        setName(value);
        setOverwrite(path);
        return;
      }
      setBusy(true);
      if (await onPick(path)) close();
      else setError("Không hoàn tất được thao tác. Kiểm tra đường dẫn và các tab đang mở.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  const items = entries?.filter(row => row.name.toLowerCase().includes(query.toLowerCase()) &&
    (row.kind === "dir" || !filter || filter.split(" ").includes(extension(row.name))));
  const crumbs = dir.split("/").filter(Boolean);
  const field = "os-field min-w-0 rounded border border-[var(--os-line)] px-2 py-1.5";
  return (
    <Dialog title={title || (folder ? "Chọn thư mục" : saving ? "Lưu thành" : "Mở tệp")} onClose={close} width="max-w-3xl">
      <div className="@container text-xs text-[var(--os-fg)]">
        <div className="flex flex-wrap items-center gap-1.5 pb-3">
          <ToolButton title="Quay lại" disabled={!index} onClick={() => navigate(history[index-1], index-1)}><ArrowLeft size={15}/></ToolButton>
          <ToolButton title="Tiến" disabled={index === history.length-1} onClick={() => navigate(history[index+1], index+1)}><ArrowRight size={15}/></ToolButton>
          <ToolButton title="Thư mục cha" disabled={dir === HOME} onClick={() => navigate(dirname(dir))}><ArrowUp size={15}/></ToolButton>
          <nav className="os-scroll flex h-8 flex-1 items-center overflow-x-auto rounded border border-[var(--os-line)] px-1">
            {crumbs.map((part,i) => <button key={i} className="flex shrink-0 items-center gap-1 rounded px-1 py-1 hover:bg-[var(--os-line-soft)]"
              onClick={() => navigate("/" + crumbs.slice(0,i+1).join("/"))}>{i ? <ChevronRight size={12}/> : <House size={14}/>}{i ? part : "Cá nhân"}</button>)}
          </nav>
          <label className="flex w-full items-center gap-1 rounded border border-[var(--os-line)] px-2 @lg:w-44">
            <Search size={14}/><input className="min-w-0 flex-1 bg-transparent py-2 outline-none" placeholder="Tìm trong thư mục" aria-label="Tìm trong thư mục" value={query} onChange={e => setQuery(e.target.value)}/>
          </label>
        </div>
        <div className="flex h-[min(38dvh,280px)] min-h-36 overflow-hidden rounded border border-[var(--os-line)]">
          <aside className="hidden w-36 shrink-0 border-r border-[var(--os-line)] bg-[var(--os-card-bg)] p-2 @lg:block">
            {["", "Documents", "Apps"].map(folder => {
              const path = folder ? HOME + "/" + folder : HOME;
              return <button key={path} onClick={() => navigate(path)} aria-current={dir===path ? "location" : undefined}
                className="flex w-full items-center gap-2 rounded px-2 py-2 hover:bg-[var(--os-line-soft)] aria-current:bg-[var(--os-accent)]/15">
                {folder ? <Folder size={15} className="fill-amber-300 text-amber-500"/> : <House size={15}/>}{folder || "Cá nhân"}</button>;
            })}
          </aside>
          <div className="os-scroll min-w-0 flex-1 overflow-auto bg-[var(--os-field-bg)]">
            <div className="sticky top-0 flex gap-2 border-b border-[var(--os-line)] bg-[var(--os-card-bg)] px-3 py-2 text-[var(--os-muted)]">
              <span className="flex-1">Tên</span><span className="hidden w-24 @lg:block">Ngày sửa</span><span className="w-16 text-right">Kích thước</span>
            </div>
            {items?.map(row => <button key={row.path} title={row.name} aria-pressed={name===row.name}
              className="flex w-full items-center gap-2 px-3 py-2 hover:bg-[var(--os-line-soft)] aria-pressed:bg-[var(--os-accent)]/15"
              onClick={() => {
                setOverwrite("");
                if (row.kind === "dir") navigate(row.path);
                else setName(row.name);
              }}
              onDoubleClick={() => { if (row.kind === "file") void choose(row.name); }}>
              {row.kind==="dir" ? <Folder size={16} className="fill-amber-300 text-amber-500"/> : <FileText size={16} className="text-[var(--os-accent)]"/>}
              <span className="flex-1 truncate text-left">{row.name}</span>
              <span className="hidden w-24 text-left text-[var(--os-muted)] @lg:block">{row.modifiedAt ? new Date(row.modifiedAt).toLocaleDateString("vi-VN") : ""}</span>
              <span className="w-16 text-right text-[var(--os-muted)]">{row.kind==="file" ? Math.ceil(row.size/1024)+" KB" : ""}</span>
            </button>)}
            {!items?.length && <div className="p-5 text-center text-[var(--os-muted)]">{!entries ? "Đang đọc…" : entries.length ? "Không có kết quả" : "Thư mục trống"}</div>}
          </div>
        </div>
        {!folder && <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="flex min-w-0 flex-1 basis-48 items-center gap-2">Tên tệp
            <input autoFocus className={field+" flex-1"} value={name} onChange={e => {setName(e.target.value); setOverwrite("");}}
              onKeyDown={e => { if (e.key==="Enter") void choose(name); }}/>
          </label>
          <select aria-label="Loại tệp" className={field} value={filter} onChange={e => setFilter(e.target.value)}>
            {filters.map(([label,id]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-amber-700" role="status">{error || (overwrite && "Tệp đã tồn tại. Bạn muốn ghi đè?")}</span>
          <ToolButton tone={overwrite ? "danger" : "primary"} disabled={busy || (!folder && !name.trim())} onClick={() => void choose(name)}>{folder ? "Chọn thư mục" : overwrite ? "Ghi đè" : saving ? "Lưu" : "Mở"}</ToolButton>
          <ToolButton onClick={close}>Hủy</ToolButton>
        </div>
      </div>
    </Dialog>
  );
}
