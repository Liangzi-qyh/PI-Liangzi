import { execFile, spawn } from "node:child_process";

function unquote(text) {
  const value = text.trim();
  if (value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return value;
}

function kindOf(code) {
  if (code === "??") return "untracked";
  if (code.includes("U")) return "conflict";
  if (code.includes("D")) return "deleted";
  if (code.includes("R")) return "renamed";
  if (code.includes("A")) return "added";
  return "modified";
}

export function parseGitStatus(text) {
  const changes = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    if (line.length < 4) continue;
    const code = line.slice(0, 2);
    let file = unquote(line.slice(3));
    const arrow = file.lastIndexOf(" -> ");
    if (arrow !== -1) file = unquote(file.slice(arrow + 4));
    file = file.replace(/\\/g, "/");
    if (!file) continue;
    changes.push({ path: file, code, kind: kindOf(code) });
    if (changes.length >= 300) break;
  }
  return changes;
}

export function gitChanges(cwd) {
  return new Promise((resolve) => {
    const child = spawn("git", ["status", "--porcelain=v1", "-uall"], { cwd, windowsHide: true });
    let out = "";
    const timer = setTimeout(() => {
      child.kill();
      resolve({ repo: false, changes: [] });
    }, 8000);
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ repo: false, changes: [] });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) resolve({ repo: false, changes: [] });
      else resolve({ repo: true, changes: parseGitStatus(out) });
    });
  });
}

export function gitDiff(cwd, file) {
  return new Promise((resolve) => {
    const child = spawn("git", ["diff", "HEAD", "--", file], { cwd, windowsHide: true });
    let out = "";
    const timer = setTimeout(() => {
      child.kill();
      resolve("");
    }, 8000);
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("error", () => {
      clearTimeout(timer);
      resolve("");
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(out);
    });
  });
}

// 提交全部更改并推送（依赖本机 git 凭据）
export function commitAndPush(cwd, message) {
  return new Promise((resolve) => {
    const run = (args) => new Promise((done) => {
      execFile("git", args, { cwd, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
        done({ err, out: String(stdout || "") + String(stderr || "") });
      });
    });
    (async () => {
      const add = await run(["add", "-A"]);
      if (add.err) return resolve({ ok: false, error: add.out.trim() || "git add 失败" });
      const commit = await run(["commit", "-m", message || "update"]);
      const commitOut = commit.out.trim();
      if (commit.err && !/nothing to commit/.test(commitOut)) {
        return resolve({ ok: false, error: commitOut || "git commit 失败" });
      }
      const push = await run(["push"]);
      if (push.err) return resolve({ ok: false, error: push.out.trim() || "git push 失败" });
      resolve({ ok: true, output: [commitOut, push.out.trim()].filter(Boolean).join("\n") || "没有改动，仅推送完成" });
    })();
  });
}
