// 临时验证脚本：启动一个 pi RPC 会话，列出扩展注册的命令与技能，然后退出
import { RpcClient } from "@earendil-works/pi-coding-agent";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";

const cliPath = path.join(path.dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))), "cli.js");
const cwd = os.tmpdir();

const client = new RpcClient({ cliPath, cwd });
await client.start();
if (client.exitError) {
  console.error("启动失败:", client.exitError);
  process.exit(1);
}

const state = await client.getState();
console.log("=== extStatus:", JSON.stringify(state.extStatus || state.extensions || "（无字段）"));

const commands = await client.getCommands();
console.log("=== 命令总数:", commands.length);
const interesting = commands.filter((c) => {
  const n = (c.name || "").toLowerCase();
  return n.includes("context") || n.includes("compact") || n.includes("subagent") || n.includes("delegate") || n.includes("agent") || n.includes("web") || n.includes("fetch") || n.includes("search") || n.includes("skill:") || n.includes("bc");
});
for (const c of interesting) console.log("  cmd:", c.name, "-", (c.description || "").slice(0, 60));
console.log("=== 全部命令名:", commands.map((c) => c.name).join(", "));

await client.stop();
process.exit(0);
