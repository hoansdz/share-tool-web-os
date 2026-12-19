import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Folder, Search, X } from "lucide-react";
import { HOME, basename, displayPath } from "@/lib/path";
import { osFs, type FsEntry } from "@/lib/os-fs";

type Open = (path: string) => Promise<boolean>;

function Branch({ dir, open }: { dir: string; open: Open }) {
  const [items, setItems] = useState<FsEntry[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    function load() {
      osFs.list(dir).then(rows => { if (live) { setItems(rows); setFailed(false); } })
        .catch(() => { if (live) setFailed(true); });
    }
    load();
    const unsubscribe = osFs.subscribe(load);
    return () => { live = false; unsubscribe(); };
  }, [dir]);
  if (failed) return <p>Không đọc được thư mục.</p>;
  return items.map(item => {
    const folder = item.kind === "dir";
    const shown = expanded.includes(item.path);
    return <div key={item.path}>
      <button className="flex w-full items-center gap-1 rounded px-1 py-1.5 text-left hover:bg-[var(--os-line-soft)]"
        title={item.path} aria-expanded={folder ? shown : undefined}
        onClick={() => folder ? setExpanded(shown ? expanded.filter(p => p !== item.path) : [...expanded, item.path]) : void open(item.path)}>
        {folder ? <>{shown ? <ChevronDown size={12}/> : <ChevronRight size={12}/>}<Folder className="shrink-0 fill-amber-300 text-amber-500" size={14}/></> : <FileText size={14} className="ml-4 shrink-0 text-[var(--os-accent)]"/>}
        <span className="truncate">{item.name}</span>
      </button>
      {folder && shown && <div className="ml-3 border-l border-[var(--os-line)]"><Branch dir={item.path} open={open}/></div>}
    </div>;
  });
}

export function EditorExplorer({ open, close }: { open: Open; close(): void }) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<{path:string; line:number; text:string}[]>([]);
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!term) return;
    let live = true;
    async function search() {
      const matches: typeof hits = [];
      const dirs = [HOME];
      let skipped = 0;
      while (live && dirs.length && matches.length < 100) {
        const entries = await osFs.list(dirs.pop()!).catch(() => { skipped++; return []; });
        for (const item of entries) {
          if (!live || matches.length >= 100) break;
          if (item.kind === "dir") { dirs.push(item.path); continue; }
          if (item.size > 2_097_152) { skipped++; continue; }
          const text = await osFs.readText(item.path).catch(() => { skipped++; return ""; });
          const lines = text.split("\n");
          for (let n=0; n<lines.length && matches.length<100; n++) {
            if (lines[n].toLowerCase().includes(term)) matches.push({path:item.path, line:n+1, text:lines[n].slice(0,180)});
          }
        }
      }
      if (live) {
        setHits(matches);
        setStatus(matches.length + (matches.length===100 ? "+ kết quả" : " kết quả") + (skipped ? " · Bỏ qua "+skipped+" mục" : ""));
      }
    }
    void search();
    return () => { live=false; };
  }, [term]);
  return <aside className="os-scroll flex w-52 max-w-[55%] shrink-0 flex-col overflow-auto border-r border-[var(--os-line)] bg-[var(--os-card-bg)] p-2 text-xs">
    <div className="mb-2 flex items-center justify-between"><strong>Thư mục cá nhân</strong><button aria-label="Ẩn thư mục" onClick={close}><X size={15}/></button></div>
    <form className="os-field mb-2 flex items-center rounded px-2 py-1.5" onSubmit={e => {
      e.preventDefault();
      const next = query.trim().toLowerCase();
      if (next !== term) { setStatus("Đang tìm…"); setHits([]); setTerm(next); }
    }}>
      <input className="min-w-0 flex-1 bg-transparent outline-none" type="search" placeholder="Tìm nội dung…" aria-label="Tìm nội dung trong thư mục" value={query} onChange={e => {setQuery(e.target.value); if (!e.target.value) setTerm("");}}/>
      <button aria-label="Tìm"><Search size={14}/></button>
    </form>
    {term ? <><p role="status">{status}</p>{hits.map(h => <button key={h.path+":"+h.line} onClick={() => void open(h.path)} title={displayPath(h.path)}
        className="shrink-0 border-b border-[var(--os-line)] py-2 text-left hover:bg-[var(--os-line-soft)]">
        <strong>{basename(h.path)} · {h.line}</strong><span className="block truncate">{h.text}</span></button>)}</>
      : <Branch dir={HOME} open={open}/>}
  </aside>;
}
