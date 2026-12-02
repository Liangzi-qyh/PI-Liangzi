import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { shell } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, writeJson, desktopDir } from "./models.js";

// GitHub OAuth 网页授权（Web Application Flow + 本地回环回调）：
// 1. 本地起一个临时 HTTP 服务接收回调
// 2. 打开系统浏览器进入 GitHub 授权页，用户点「Authorize」即可
// 3. GitHub 携带 code 跳回 127.0.0.1，本地用 code + client_secret 换 access_token
const authPath = path.join(desktopDir, "github.json");
const UA = "PI-Liangzi";
const FLOW_TIMEOUT = 5 * 60 * 1000;

// ════════════════════════════════════════════════════════════
// OAuth 凭据优先从同目录 github.local.json 读取（已被 .gitignore，不进仓库）：
//   { "clientId": "...", "clientSecret": "..." }
// 也可在下面直接填常量（注意不要提交真实值到公开仓库）。
// 注册地址：https://github.com/settings/developers
// Authorization callback URL 填 http://localhost
// ════════════════════════════════════════════════════════════
const localCredentialsPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "github.local.json");
const BUILTIN_CLIENT_ID = "";
const BUILTIN_CLIENT_SECRET = "";

function builtInCredentials() {
  const local = readJson(localCredentialsPath, {});
  return {
    clientId: BUILTIN_CLIENT_ID || String(local.clientId || ""),
    clientSecret: BUILTIN_CLIENT_SECRET || String(local.clientSecret || ""),
  };
}

function builtInReady() {
  const c = builtInCredentials();
  return Boolean(c.clientId && c.clientSecret);
}

function credentials() {
  const data = store();
  const builtin = builtInCredentials();
  return {
    clientId: data.clientId || builtin.clientId,
    clientSecret: data.clientSecret || builtin.clientSecret,
  };
}

let flow = null; // { server, state, authUrl, port, timer }

function store() {
  const data = readJson(authPath, {});
  return data && typeof data === "object" ? data : {};
}

export function githubState() {
  const data = store();
  return {
    builtIn: builtInReady(),
    clientIdSet: builtInReady() || Boolean(data.clientId && data.clientSecret),
    loggedIn: Boolean(data.accessToken && data.user),
    user: data.user || null,
    flow: flow ? { authUrl: flow.authUrl } : null,
  };
}

export function setCredentials(input) {
  const data = store();
  const clientId = String(input?.clientId || "").trim();
  const clientSecret = String(input?.clientSecret || "").trim();
  if (clientId) data.clientId = clientId;
  if (clientSecret) data.clientSecret = clientSecret;
  writeJson(authPath, data);
  return githubState();
}

function closeFlow() {
  if (!flow) return;
  clearTimeout(flow.timer);
  try { flow.server.close(); } catch {}
  flow = null;
}

export function cancelLogin() {
  closeFlow();
  return githubState();
}

export function logout() {
  closeFlow();
  const data = store();
  delete data.accessToken;
  delete data.user;
  writeJson(authPath, data);
  return githubState();
}

export function accessToken() {
  return store().accessToken || "";
}

// 从工作区的 git remote origin 解析 GitHub 仓库（owner/repo）
export function repoFromRemote(cwd) {
  return new Promise((resolve) => {
    execFile("git", ["remote", "get-url", "origin"], { cwd, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const url = String(stdout || "").trim();
      const match = url.match(/github\.com[/:]([^/]+)\/(.+?)(?:\.git)?\/?$/i);
      resolve(match ? { owner: match[1], repo: match[2] } : null);
    });
  });
}

