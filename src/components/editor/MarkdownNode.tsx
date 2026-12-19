import { memo, useMemo, useRef } from "react";

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part,i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith("`")) return <code key={i} className="rounded bg-[var(--os-line-soft)] px-1">{part.slice(1,-1)}</code>;
    return <strong key={i}>{part.slice(2,-2)}</strong>;
  });
}

export const MarkdownNode = memo(function MarkdownNode({ value, outline = false }: { value: string; outline?: boolean }) {
  const article = useRef<HTMLDivElement>(null);
  const blocks = useMemo(() => {
    const lines = value.replace(/\r\n?/g, "\n").split("\n");
    const out: Array<{ kind: "h1" | "h2" | "h3" | "li" | "quote" | "code" | "p"; text: string }> = [];
    let inFence = false;
    let codeBuf: string[] = [];

    for (const line of lines) {
      if (line.trim().startsWith("```")) {
        if (inFence) {
          out.push({ kind: "code", text: codeBuf.join("\n") });
          codeBuf = [];
          inFence = false;
        } else {
          inFence = true;
        }
        continue;
      }
      if (inFence) {
        codeBuf.push(line);
        continue;
      }
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("### ")) out.push({ kind: "h3", text: trimmed.slice(4) });
      else if (trimmed.startsWith("## ")) out.push({ kind: "h2", text: trimmed.slice(3) });
      else if (trimmed.startsWith("# ")) out.push({ kind: "h1", text: trimmed.slice(2) });
      else if (trimmed.startsWith("> ")) out.push({ kind: "quote", text: trimmed.slice(2) });
      else if (/^[-*+]\s+/.test(trimmed)) out.push({ kind: "li", text: trimmed.replace(/^[-*+]\s+/, "") });
      else out.push({ kind: "p", text: trimmed });
    }
    if (codeBuf.length > 0) out.push({ kind: "code", text: codeBuf.join("\n") });
    return out;
  }, [value]);

  const headings = outline ? blocks.filter(block => block.kind.startsWith("h")) : [];
  return (
    <div ref={article} className="os-document space-y-3 break-words">
      {headings.length > 0 && <details className="border-b border-[var(--os-line)] pb-2 text-xs">
        <summary className="cursor-pointer text-[var(--os-muted)]">Mục lục · {headings.length} tiêu đề · {value.match(/\S+/g)?.length ?? 0} từ</summary>
        {headings.map((h,i) => <button key={i} className="block py-1 text-left text-[var(--os-accent)]"
          style={{ paddingLeft: (Number(h.kind[1])-1)*10 }}
          onClick={() => article.current?.querySelectorAll("h1,h2,h3")[i]?.scrollIntoView({block:"nearest"})}>{inline(h.text)}</button>)}
      </details>}
      {blocks.length === 0 ? (
        <p className="text-[var(--os-muted)]">Tài liệu trống.</p>
      ) : (
        blocks.map((block, index) => {
          if (block.kind === "h1") return <h1 key={index} className="text-[16px] font-bold">{inline(block.text)}</h1>;
          if (block.kind === "h2") return <h2 key={index} className="text-[14px] font-semibold">{inline(block.text)}</h2>;
          if (block.kind === "h3") return <h3 key={index} className="text-[12px] font-semibold">{inline(block.text)}</h3>;
          if (block.kind === "quote")
            return (
              <blockquote key={index} className="border-l-2 border-[var(--os-accent)] pl-2.5 text-[var(--os-muted)]">
                {inline(block.text)}
              </blockquote>
            );
          if (block.kind === "li")
            return (
              <div key={index} className="flex gap-1.5 pl-2">
                <span aria-hidden>•</span>
                <span>{inline(block.text)}</span>
              </div>
            );
          if (block.kind === "code")
            return (
              <pre key={index} className="os-code os-scroll">
                <code>{block.text}</code>
              </pre>
            );
          return <p key={index}>{inline(block.text)}</p>;
        })
      )}
    </div>
  );
});

