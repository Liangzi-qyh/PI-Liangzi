import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, Notification, screen, shell } from "electron";
import { spawn } from "node:child_process";
import path from "node:path";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, rmdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Host } from "./host.js";
import { listFiles, readWorkspaceFile, workspaceFilePath, writeWorkspaceFile } from "./files.js";
import { gitChanges, gitDiff, commitAndPush } from "./git.js";
import { deleteProvider, importModels, agentDir, maskProviders, readJson, saveProvider, testProvider, writeJson, desktopDir } from "./models.js";
import { githubState, setCredentials, startLogin, cancelLogin, logout as githubLogout, repoFromRemote, createIssue } from "./github.js";
import { listTurns, rollbackTo, storeDirFor } from "../pi-extensions/liangzi-guard/lib.js";
import { findNode } from "./pi-process.js";

// ---------- liangzi-guard 扩展：检查点 + 权限审批 ----------
// 应用自带扩展同步到 ~/.pi/agent/extensions/liangzi-guard/（pi 自动发现，更新后自动生效）
const guardSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "pi-extensions", "liangzi-guard");
const guardDst = path.join(agentDir, "extensions", "liangzi-guard");

function syncGuardExtension() {
  try {
    for (const name of ["lib.js", "index.js"]) {
      const from = path.join(guardSrc, name);
      const to = path.join(guardDst, name);
      mkdirSync(path.dirname(to), { recursive: true });
      if (existsSync(to) && readFileSync(to, "utf8") === readFileSync(from, "utf8")) continue;
      copyFileSync(from, to);
    }
  } catch (error) {
    console.error("[guard] 扩展同步失败:", error.message);
  }
}

// ---------- 背景管理系统：用户自定义背景存 ~/.pi/desktop/backgrounds ----------
const bgDir = path.join(desktopDir, "backgrounds");
const BG_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);

function bgMime(name) {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  if (ext === ".bmp") return "image/bmp";
  return "image/jpeg";
}

function listCustomBackgrounds() {
  try {
    if (!existsSync(bgDir)) return [];
    return readdirSync(bgDir)
      .filter((name) => BG_EXTS.has(path.extname(name).toLowerCase()))
      .sort()
      .map((name) => ({ id: `custom:${name}`, name: name.replace(/\.[^.]+$/, "") }));
  } catch {
    return [];
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
let win = null;
let host = null;

const uiStatePath = path.join(desktopDir, "ui.json");

// 渲染层日志落盘，便于诊断
function logLine(text) {
  try { appendFileSync(path.join(app.getAppPath(), "renderer.log"), `[${new Date().toISOString()}] ${text}\n`); } catch {}
}

function loadUiState() {
  return readJson(uiStatePath, {});
}

function saveUiState(patch) {
  const next = { ...loadUiState(), ...patch };
  writeJson(uiStatePath, next);
  return next;
}

// 自动更新：仅打包版生效；发现新版本通知，点击下载，下载完点击安装
async function setupAutoUpdate() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = await import("electron-updater"));
  } catch (error) {
    logLine(`autoupdate init: ${error?.message || error}`);
    return;
  }
  try {
    autoUpdater.autoDownload = false;
    autoUpdater.on("update-available", (info) => {
      const notice = new Notification({ title: "发现新版本", body: `v${info.version} 已发布，点击下载` });
      notice.on("click", () => { autoUpdater.downloadUpdate().catch(() => {}); });
      notice.show();
    });
    autoUpdater.on("update-downloaded", (info) => {
      const notice = new Notification({ title: "更新已就绪", body: `v${info.version} 点击退出并安装` });
      notice.on("click", () => { autoUpdater.quitAndInstall(); });
      notice.show();
    });
    autoUpdater.checkForUpdates().catch((error) => logLine(`autoupdate: ${error?.message || error}`));
  } catch (error) {
    logLine(`autoupdate init: ${error?.message || error}`);
  }
}

let resizeDrag = null;

