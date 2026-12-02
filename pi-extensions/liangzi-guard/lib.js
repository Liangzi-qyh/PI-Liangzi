// liangzi-guard 共享逻辑：危险命令识别 + 检查点存储/回滚
// 同时被 pi 扩展（index.js）与 Electron 主进程（electron/main.js）引用。
// 纯 Node 依赖，禁止引入 SDK。

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

export const MAX_FILE_BYTES = 1.5 * 1024 * 1024; // 超过则跳过捕获
export const MAX_SHELL_SCAN = 50; // shell 改动扫描上限
export const SHELL_SCAN_TIMEOUT_MS = 8000;

export const IGNORE_DIR_RE =
  /(^|[\\/])(node_modules|\.git|dist|build|out|release|coverage|__pycache__|\.venv|venv|\.next|\.cache|\.turbo|target|\.gradle|\.idea|\.vscode)([\\/]|$)/i;

/** 危险命令规则（按类别分组；key 用于"本会话总是允许"记忆） */
export const DANGER_RULES = [
  { key: "rm-recursive", category: "递归删除", re: [/\brm\b(?=[^|;&]*\s-{1,2}\w*r\w*(\s|$))/i, /\brimraf\b/i, /remove-item\b[^|;&]*(\s-\w*r\w*|\s-\w*f\w*)/i, /\b(rd|rmdir|del|erase)\s+\/[sqrs]/i] },
  { key: "git-force", category: "git 破坏性操作", re: [/\bgit\s+push\b(?=[^|;&]*\s--force(\s|$))/i, /\bgit\s+push\b[^|;&]*\s-f(\s|$)/i, /\bgit\s+reset\s+--hard/i, /\bgit\s+clean\b(?=[^|;&]*-[a-z]*[fd])/i, /\bgit\s+checkout\s+(--\s*)?\.\s*($|&&|;)/i, /\bgit\s+restore\s+\.\s*($|&&|;)/i, /\bgit\s+branch\s+(-D|--delete --force)/i, /\bgit\s+filter-(branch|repo)/i] },
  { key: "system", category: "系统级操作", re: [/\bformat\s+[a-z]:/i, /\bdiskpart\b/i, /\bmkfs(\.\w+)?\b/i, /\bdd\s+if=/i, /\bcipher\s+\/w\b/i, /\b(shutdown|restart-computer|stop-computer)\b/i, /taskkill\s+\/f/i, /\b(pkill|kill)\s+-9\b/i, /\breg(\.exe)?\s+(add|delete|import|load)\b/i, /\bregedit\s+\/s\b/i, /\bschtasks\b[^|;&]*\/create/i, /\bsc(\.exe)?\s+(delete|config|stop)\b/i, /\bnet\s+user\b[^|;&]*\b(delete|add)\b/i, /\bchmod\s+777\b/i] },
  { key: "remote-exec", category: "远程代码执行", re: [/(curl|wget|irm|iwr|invoke-webrequest|invoke-restmethod)\b[^|;&]*\|\s*(sudo\s+)?(sh|bash|zsh|fish|pwsh|powershell|iex|invoke-expression)\b/i, /\binvoke-expression\b/i, /\biex\s*\(/i, /\beval\b[^|;&]*\$\(/i, /\bsudo\b/i] },
];

export const SECRET_PATH_RE =
  /(^|[\\/])(\.env(\.\w+)?|id_rsa|id_ed25519|id_ecdsa|[\w.-]*\.pem|\.npmrc|\.netrc|\.git-credentials|credentials[^\\/]*\.json|secrets?\.ya?ml|secrets?\.json|service-account[^\\/]*\.json)([\\/]?)$|([\\/])\.ssh([\\/])/i;

// ---------------------------------------------------------------------------
// 危险识别
// ---------------------------------------------------------------------------

/** 匹配危险命令，返回 {key, category, detail} 或 null */
export function matchDangerous(command) {
  const text = String(command || "");
  for (const rule of DANGER_RULES) {
    for (const re of rule.re) {
      if (re.test(text)) return { key: rule.key, category: rule.category, detail: text.trim().slice(0, 120) };
    }
  }
  return null;
}

/** 路径是否指向敏感凭据文件 */
export function isSecretPath(p) {
  return SECRET_PATH_RE.test(String(p || ""));
}

/** 绝对路径是否逃出 cwd（用于 write/edit 越界写入检测）；逃出返回 null 描述，否则返回 null 表示安全 */
export function escapeFrom(cwd, target) {
  try {
    const resolved = path.resolve(cwd, target);
    const root = path.resolve(cwd);
    const rel = path.relative(root, resolved);
    if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return resolved;
    return null;
  } catch {
    return target;
  }
}

// ---------------------------------------------------------------------------
// 工作区键与存储路径
// ---------------------------------------------------------------------------

export function desktopCheckpointsDir() {
  return path.join(os.homedir(), ".pi", "desktop", "checkpoints");
}

export function workspaceKey(cwd) {
  const base = path.basename(cwd || "workspace") || "workspace";
  const hash = crypto.createHash("sha1").update(path.resolve(cwd || ".")).digest("hex").slice(0, 8);
  return `${base}-${hash}`;
}

export function storeDirFor(cwd) {
  return path.join(desktopCheckpointsDir(), workspaceKey(cwd));
}

// ---------------------------------------------------------------------------
// 捕获
// ---------------------------------------------------------------------------

function looksBinary(content) {
  const head = content.slice(0, 8192);
  return head.includes("\u0000");
}

/** 读取改前内容；返回 {before: string|null, skip?: "binary"|"large"} */
export function readSnapshot(absPath) {
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) return { before: null };
    if (stat.size > MAX_FILE_BYTES) return { before: null, skip: "large" };
    const content = fs.readFileSync(absPath, "utf8");
    if (looksBinary(content)) return { before: null, skip: "binary" };
    return { before: content };
  } catch {
    return { before: null }; // 不存在或不可读
  }
}

