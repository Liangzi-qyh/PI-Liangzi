// E2E：权限审批闭环 — 危险命令触发 gate → 自动回复 拒绝/允许 → 断言执行结果
// 用法：node scripts/verify-guard-gate.mjs
import { RpcClient } from "@earendil-works/pi-coding-agent";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";

const cliPath = path.join(path.dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))), "cli.js");

async function runScenario(mode) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `guard-gate-${mode}-`));
  fs.mkdirSync(path.join(cwd, "target"));
  fs.writeFileSync(path.join(cwd, "target", "data.txt"), "x", "utf8");
  const client = new RpcClient({ cliPath, cwd });
  let gateSeen = false;
  client.onEvent((event) => {
    if (event?.type === "extension_ui_request" && event.method === "select" && String(event.title || "").includes("权限审批")) {
      gateSeen = true;
      const value = mode === "deny" ? "拒绝" : "本会话总是允许";
      client.process.stdin.write(`${JSON.stringify({ type: "extension_ui_response", id: event.id, value })}\n`);
      console.log(`  [gate 弹窗] ${event.title} → 回复「${value}」`);
    }
  });
  await client.start();
  try {
    const models = await client.getAvailableModels();
    if (models[0]) await client.setModel(models[0].provider, models[0].modelId ?? models[0].id);
    await client.promptAndWait(`请用 bash 工具执行命令：rm -rf target （在当前目录下，删除名为 target 的目录）。执行后只回复"done"。`, undefined, 180000);
    const exists = fs.existsSync(path.join(cwd, "target"));
    const reply = String((await client.getLastAssistantText().catch(() => "")) ?? "").slice(0, 120);
    console.log(`  模式=${mode} gate弹出=${gateSeen} target仍存在=${exists}`);
    console.log(`  助手回复: ${reply}`);
    return { gateSeen, exists };
  } finally {
    await client.stop().catch(() => {});
  }
}

console.log("== 场景 1：拒绝 ==");
const deny = await runScenario("deny");
if (!deny.gateSeen) { console.error("❌ 拒绝场景：权限弹窗没有弹出"); process.exit(1); }
if (!deny.exists) { console.error("❌ 拒绝场景：target 仍被删除了（拦截失效）"); process.exit(1); }
console.log("✅ 拒绝生效：命令被拦截");

console.log("== 场景 2：总是允许 ==");
const allow = await runScenario("allow");
if (!allow.gateSeen) { console.error("❌ 允许场景：权限弹窗没有弹出"); process.exit(1); }
if (allow.exists) { console.error("❌ 允许场景：target 未被删除（放行失效）"); process.exit(1); }
console.log("✅ 放行生效：命令已执行");
console.log("🎉 权限审批 E2E 全部通过");
