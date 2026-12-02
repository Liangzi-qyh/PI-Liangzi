// E2E 验证 liangzi-guard：真实 RPC 会话让 AI 写文件 → 检查点落盘 → 模拟回滚
// 用法：node scripts/verify-guard.mjs
import { RpcClient } from "@earendil-works/pi-coding-agent";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { listTurns, storeDirFor, rollbackTo } from "../pi-extensions/liangzi-guard/lib.js";

const cliPath = path.join(path.dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))), "cli.js");
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "guard-e2e-"));
console.log("工作目录:", cwd);

// 预置一个文件，让 AI 修改它
fs.writeFileSync(path.join(cwd, "hello.txt"), "第一版内容\n", "utf8");

const uiRequests = [];
const toolCalls = [];
const client = new RpcClient({ cliPath, cwd });
client.onEvent((event) => {
  if (event?.type === "extension_ui_request") {
    uiRequests.push(event);
    console.log("  [UI 请求]", event.method, event.title || "", "| 选项:", JSON.stringify(event.options || []));
    // 自动批准（模拟用户点“允许一次”）
    if (event.method === "select" || event.method === "confirm") {
      const body = event.method === "select"
        ? { value: event.options?.[0] ?? "允许一次" }
        : { confirmed: true };
      client.process.stdin.write(`${JSON.stringify({ type: "extension_ui_response", id: event.id, ...body })}\n`);
    }
  }
  if (event?.type === "tool_execution_end" || event?.type === "tool_call") {
    toolCalls.push(event);
    console.log("  [工具]", event.type, event.toolName || "", JSON.stringify(event.input || {}).slice(0, 120));
  }
});
await client.start();
if (client.exitError) {
  console.error("启动失败:", client.exitError);
  process.exit(1);
}

try {
  const models = await client.getAvailableModels().catch((error) => { console.log("模型列表失败:", String(error)); return []; });
  console.log("可用模型:", models.map((m) => `${m.provider}/${m.modelId ?? m.id}`).slice(0, 6).join(", ") || "（空）");
  if (models[0]) await client.setModel(models[0].provider, models[0].modelId ?? models[0].id).catch((error) => console.log("setModel 失败:", String(error).slice(0, 200)));
  const store = storeDirFor(cwd);
  console.log("检查点目录:", store);
  console.log("before 轮次:", listTurns(store).length);

  // 让 AI 修改文件（一轮）
  try {
    const events = await client.promptAndWait("你必须调用 write 工具，将文件 hello.txt 的完整内容改为：第二版内容。禁止只回复文字。", undefined, 180000);
    console.log("事件数:", events.length, "| 类型:", [...new Set(events.map((e) => e.type))].join(","));
  } catch (error) {
    console.log("prompt 失败:", String(error?.message || error).slice(0, 300));
  }
  console.log("助手回复:", String((await client.getLastAssistantText().catch(() => "")) ?? "").slice(0, 200));

  const turns = listTurns(store);
  console.log("after 轮次:", turns.length);
  if (turns.length) {
    const t = turns[0];
    console.log("  轮次 label:", t.label);
    console.log("  轮次文件:", t.files.map((f) => `${f.rel}${f.skip ? "(skip:" + f.skip + ")" : ""}`).join(", "));
    console.log("  shell 记录:", t.shell?.length || 0);
  }
  console.log("文件现状:", JSON.stringify(fs.readFileSync(path.join(cwd, "hello.txt"), "utf8")));

  if (!turns.length) {
    console.error("❌ 没有生成检查点；工具事件:", toolCalls.length);
    process.exitCode = 1;
  } else {
    // 回滚
    const result = rollbackTo(store, turns[0].id);
    console.log("回滚结果:", JSON.stringify(result));
    console.log("文件现状:", JSON.stringify(fs.readFileSync(path.join(cwd, "hello.txt"), "utf8")));
    const after = fs.readFileSync(path.join(cwd, "hello.txt"), "utf8");
    if (after.includes("第一版")) {
      console.log("✅ E2E 通过：AI 修改 → 检查点 → 回滚恢复");
    } else {
      console.error("❌ 回滚后文件不是第一版内容");
      process.exitCode = 1;
    }
  }
  console.log("UI 弹窗数（本轮应多为 0，除非模型走危险操作）:", uiRequests.length);
} finally {
  await client.stop().catch(() => {});
}
