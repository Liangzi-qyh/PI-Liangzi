import { useState, type ReactNode } from "react";
import { Icon } from "./icons";

// ---------- 行内解析：`代码` **粗体** ~~删除~~ *斜体* [链接](url) ----------
const INLINE_RE = /(`[^`\n]+`)|(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(\*([^*\n]+)\*)|(\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))/g;

function inline(text: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let i = 0;
  const re = new RegExp(INLINE_RE.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const key = `${keyBase}-i${i++}`;
    if (m[1]) nodes.push(<code className="md-ic" key={key}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) nodes.push(<strong key={key}>{m[3]}</strong>);
    else if (m[4]) nodes.push(<del key={key}>{m[5]}</del>);
    else if (m[6]) nodes.push(<em key={key}>{m[7]}</em>);
    else if (m[8]) {
      const href = m[10];
      nodes.push(
        <a
          key={key}
          href={href}
          onClick={(event) => {
            event.preventDefault();
            void window.pi.openUrl(href);
          }}
        >
          {m[9]}
        </a>
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

// ---------- 代码块（语言标签 + 复制按钮） ----------
function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="md-code">
      <div className="md-code-bar">
        <span>{lang || "代码"}</span>
        <button
          onClick={async () => {
            await window.pi.copyText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
        >
          <Icon name={copied ? "check" : "copy"} size={11} />
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}

// ---------- 块级解析 ----------
function parseBlocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  const k = () => `b${key++}`;

  while (i < lines.length) {
    const line = lines[i];

    // 围栏代码块（未闭合的流式代码也照常渲染）
    const fence = line.match(/^\s*```+\s*([\w+#.-]*)\s*$/);
    if (fence) {
      const lang = fence[1] || "";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```+\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      out.push(<CodeBlock key={k()} lang={lang} code={buf.join("\n")} />);
      continue;
    }

    // 标题
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const lvl = Math.min(h[1].length, 4);
      out.push(<div key={k()} className={`md-h md-h${lvl}`}>{inline(h[2], k())}</div>);
      i++;
      continue;
    }

    // 分隔线
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(<hr key={k()} className="md-hr" />);
      i++;
      continue;
    }

    // 引用块
    if (/^\s*>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(<blockquote key={k()} className="md-quote">{parseBlocks(buf.join("\n"))}</blockquote>);
      continue;
    }

    // 列表
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const baseIndent = li[1].length;
      const items: string[] = [];
      while (i < lines.length) {
        const m2 = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m2 && Math.abs(m2[1].length - baseIndent) <= 1) {
          items.push(m2[3]);
          i++;
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1] += "\n" + lines[i].replace(/^\s{2,}/, "");
          i++;
        } else break;
      }
      const Tag = ordered ? "ol" : "ul";
      out.push(
        <Tag key={k()} className="md-list">
          {items.map((item, index) => (
            <li key={index}>{inline(item, `${k()}-${index}`)}</li>
          ))}
        </Tag>
      );
      continue;
    }

    // 空行
    if (!line.trim()) {
      i++;
      continue;
    }

    // 段落（遇到结构性标记停止）
    const buf: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|#{1,6}\s|>|([-*+]|\d+[.)])\s)/.test(lines[i])
    ) {
      buf.push(lines[i]);
      i++;
    }
    if (buf.length) {
      out.push(<p key={k()} className="md-p">{inline(buf.join("\n"), k())}</p>);
    }
  }
  return out;
}

export function Markdown({ text }: { text: string }) {
  return <div className="md">{parseBlocks(text)}</div>;
}