export function readAfter(absPath) {
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) return null;
    if (stat.size > MAX_FILE_BYTES) return undefined; // 过大：不记 after
    const content = fs.readFileSync(absPath, "utf8");
    if (looksBinary(content)) return undefined;
    return content;
  } catch {
    return null; // 已删除
  }
}

/** 运行中累积的检查点 */
export class PendingTurn {
  constructor(cwd, ts = Date.now()) {
    this.cwd = path.resolve(cwd);
    this.ts = ts;
    this.files = new Map(); // absPath -> { rel, before, skip }
    this.shellUsed = false;
    this.prompt = "";
  }

  /** 记录某文件在本轮的改前状态（每轮每文件只记一次，保留最早状态） */
  capture(absPath) {
    if (this.files.has(absPath)) return;
    const rel = path.relative(this.cwd, absPath).replace(/\\/g, "/");
    const snap = readSnapshot(absPath);
    this.files.set(absPath, { rel, abs: absPath, ...snap });
  }

  isEmpty() {
    return this.files.size === 0;
  }

  /** 落盘为一条检查点记录（含 after 状态与 shell 改动扫描） */
  finalize({ label = "", shellPaths = [], limit = 20 } = {}) {
    if (this.isEmpty() && shellPaths.length === 0) return null;
    const files = [];
    for (const entry of this.files.values()) {
      const after = entry.skip ? undefined : readAfter(entry.abs);
      files.push({
        rel: entry.rel,
        abs: entry.abs,
        before: entry.before,
        skip: entry.skip || undefined,
        after: after === undefined ? undefined : after,
      });
    }
    return {
      id: `t-${this.ts}-${crypto.randomBytes(3).toString("hex")}`,
      ts: this.ts,
      label: String(label || "自动运行").slice(0, 120),
      files,
      shell: shellPaths.map((abs) => ({
        abs,
        rel: path.relative(this.cwd, abs).replace(/\\/g, "/"),
      })),
    };
  }
}

// ---------------------------------------------------------------------------
// 存储
// ---------------------------------------------------------------------------

function readStore(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, "turns.json"), "utf8"));
    if (raw && Array.isArray(raw.turns)) return raw;
  } catch {}
  return { version: 1, cwd: "", limit: 20, turns: [] };
}

function writeStore(dir, store) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, "turns.json.tmp");
  fs.writeFileSync(tmp, JSON.stringify(store), "utf8");
  fs.renameSync(tmp, path.join(dir, "turns.json"));
}