export async function createIssue(cwd, title, body) {
  const token = accessToken();
  if (!token) return { ok: false, error: "尚未登录 GitHub" };
  if (!title.trim()) return { ok: false, error: "Issue 标题不能为空" };
  const info = await repoFromRemote(cwd);
  if (!info) return { ok: false, error: "当前工作区没有 GitHub 远程仓库（origin）" };
  try {
    const res = await fetch(`https://api.github.com/repos/${info.owner}/${info.repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": UA,
      },
      body: JSON.stringify({ title: title.trim(), body: body || "" }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.message || `HTTP ${res.status}` };
    return { ok: true, url: data.html_url, number: data.number };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function page(res, ok, title, detail) {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>PI-Liangzi 登录</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f6f8fa;color:#1d1d1f}
.card{text-align:center;padding:48px 56px;border-radius:16px;background:#fff;box-shadow:0 12px 40px rgba(20,30,50,.12)}
.badge{width:56px;height:56px;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 18px;font-size:28px}
.ok .badge{background:#e7f6ec;color:#1a7f37}.bad .badge{background:#ffebe9;color:#cf222e}
h1{font-size:18px;margin:0 0 8px}p{margin:0;color:#57606a;font-size:13px}</style></head>
<body><div class="card ${ok ? "ok" : "bad"}"><div class="badge">${ok ? "✓" : "✕"}</div><h1>${title}</h1><p>${detail}</p></div></body></html>`);
}

export async function startLogin(broadcast) {
  const creds = credentials();
  if (!creds.clientId || !creds.clientSecret) {
    return { ok: false, error: "缺少 OAuth 凭据：请在 electron/github.js 顶部填入内置凭据，或在设置中手动配置" };
  }
  closeFlow();
  let server;
  try {
    server = createServer((req, res) => { void handleCallback(req, res, broadcast); });
  } catch (error) {
    return { ok: false, error: `本地服务启动失败：${error instanceof Error ? error.message : String(error)}` };
  }
  const port = await new Promise((resolve) => {
    server.once("error", () => resolve(null));
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
  if (!port) return { ok: false, error: "本地回调端口监听失败" };
  const state = randomBytes(16).toString("hex");
  const redirectUri = `http://localhost:${port}`;
  const authUrl = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(creds.clientId)}&scope=read:user&state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`;
  flow = { server, state, authUrl, port, timer: null };
  flow.timer = setTimeout(() => {
    closeFlow();
    broadcast("github:state", githubState());
  }, FLOW_TIMEOUT);
  void shell.openExternal(authUrl);
  return { ok: true, authUrl, state: githubState() };
}

async function handleCallback(req, res, broadcast) {
  const url = new URL(req.url || "/", "http://localhost");
  const current = flow;
  if (!current || url.searchParams.get("state") !== current.state) {
    page(res, false, "回调无效", "state 校验失败，请回到应用重新发起登录。");
    return;
  }
  const code = url.searchParams.get("code");
  const err = url.searchParams.get("error");
  if (!code || err) {
    closeFlow();
    page(res, false, "授权未完成", err === "access_denied" ? "你取消了授权。" : "GitHub 未返回授权码。");
    broadcast("github:state", githubState());
    return;
  }
  // 停止接收新连接（当前连接仍可写响应）
  closeFlow();
  const data = credentials();
  let token = null;
  let failure = "GitHub 没有返回访问令牌。";
  try {
    const res2 = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
      body: new URLSearchParams({
        client_id: data.clientId,
        client_secret: data.clientSecret,
        code,
        redirect_uri: `http://localhost:${current.port}`,
      }),
    });
    const raw = await res2.text();
    let payload = {};
    try { payload = JSON.parse(raw); } catch { payload = Object.fromEntries(new URLSearchParams(raw)); }
    token = payload.access_token || null;
    if (!token) failure = payload.error_description || payload.error || failure;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  if (!token) {
    page(res, false, "登录失败", failure);
    broadcast("github:state", githubState());
    return;
  }
  let user = null;
  try {
    const res3 = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": UA },
    });
    if (res3.ok) {
      const profile = await res3.json();
      user = { login: profile.login, name: profile.name || profile.login, avatarUrl: profile.avatar_url };
    }
  } catch {}
  const storeData = store();
  storeData.accessToken = token;
  storeData.user = user;
  writeJson(authPath, storeData);
  page(res, true, "授权成功", "已登录 PI-Liangzi，可以关闭此页面回到应用。");
  broadcast("github:state", githubState());
}
