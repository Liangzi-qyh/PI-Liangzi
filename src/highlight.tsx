import type { ReactNode } from "react";

// 极简语法高亮：按扩展名识别语言，正则分词着色（关键字/字符串/注释/数字）
type Rule = { re: RegExp; cls: string };

const KEYWORDS_JS = "const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|super|import|export|from|default|try|catch|finally|throw|async|await|yield|typeof|instanceof|in|of|delete|void|this|null|undefined|true|false|static|get|set";

const RULES: Record<string, Rule[]> = {
  js: [
    { re: /\/\/[^\n]*|\/\*[\s\S]*?\*\//g, cls: "tk-com" },
    { re: /`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, cls: "tk-str" },
    { re: new RegExp(`\\b(?:${KEYWORDS_JS})\\b`, "g"), cls: "tk-kw" },
    { re: /\b\d+(?:\.\d+)?\b/g, cls: "tk-num" },
  ],
  json: [
    { re: /"(?:[^"\\]|\\.)*"(?=\s*:)/g, cls: "tk-kw" },
    { re: /"(?:[^"\\]|\\.)*"/g, cls: "tk-str" },
    { re: /\b\d+(?:\.\d+)?\b|\btrue\b|\bfalse\b|\bnull\b/g, cls: "tk-num" },
  ],
  css: [
    { re: /\/\*[\s\S]*?\*\//g, cls: "tk-com" },
    { re: /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, cls: "tk-str" },
    { re: /[.#][\w-]+|@[\w-]+|:{1,2}[\w-]+/g, cls: "tk-kw" },
    { re: /\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms)?\b|#[0-9a-fA-F]{3,8}\b/g, cls: "tk-num" },
  ],
  md: [
    { re: /^#{1,6} .*$/gm, cls: "tk-kw" },
    { re: /`[^`\n]+`/g, cls: "tk-str" },
    { re: /\*\*[^*\n]+\*\*|_[^_\n]+_/g, cls: "tk-num" },
  ],
  python: [
    { re: /#[^\n]*/g, cls: "tk-com" },
    { re: /'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, cls: "tk-str" },
    { re: /\b(?:def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|lambda|pass|break|continue|and|or|not|in|is|None|True|False|self|async|await|yield)\b/g, cls: "tk-kw" },
    { re: /\b\d+(?:\.\d+)?\b/g, cls: "tk-num" },
  ],
  sh: [
    { re: /#[^\n]*/g, cls: "tk-com" },
    { re: /"(?:[^"\\]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, cls: "tk-str" },
    { re: /\b(?:if|then|else|fi|for|while|do|done|case|esac|function|echo|export|cd|source|return|local)\b/g, cls: "tk-kw" },
    { re: /\$\{?[\w]+\}?/g, cls: "tk-num" },
  ],
  html: [
    { re: /<!--[\s\S]*?-->/g, cls: "tk-com" },
    { re: /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, cls: "tk-str" },
    { re: /<\/?[\w-]+|\/?>/g, cls: "tk-kw" },
  ],
};

const EXT_MAP: Record<string, string> = {
  js: "js", mjs: "js", cjs: "js", ts: "js", tsx: "js", jsx: "js",
  json: "json", css: "css", md: "md", markdown: "md",
  py: "python", sh: "sh", bash: "sh", bat: "sh", ps1: "sh",
  html: "html", htm: "html", xml: "html", svg: "html", yml: "sh", yaml: "sh",
};

export function langOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  return EXT_MAP[ext] || "";
}

// 分词：返回按顺序的 {text, cls} 片段
function tokenize(code: string, lang: string): Array<{ text: string; cls: string }> {
  const rules = RULES[lang];
  if (!rules) return [{ text: code, cls: "" }];
  const combined = new RegExp(rules.map((r) => `(${r.re.source})`).join("|"), "g" + (rules[0].re.flags.includes("m") ? "m" : ""));
  const tokens: Array<{ text: string; cls: string }> = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = combined.exec(code))) {
    if (m.index > last) tokens.push({ text: code.slice(last, m.index), cls: "" });
    const full = m[0];
    let cls = "";
    for (let r = 0; r < rules.length; r++) {
      if (m[r + 1] !== undefined) { cls = rules[r].cls; break; }
    }
    tokens.push({ text: full, cls });
    last = combined.lastIndex;
    if (full === "") combined.lastIndex++;
  }
  if (last < code.length) tokens.push({ text: code.slice(last), cls: "" });
  return tokens;
}

// 按 \n 切行后再着色，保证跨行注释/字符串也算在内
export function highlightLines(code: string, path: string): ReactNode[][] {
  const lang = langOf(path);
  if (!lang || code.length > 400000) return code.split("\n").map((line) => [line as ReactNode]);
  const tokens = tokenize(code, lang);
  const lines: ReactNode[][] = [[]];
  let li = 0;
  tokens.forEach((tok, index) => {
    const parts = tok.text.split("\n");
    parts.forEach((part, pi) => {
      if (pi > 0) { li++; lines[li] = []; }
      if (part) lines[li].push(tok.cls ? <span key={`${index}-${pi}`} className={tok.cls}>{part}</span> : part);
    });
  });
  return lines;
}

export function lineCount(code: string): number {
  let count = 1;
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) count++;
  return count;
}