/** 追加一条检查点并裁剪到 limit；返回裁剪掉的条数 */
export function appendTurn(dir, turn, limit = 20) {
  const store = readStore(dir);
  store.cwd = store.cwd || turn.cwd || "";
  store.turns.push(turn);
  while (store.turns.length > limit) store.turns.shift();
  writeStore(dir, store);
  return store;
}

export function listTurns(dir) {
  return readStore(dir).turns;
}

export function storeCwd(dir) {
  return readStore(dir).cwd;
}

// ---------------------------------------------------------------------------
// 回滚
// ---------------------------------------------------------------------------

/**
 * 回滚到「turnId 这一轮之后」的状态：按从新到旧撤销 turnId 之后的每一轮
 * （把每轮记录的改前内容写回；before=null 的新文件删除）。
 * 返回 { restored, deleted, skipped, warnings, remaining }
 */
export function rollbackTo(dir, turnId, store = readStore(dir)) {
  const turns = store.turns;
  const index = turns.findIndex((t) => t.id === turnId);
  if (index < 0) throw new Error(`检查点不存在：${turnId}`);
  const restored = [];
  const deleted = [];
  const skipped = [];
  const warnings = [];

  // 回滚到某轮 = 工作区回到该轮开始时的状态。
  // 对每个文件取「最旧记录」（≥目标轮）的 before 作为终态：
  //  - 最旧记录 before=null → 该轮新建的文件，删除；
  //  - 中间任何轮的改动/删除都被抵消，不参与终态判定；
  //  - skip（过大/二进制）或 before 未知 → 无法恢复，列入 skipped。
  const finalByAbs = new Map();
  const shellRels = [];
  for (let i = index; i < turns.length; i++) {
    const turn = turns[i];
    for (const file of turn.files) {
      if (!finalByAbs.has(file.abs)) finalByAbs.set(file.abs, file);
    }
    for (const shellFile of turn.shell || []) {
      if (!shellRels.includes(shellFile.rel)) shellRels.push(shellFile.rel);
    }
  }

  for (const file of finalByAbs.values()) {
    if (file.skip || file.before === undefined) {
      skipped.push(file.rel);
      continue;
    }
    try {
      if (file.before === null) {
        if (fs.existsSync(file.abs)) {
          fs.rmSync(file.abs);
          deleted.push(file.rel);
        }
      } else {
        fs.mkdirSync(path.dirname(file.abs), { recursive: true });
        fs.writeFileSync(file.abs, file.before, "utf8");
        restored.push(file.rel);
      }
    } catch (error) {
      warnings.push(`${file.rel}: ${String(error?.message || error)}`);
    }
  }
  // shell 造成的改动无法恢复
  for (const rel of shellRels) warnings.push(`${rel} 由终端命令修改，无法自动恢复，请手动检查`);

  // 时间线截断：被撤销的检查点（含目标轮）不再保留
  store.turns = turns.slice(0, index);
  writeStore(dir, store);
  return { restored, deleted, skipped, warnings, remaining: store.turns.length };
}

// ---------------------------------------------------------------------------
// shell 改动扫描（运行后检测 bash/powershell 触碰的文件）
// ---------------------------------------------------------------------------

/** 扫描 root 下 mtime > sinceMs 且未被 captured 集合覆盖的文件（绝对路径数组） */
export function scanChangedFiles(root, sinceMs, capturedAbs, now = Date.now()) {
  const results = [];
  const captured = capturedAbs instanceof Set ? capturedAbs : new Set(capturedAbs || []);
  const deadline = now + SHELL_SCAN_TIMEOUT_MS;
  const walk = (dir, depth) => {
    if (depth > 12 || results.length >= MAX_SHELL_SCAN || Date.now() > deadline) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= MAX_SHELL_SCAN || Date.now() > deadline) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORE_DIR_RE.test(full) || entry.name.startsWith(".") && entry.name !== ".env") continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        if (IGNORE_DIR_RE.test(full) || captured.has(full)) continue;
        try {
          if (fs.statSync(full).mtimeMs > sinceMs) results.push(full);
        } catch {}
      }
    }
  };
  walk(root, 0);
  return results;
}
