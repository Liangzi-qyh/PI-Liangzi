// liangzi-guard：PI-Liangzi 桌面工作台的检查点与权限审批扩展
// 1) 检查点：每轮运行捕获 write/edit 的改前内容，每工作区保留最近 20 轮，可回滚
// 2) 权限审批：危险命令 / 敏感文件读取 / 越界写入，弹窗让用户放行或拒绝
//
// 存储位置：~/.pi/desktop/checkpoints/<工作区键>/turns.json
// 回滚由桌面主进程执行（electron/main.js 引用本目录 lib.js）。

import path from "node:path";
import {
  PendingTurn,
  appendTurn,
  escapeFrom,
  isSecretPath,
  matchDangerous,
  scanChangedFiles,
  storeDirFor,
} from "./lib.js";

const LIMIT_DEFAULT = 20;
const OPT_ALLOW = "允许一次";
const OPT_ALWAYS = "本会话总是允许";
const OPT_DENY = "拒绝";

export default function liangziGuard(pi) {
  let pending = null; // PendingTurn | null
  const sessionAllowed = new Set(); // 已批准"总是允许"的规则 key

  const limit = () => {
    const parsed = Number(process.env.LIANGZI_CHECKPOINT_LIMIT);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : LIMIT_DEFAULT;
  };

  function ensurePending(ctx) {
    if (!pending) pending = new PendingTurn(ctx.cwd || process.cwd());
    return pending;
  }

  async function dropPending(ctx) {
    const current = pending;
    pending = null;
    if (!current || current.isEmpty()) return;
    try {
      let shellPaths = [];
      if (current.shellUsed) {
        shellPaths = scanChangedFiles(current.cwd, current.ts, new Set(current.files.keys()));
      }
      const turn = current.finalize({ label: current.prompt, shellPaths });
      if (turn) appendTurn(storeDirFor(current.cwd), turn, limit());
    } catch {
      // 检查点失败绝不影响 agent 运行
    }
  }

  /** 权限审批弹窗；返回 true=放行 */
  async function gate(ctx, { key, category, detail }) {
    if (sessionAllowed.has(key)) return true;
    try {
      const choice = await ctx.ui.select(
        `权限审批 · ${category} · ${String(detail).slice(0, 90)}`,
        [OPT_ALLOW, OPT_ALWAYS, OPT_DENY],
      );
      if (choice === OPT_ALWAYS) sessionAllowed.add(key);
      return choice === OPT_ALLOW || choice === OPT_ALWAYS;
    } catch {
      return false; // 弹窗失败按拒绝处理
    }
  }

  function deny(category) {
    return { block: true, reason: `用户拒绝了此操作（权限审批：${category}）` };
  }

  pi.on("before_agent_start", async (event, ctx) => {
    try {
      await dropPending(ctx); // 上一轮遗留（如中止后未落盘）
      pending = new PendingTurn(ctx.cwd || process.cwd());
      pending.prompt = String(event.prompt || event.message?.text || "").trim();
    } catch {}
  });

  pi.on("tool_call", async (event, ctx) => {
    try {
      const name = event.toolName;
      const input = event.input || {};

      // ---- 权限审批 ----
      if (name === "bash" || name === "powershell") {
        const hit = matchDangerous(input.command);
        if (hit && !(await gate(ctx, hit))) return deny(hit.category);
        ensurePending(ctx).shellUsed = true;
        return;
      }
      if (name === "read") {
        if (isSecretPath(input.path)) {
          const hit = { key: "secret-read", category: "敏感文件读取", detail: String(input.path) };
          if (!(await gate(ctx, hit))) return deny(hit.category);
        }
        return;
      }
      if (name === "write" || name === "edit") {
        const target = input.path || input.file_path || "";
        if (!target) return;
        const escaped = escapeFrom(ctx.cwd || process.cwd(), target);
        if (escaped) {
          const hit = { key: "escape-write", category: "越界写入", detail: escaped };
          if (!(await gate(ctx, hit))) return deny(hit.category);
          return; // 越界文件不进检查点（不在工作区内，回滚语义不适用）
        }
        ensurePending(ctx).capture(path.resolve(ctx.cwd || process.cwd(), target));
      }
    } catch {
      // 审批/捕获出错时放行，不阻塞 agent
    }
  });

  pi.on("agent_end", async (_event, ctx) => {
    await dropPending(ctx);
  });

  pi.on("session_start", async (_event, ctx) => {
    await dropPending(ctx);
  });
}