// 系统通知：窗口失焦时任务状态变化才提醒；点击通知聚焦并切换到对应工作区
function systemNotify(id, title, body) {
  try {
    const notice = new Notification({ title, body });
    notice.on("click", () => {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        win.webContents.send("ui:focus-workspace", { id });
      }
    });
    notice.show();
  } catch {}
}

function sendWindowState() {
  if (win && !win.isDestroyed()) win.webContents.send("window:state", { maximized: win.isMaximized() });
}

function createWindow() {
  const saved = typeof loadUiState().bounds === "object" ? loadUiState().bounds : null;
  const bounds = saved && Number.isFinite(saved.width) && saved.width >= 960 && saved.height >= 640 ? saved : null;
  win = new BrowserWindow({
    width: bounds?.width ?? 1280,
    height: bounds?.height ?? 820,
    ...(bounds && Number.isFinite(saved.x) && Number.isFinite(saved.y) ? { x: saved.x, y: saved.y } : {}),
    minWidth: 960,
    minHeight: 640,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    thickFrame: false,
    hasShadow: false,
    roundedCorners: true,
    autoHideMenuBar: true,
    title: "PI-Liangzi",
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("console-message", (_event, _level, message, lineNumber, sourceId) => {
    logLine(`[console] ${message} (${sourceId}:${lineNumber})`);
  });
  win.webContents.on("preload-error", (_event, preloadPath, error) => {
    logLine(`[preload-error] ${preloadPath}: ${error}`);
  });
  win.webContents.on("did-fail-load", (_event, code, desc, url) => {
    logLine(`[did-fail-load] ${code} ${desc} ${url}`);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    logLine(`[render-gone] ${JSON.stringify(details)}`);
  });
  logLine("window created");
  win.on("maximize", sendWindowState);
  win.on("unmaximize", sendWindowState);
  win.on("close", () => {
    try {
      if (!win.isMaximized() && !win.isFullScreen()) saveUiState({ bounds: win.getBounds() });
    } catch {}
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "F11") event.preventDefault();
  });
  if (app.isPackaged) win.loadFile(path.join(app.getAppPath(), "dist", "index.html"));
  else win.loadURL("http://127.0.0.1:5173");
}

function broadcast(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function registerIpc() {
  ipcMain.handle("app:get", () => host.snapshot());
  ipcMain.handle("window:title", (_event, title) => {
    if (win && !win.isDestroyed()) win.setTitle(title || "PI-Liangzi");
  });
  ipcMain.handle("window:minimize", () => win?.minimize());
  ipcMain.handle("window:maximize", () => {
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle("window:close", () => win?.close());
  ipcMain.handle("github:state", () => githubState());
  ipcMain.handle("github:client", (_event, credentials) => setCredentials(credentials));
  ipcMain.handle("github:login", () => startLogin(broadcast));
  ipcMain.handle("github:cancel", () => cancelLogin());
  ipcMain.handle("github:logout", () => githubLogout());
  ipcMain.handle("window:edit", (_event, command) => {
    const contents = win?.webContents;
    if (!contents) return;
    const actions = { undo: "undo", redo: "redo", cut: "cut", copy: "copy", paste: "paste", selectAll: "selectAll" };
    const method = actions[command];
    if (method) contents[method]();
  });
  ipcMain.handle("clipboard:write", (_event, text) => {
    clipboard.writeText(String(text ?? ""));
  });
  ipcMain.handle("shell:openUrl", (_event, url) => {
    if (typeof url === "string" && /^https?:\/\//i.test(url)) shell.openExternal(url);
  });
  ipcMain.on("window:resize-start", (event, dir) => {
    const target = BrowserWindow.fromWebContents(event.sender);
    if (!target || target.isMaximized()) return;
    resizeDrag = { dir, bounds: target.getBounds(), origin: screen.getCursorScreenPoint(), win: target };
  });
  ipcMain.on("window:resize-move", () => {
    if (!resizeDrag || resizeDrag.win.isDestroyed() || resizeDrag.win.isMaximized()) return;
    const cur = screen.getCursorScreenPoint();
    const dx = cur.x - resizeDrag.origin.x;
    const dy = cur.y - resizeDrag.origin.y;
    const start = resizeDrag.bounds;
    const next = { x: start.x, y: start.y, width: start.width, height: start.height };
    if (resizeDrag.dir.includes("e")) next.width = Math.max(960, start.width + dx);
    if (resizeDrag.dir.includes("s")) next.height = Math.max(640, start.height + dy);
    if (resizeDrag.dir.includes("w")) {
      next.width = Math.max(960, start.width - dx);
      next.x = start.x + start.width - next.width;
    }
    if (resizeDrag.dir.includes("n")) {
      next.height = Math.max(640, start.height - dy);
      next.y = start.y + start.height - next.height;
    }
    resizeDrag.win.setBounds(next);
  });
  ipcMain.on("window:resize-end", () => {
    resizeDrag = null;
  });
  ipcMain.handle("workspace:pick", async () => {
    const result = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
    if (result.canceled || !result.filePaths[0]) return null;
    return host.open(result.filePaths[0]);
  });
  ipcMain.handle("workspace:close", (_event, id) => host.close(id));
  ipcMain.handle("workspace:files", (_event, { id, dir }) => listFiles(host.cwdOf(id), dir || ""));
  ipcMain.handle("workspace:git", (_event, id) => gitChanges(host.cwdOf(id)));
  ipcMain.handle("workspace:gitDiff", (_event, { id, file }) => gitDiff(host.cwdOf(id), file));
  ipcMain.handle("workspace:reveal", (_event, { id, file }) => {
    const target = path.join(host.cwdOf(id), file || "");
    if (file) shell.showItemInFolder(target);
    else void shell.openPath(target);
  });
  ipcMain.handle("workspace:readFile", (_event, { id, file }) => readWorkspaceFile(host.cwdOf(id), file));
  ipcMain.handle("workspace:writeFile", (_event, { id, file, text }) => writeWorkspaceFile(host.cwdOf(id), file, text));
  ipcMain.handle("workspace:openExternal", (_event, { id, file }) => shell.openPath(workspaceFilePath(host.cwdOf(id), file)));
  ipcMain.handle("workspace:setModel", (_event, { id, provider, modelId }) => host.setModel(id, provider, modelId));
  ipcMain.handle("workspace:setThinking", (_event, { id, level }) => host.setThinking(id, level));
  ipcMain.handle("workspace:thinkingLevels", (_event, id) => host.thinkingLevels(id));
  ipcMain.handle("workspace:prompt", (_event, { id, text, images }) => host.prompt(id, text, images));
  ipcMain.handle("workspace:steer", (_event, { id, text, images }) => host.steer(id, text, images));
  ipcMain.handle("workspace:follow", (_event, { id, text, images }) => host.follow(id, text, images));
  ipcMain.handle("workspace:abort", (_event, id) => host.abort(id));
  ipcMain.handle("workspace:sessions", (_event, id) => host.sessions(id));
  ipcMain.handle("workspace:session-delete", (_event, { id, path: filePath }) => host.deleteSession(id, filePath));
  ipcMain.handle("session:title", (_event, { id, title }) => host.setSessionTitle(id, title));
  ipcMain.handle("workspace:forkMessages", (_event, id) => host.forkMessages(id));
  ipcMain.handle("workspace:stats", (_event, { id }) => host.stats(id));
  ipcMain.handle("ui-state:get", () => loadUiState());
  ipcMain.handle("ui-state:set", (_event, patch) => saveUiState(patch || {}));
  ipcMain.handle("github:repo", (_event, { id }) => repoFromRemote(host.cwdOf(id)));
  ipcMain.handle("github:issue", (_event, { id, title, body }) => createIssue(host.cwdOf(id), String(title || ""), String(body || "")));
  ipcMain.handle("workspace:git-push", (_event, { id, message }) => commitAndPush(host.cwdOf(id), String(message || "update")));
  ipcMain.handle("app:update-check", async () => {
    if (!app.isPackaged) return { status: "dev", message: "开发模式不支持检查更新，请使用 npm run dist 打包后验证" };
    try {
      const result = await autoUpdater.checkForUpdates();
      const version = result?.updateInfo?.version;
      if (version && version !== app.getVersion()) return { status: "available", version };
      return { status: "latest", version: app.getVersion() };
    } catch (error) {
      return { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle("app:zoom", (_event, { delta }) => {
    if (!win || win.isDestroyed()) return false;
    if (delta === 0) {
      win.webContents.setZoomLevel(0);
      return true;
    }
    const next = Math.max(-4, Math.min(4, win.webContents.getZoomLevel() + delta));
    win.webContents.setZoomLevel(next);
    return true;
  });
  ipcMain.handle("bg:list", () => listCustomBackgrounds());
  ipcMain.handle("bg:add", async () => {
    const result = await dialog.showOpenDialog(win, {
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] }],
    });
    if (result.canceled || !result.filePaths.length) return [];
    mkdirSync(bgDir, { recursive: true });
    const added = [];
    for (const src of result.filePaths) {
      const ext = path.extname(src).toLowerCase();
      if (!BG_EXTS.has(ext)) continue;
      let name = path.basename(src);
      if (existsSync(path.join(bgDir, name))) name = `${path.basename(src, ext)}-${Date.now()}${ext}`;
      try {
        copyFileSync(src, path.join(bgDir, name));
        added.push({ id: `custom:${name}`, name: name.replace(/\.[^.]+$/, "") });
      } catch {}
    }
    return added;
  });
  ipcMain.handle("bg:data", (_event, { id }) => {
    if (typeof id !== "string" || !id.startsWith("custom:")) return "";
    const name = path.basename(id.slice("custom:".length));
    const file = path.join(bgDir, name);
    try {
      if (!existsSync(file)) return "";
      return `data:${bgMime(name)};base64,${readFileSync(file).toString("base64")}`;
    } catch {
      return "";
    }
  });
  ipcMain.handle("bg:delete", (_event, { id }) => {
    if (typeof id !== "string" || !id.startsWith("custom:")) return false;
    const name = path.basename(id.slice("custom:".length));
    try {
      rmSync(path.join(bgDir, name));
      return true;
    } catch {
      return false;
    }
  });

  // ---------- 扩展（Pi 插件包）----------
  const piCliPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "@earendil-works", "pi-coding-agent", "dist", "cli.js");

  function runPiCli(args, timeoutMs = 600000) {
    return new Promise((resolve) => {
      let out = "";
      let child;
      // pi CLI 需要 Node 22+（如 fs.globSync）；Electron 内置 Node 20 会加载即崩，
      // 因此与工作区 pi 进程一致：优先系统 node，找不到才回退 Electron（此时功能不可用的风险由回退提示承担）
      const nodePath = findNode();
      const useSystemNode = nodePath !== process.execPath;
      try {
        child = spawn(nodePath, [piCliPath, ...args], {
          env: useSystemNode ? process.env : { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        resolve({ ok: false, error: error.message });
        return;
      }
      child.stdout.on("data", (c) => { out += c; });
      child.stderr.on("data", (c) => { out += c; });
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        resolve({ ok: false, error: "操作超时（10 分钟），请检查网络后重试", output: out.slice(-2000) });
      }, timeoutMs);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ ok: code === 0, output: out.slice(-2000).trim(), error: code === 0 ? undefined : out.slice(-400).trim() || `退出码 ${code}` });
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        resolve({ ok: false, error: /ENOENT/i.test(error.message) ? "未检测到系统 Node.js，请安装 Node.js 22+ 后重试" : error.message });
      });
    });
  }

  let extCatalogCache = { at: 0, items: [] };

  function parseCatalog(html) {
    const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    const re = /data-package-name="([^"]+)"\s+data-package-search="([^"]*)"\s+data-package-types="([^"]*)"\s+data-package-downloads="(\d+)"\s+data-package-date="(\d+)"/g;
    const items = [];
    let m;
    while ((m = re.exec(html))) {
      items.push({
        name: decode(m[1]),
        description: decode(m[2]).replace(/\s+/g, " ").trim().slice(0, 220),
        types: m[3] ? m[3].split(/[\s,]+/).filter(Boolean) : [],
        downloads: Number(m[4]) || 0,
        updated: Number(m[5]) || 0,
      });
    }
    items.sort((a, b) => b.downloads - a.downloads);
    return items;
  }

  ipcMain.handle("ext:catalog", async () => {
    const now = Date.now();
    if (extCatalogCache.items.length && now - extCatalogCache.at < 3600000) {
      return { ok: true, items: extCatalogCache.items, cached: true };
    }
    try {
      const res = await net.fetch("https://pi.dev/packages", { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      const items = parseCatalog(html);
      if (!items.length) throw new Error("目录解析为空");
      extCatalogCache = { at: now, items };
      try { writeJson(path.join(desktopDir, "catalog.json"), { at: now, items }); } catch {}
      return { ok: true, items };
    } catch (error) {
      try {
        const snap = readJson(path.join(desktopDir, "catalog.json"), null);
        if (snap && Array.isArray(snap.items) && snap.items.length) {
          extCatalogCache = { at: now, items: snap.items };
          return { ok: true, items: snap.items, cached: true, stale: true };
        }
      } catch {}
      return { ok: false, error: `获取插件目录失败：${error.message}` };
    }
  });

  ipcMain.handle("ext:list", () => {
    const settings = readJson(path.join(agentDir, "settings.json"), {});
    return Array.isArray(settings.packages) ? settings.packages : [];
  });

  ipcMain.handle("ext:install", (_event, { source }) => {
    const src = String(source || "").trim();
    if (!src) return Promise.resolve({ ok: false, error: "缺少插件来源" });
    return runPiCli(["install", src]);
  });

  ipcMain.handle("ext:remove", (_event, { source }) => {
    const src = String(source || "").trim();
    if (!src) return Promise.resolve({ ok: false, error: "缺少插件来源" });
    return runPiCli(["remove", src]);
  });

  ipcMain.handle("workspace:reload", (_event, id) => host.reload(id));
  ipcMain.handle("history:clean", async () => {
    let removed = 0;
    let freed = 0;
    // 1. 运行中工作区全部切到全新会话（释放文件句柄 + 抹掉恢复记忆 + 清空界面）
    try { await host.clearAllHistory(); } catch {}
    // 2. 删除全部本地会话记录（无白名单——用户要求清除即全部清除）
    const sessionsRoot = path.join(agentDir, "sessions");
    if (existsSync(sessionsRoot)) {
      for (const dir of readdirSync(sessionsRoot)) {
        const full = path.join(sessionsRoot, dir);
        if (!statSync(full).isDirectory()) continue;
        for (const file of readdirSync(full)) {
          const fp = path.join(full, file);
          let st;
          try { st = statSync(fp); } catch { continue; }
          if (!st.isFile()) continue;
          freed += st.size;
          rmSync(fp, { force: true });
          removed++;
        }
        if (!readdirSync(full).length) rmdirSync(full);
      }
    }
    // 检查点快照
    const ckptRoot = path.join(desktopDir, "checkpoints");
    if (existsSync(ckptRoot)) {
      for (const dir of readdirSync(ckptRoot)) {
        const full = path.join(ckptRoot, dir);
        try { freed += statSync(full).size; } catch {}
        rmSync(full, { recursive: true, force: true });
        removed++;
      }
    }
    // 插件目录快照缓存
    const catalog = path.join(desktopDir, "catalog.json");
    if (existsSync(catalog)) {
      try { freed += statSync(catalog).size; } catch {}
      rmSync(catalog, { force: true });
      removed++;
    }
    return { ok: true, removed, kept: 0, freedMB: Math.round((freed / 1048576) * 10) / 10 };
  });
  ipcMain.handle("workspace:command", async (_event, { id, name, payload }) => {
    if (name === "import") {
      const picked = await dialog.showOpenDialog(win, {
        properties: ["openFile"],
        filters: [{ name: "Session", extensions: ["jsonl"] }],
      });
      if (picked.canceled || !picked.filePaths[0]) return { title: "导入", body: "已取消" };
      return host.command(id, "resume", { path: picked.filePaths[0] });
    }
    const result = await host.command(id, name, payload || {});
    if (result.copy) clipboard.writeText(result.body || "");
    if (result.reveal) shell.showItemInFolder(result.reveal);
    if (result.revealFile) shell.showItemInFolder(result.body);
    return result;
  });
  ipcMain.handle("ui:reply", (_event, { id, requestId, body }) => host.replyUi(id, requestId, body));
  ipcMain.handle("settings:providers", () => maskProviders());
  ipcMain.handle("settings:saveProvider", (_event, provider) => {
    const providers = saveProvider(provider);
    for (const workspace of host.snapshot().workspaces) host.markReload(workspace.id);
    return providers;
  });
  ipcMain.handle("settings:deleteProvider", (_event, id) => {
    const providers = deleteProvider(id);
    for (const workspace of host.snapshot().workspaces) host.markReload(workspace.id);
    return providers;
  });
  // 检查点：列表（去内容）与回滚
  ipcMain.handle("ckpt:list", (_event, id) => {
    try {
      const cwd = host.cwdOf(id);
      const turns = listTurns(storeDirFor(cwd));
      return {
        turns: turns.map((turn) => ({
          id: turn.id,
          ts: turn.ts,
          label: turn.label,
          files: (turn.files || []).map((file) => ({ rel: file.rel, skip: file.skip || null })),
          shell: (turn.shell || []).map((file) => file.rel),
        })).reverse(),
      };
    } catch (error) {
      return { turns: [], error: String(error?.message || error) };
    }
  });
  ipcMain.handle("ckpt:rollback", (_event, { id, turnId }) => {
    const cwd = host.cwdOf(id);
    return rollbackTo(storeDirFor(cwd), turnId);
  });
  ipcMain.handle("settings:test", (_event, id) => testProvider(id));
  ipcMain.handle("settings:import", async () => {
    const picked = await dialog.showOpenDialog(win, {
      properties: ["openFile"],
      filters: [{ name: "models.json", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const result = importModels(picked.filePaths[0]);
    for (const workspace of host.snapshot().workspaces) host.markReload(workspace.id);
    return result;
  });
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  host = new Host(broadcast, {
    onStatusChange: (id, from, to, workspace) => {
      if (win && !win.isDestroyed() && win.isFocused()) return;
      const name = workspace.sessionName || workspace.title || "工作区";
      if (to === "idle" && ["running", "compacting", "retrying"].includes(from)) {
        systemNotify(id, "任务完成 ✅", `${name} 的回答已生成完毕`);
      } else if (to === "error") {
        systemNotify(id, "任务出错 ❌", name);
      }
    },
  });
  registerIpc();
  syncGuardExtension();
  createWindow();
  setupAutoUpdate();
  await host.restore();
  // 恢复完成后兜底广播一次全量历史消息：若窗口加载晚于 boot 完成导致
  // pi:messages 事件丢失，这里补发，保证重启后能看到上次的对话记录
  setTimeout(() => {
    for (const workspace of host.snapshot().workspaces) {
      const count = (workspace.messages || []).length;
      logLine(`[restore-replay] ${workspace.cwd} messages=${count}`);
      if (count) host.replaceMessages(workspace.id, workspace.messages);
    }
  }, 800);
});

let quitting = false;

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  Promise.resolve(host?.shutdown()).finally(() => app.quit());
});
