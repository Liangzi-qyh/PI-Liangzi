import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BackgroundInfo, BuiltinCommand, CheckpointTurn, CommandResult, ContextUsageInfo, ExtCatalogItem, GithubState, ModelChoice, ProviderConfig, SessionInfo, SessionStatsInfo, UiRequest, Workspace } from "./global";
import { actionLabel, applyEvent, historyToChat, toolKind, type ChatMessage, type ToolCard } from "./messages";
import { Icon } from "./icons";
import { Markdown } from "./markdown";
import { highlightLines, lineCount } from "./highlight";

const statusText: Record<string, string> = {
  starting: "连接中",
  idle: "空闲",
  running: "生成中",
  compacting: "压缩中",
  retrying: "重试中",
  error: "出错",
};

const sourceText: Record<string, string> = {
  extension: "扩展",
  prompt: "提示模板",
  skill: "技能",
};

function fmtTokens(n?: number | null): string {
  if (n == null) return "-";
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

const apis = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];

const apiNames: Record<string, string> = {
  "openai-completions": "OpenAI 兼容",
  "openai-responses": "OpenAI Responses",
  "anthropic-messages": "Anthropic",
  "google-generative-ai": "Google",
};

const featuredCommands = ["new", "resume", "model", "thinking", "compact", "copy", "export", "trust", "reload", "settings"];

const starters = ["说明这个项目", "找出可能的错误", "列出接下来可以做的事"];

// 动态背景用：噪点纹理与遮罩渐变（与 styles.css 默认栈保持一致）
const BG_NOISE = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)' opacity='0.06'/%3E%3C/svg%3E\")";
const BG_VEIL = "linear-gradient(rgba(250, 251, 253, var(--veil, 0.12)) 0%, rgba(240, 243, 248, min(1, calc(var(--veil, 0.12) * 1.2))) 100%)";

function BgThumb({ id }: { id: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let cancelled = false;
    window.pi.bgData(id).then((data) => {
      if (!cancelled && data) setUrl(data);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [id]);
  return <span className="bg-preview" style={url ? { backgroundImage: `url("${url}")` } : undefined} />;
}

type FileEntry = { name: string; path: string; directory: boolean };
type GitChange = { path: string; code: string; kind: string };
type Attachment = { id: string; name: string; mime: string; path: string; dataUrl: string; size: number; image: boolean };

const gitMark: Record<string, string> = {
  modified: "M",
  added: "A",
  untracked: "U",
  deleted: "D",
  renamed: "R",
  conflict: "!",
};

const gitText: Record<string, string> = {
  modified: "已修改",
  added: "新文件",
  untracked: "未跟踪",
  deleted: "已删除",
  renamed: "重命名",
  conflict: "冲突",
};

function FileTree({
  workspaceId,
  dir,
  depth,
  listings,
  openDirs,
  selected,
  marks,
  onToggle,
  onOpen,
  onFileContext,
}: {
  workspaceId: string;
  dir: string;
  depth: number;
  listings: Record<string, FileEntry[]>;
  openDirs: Record<string, boolean>;
  selected: string;
  marks: Record<string, string>;
  onToggle: (path: string) => void;
  onOpen: (path: string) => void;
  onFileContext?: (path: string, x: number, y: number) => void;
}) {
  const entries = listings[`${workspaceId}::${dir}`] || [];
  return (
    <>
      {entries.map((entry) => {
        const opened = Boolean(openDirs[`${workspaceId}::${entry.path}`]);
        return (
          <div key={entry.path}>
            <button
              className={selected === entry.path ? "file-row selected" : "file-row"}
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => (entry.directory ? onToggle(entry.path) : onOpen(entry.path))}
              onContextMenu={(event) => {
                if (entry.directory) return;
                event.preventDefault();
                event.stopPropagation();
                onFileContext?.(entry.path, event.clientX, event.clientY);
              }}
            >
              {entry.directory
                ? <Icon name="chevron-right" size={10} className={opened ? "ic-caret open" : "ic-caret"} />
                : <Icon name="file" size={12} className="ic-file" />}
              <span>{entry.name}</span>
              {marks[entry.path] ? <em className={`git ${marks[entry.path]}`}>{gitMark[marks[entry.path]]}</em> : null}
            </button>
            {entry.directory && opened ? (
              <FileTree workspaceId={workspaceId} dir={entry.path} depth={depth + 1} listings={listings} openDirs={openDirs} selected={selected} marks={marks} onToggle={onToggle} onOpen={onOpen} />
            ) : null}
          </div>
        );
      })}
    </>
  );
}

type ViewerMode = "read" | "edit" | "diff";
type Viewer = { id: string; path: string; text: string; saved: string; binary: boolean; truncated: boolean; mode: ViewerMode; diff: string };
type CtxItem = { label?: string; separator?: boolean; action?: () => void; danger?: boolean };

const TOOL_ICONS: Record<string, string> = { read: "file-text", edit: "pencil", bash: "terminal", search: "search", web: "external-link", other: "cpu" };

function ToolRow({ tool }: { tool: ToolCard }) {
  const [expanded, setExpanded] = useState(false);
  const kind = toolKind(tool);
  const long = tool.output.length > 400 || tool.output.split("\n").length > 10;
  return (
    <details key={tool.id} className={tool.error ? "tool error" : "tool"} open={tool.running || undefined}>
      <summary>
        <Icon name={TOOL_ICONS[kind] || "cpu"} size={12} className="tool-ic" />
        <span className="tool-label">{actionLabel(tool)}</span>
        {tool.running ? <Icon name="refresh" size={12} className="spin tool-status" /> : tool.error ? <Icon name="x" size={12} className="tool-status bad" /> : <Icon name="check" size={12} className="tool-status ok" />}
      </summary>
      {tool.output ? <pre className={long && !expanded ? "tool-clamp" : ""}>{tool.output}</pre> : null}
      {tool.output && long ? (
        <button className="tool-more" onClick={(event) => { event.preventDefault(); setExpanded((current) => !current); }}>
          {expanded ? "收起输出" : "展开全部输出"}
        </button>
      ) : null}
    </details>
  );
}

function highlightMatch(text: string, query: string): ReactNode {
  const q = query.trim().toLowerCase();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q);
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

function modelValue(model: ModelChoice): string {
  return JSON.stringify([model.provider, model.id]);
}

const emptyModel = () => ({ id: "", name: "", contextWindow: 128000, maxTokens: 8192, reasoning: false, image: false });

export function App() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [commands, setCommands] = useState<BuiltinCommand[]>([]);
  const [chats, setChats] = useState<Record<string, ChatMessage[]>>({});
  const [activeId, setActiveId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [palette, setPalette] = useState(false);
  const [moreCommands, setMoreCommands] = useState(false);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [tests, setTests] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState(false);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<CommandResult | null>(null);
  const [hotkeys, setHotkeys] = useState(false);
  const [menu, setMenu] = useState("");
  const [maximized, setMaximized] = useState(false);
  const [listings, setListings] = useState<Record<string, FileEntry[]>>({});
  const [openDirs, setOpenDirs] = useState<Record<string, boolean>>({});
  const [fileView, setFileView] = useState<Viewer | null>(null);
  const fileViewRef = useRef(fileView);
  fileViewRef.current = fileView;
  const [fileError, setFileError] = useState("");
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; items: CtxItem[] } | null>(null);
  const [settingsTab, setSettingsTab] = useState<"providers" | "appearance" | "account" | "extensions" | "about">("providers");
  const [extCatalog, setExtCatalog] = useState<ExtCatalogItem[]>([]);
  const [extQuery, setExtQuery] = useState("");
  const [extInstalled, setExtInstalled] = useState<string[]>([]);
  const [extBusy, setExtBusy] = useState("");
  const [extLoading, setExtLoading] = useState(false);
  const [extError, setExtError] = useState("");
  const [github, setGithub] = useState<GithubState | null>(null);
  const [ghClientId, setGhClientId] = useState("");
  const [ghSecret, setGhSecret] = useState("");
  const [ghBusy, setGhBusy] = useState(false);
  const [attachments, setAttachments] = useState<Record<string, Attachment[]>>({});
  const [dragOver, setDragOver] = useState(false);
  const [usage, setUsage] = useState<{ stats: SessionStatsInfo | null; contextUsage: ContextUsageInfo | null } | null>(null);
  const [sessionSheet, setSessionSheet] = useState(false);
  const [sessionList, setSessionList] = useState<SessionInfo[]>([]);
  const [sessionQuery, setSessionQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(80);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [highlightKey, setHighlightKey] = useState("");
  const findInputRef = useRef<HTMLInputElement>(null);
  const [sessionTarget, setSessionTarget] = useState("");
  const [ckptSheetId, setCkptSheetId] = useState("");
  const [ckptTurns, setCkptTurns] = useState<CheckpointTurn[]>([]);
  const [cleanSheet, setCleanSheet] = useState(false);
  const [cleanBusy, setCleanBusy] = useState(false);
  const [ckptConfirm, setCkptConfirm] = useState("");
  const [ckptBusy, setCkptBusy] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [onboardStep, setOnboardStep] = useState<0 | 1 | 2 | 3>(0);
  const [ghAction, setGhAction] = useState<"" | "issue" | "push">("");
  const [ghIssueTitle, setGhIssueTitle] = useState("");
  const [ghIssueBody, setGhIssueBody] = useState("");
  const [ghCommitMsg, setGhCommitMsg] = useState("");
  const [ghActionBusy, setGhActionBusy] = useState(false);
  const veilLoadedRef = useRef(false);
  const [bgSheet, setBgSheet] = useState(false);
  const [backgrounds, setBackgrounds] = useState<BackgroundInfo[]>([]);
  const [bgId, setBgId] = useState("default");
  const [bgUrl, setBgUrl] = useState("");
  const [bgBusy, setBgBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [gitState, setGitState] = useState<{ id: string; repo: boolean; changes: GitChange[] }>({ id: "", repo: false, changes: [] });
  const [pending, setPending] = useState<BuiltinCommand | null>(null);
  const [pendingText, setPendingText] = useState("");
  const [pendingSecret, setPendingSecret] = useState("");
  const [choices, setChoices] = useState<Array<{ id: string; label: string; payload: Record<string, unknown> }>>([]);
  const [dialog, setDialog] = useState<{ workspaceId: string; request: UiRequest } | null>(null);
  const [dialogText, setDialogText] = useState("");
  const [bgVeil, setBgVeil] = useState(100);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [form, setForm] = useState({ id: "", name: "", api: apis[0], baseUrl: "", apiKey: "", clearApiKey: false, models: [emptyModel()] });
  const transcriptRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const active = workspaces.find((workspace) => workspace.id === activeId) || null;
  const draft = drafts[activeId] || "";
  const activeAttachments = attachments[activeId] || [];
  const busy = active ? ["running", "compacting", "retrying"].includes(active.status) : false;

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [ctxMenu]);

  useEffect(() => {
    const applyWorkspace = (workspace: Workspace) => {
      setWorkspaces((current) => {
        const index = current.findIndex((item) => item.id === workspace.id);
        if (index === -1) return [...current, workspace];
        const next = current.slice();
        next[index] = { ...next[index], ...workspace };
        return next;
      });
      if (workspace.messages) setChats((current) => ({ ...current, [workspace.id]: historyToChat(workspace.messages as never[]) }));
    };
    window.pi.get().then((snapshot) => {
      setCommands(snapshot.commands);
      setWorkspaces(snapshot.workspaces);
      setActiveId((current) => current || snapshot.workspaces[0]?.id || "");
      const seeded: Record<string, ChatMessage[]> = {};
      for (const workspace of snapshot.workspaces) {
        seeded[workspace.id] = historyToChat((workspace.messages || []) as never[]);
        console.log(`[seed] ${workspace.cwd} messages=${(workspace.messages || []).length}`);
      }
      setChats(seeded);
    }).catch((error) => setNotice(String(error)));
    // 兑底：若首次 get 时工作区还在恢复中（boot 未完成），延后补拉一次。
    // 仅在该工作区当前无消息时填充，不会覆盖正在进行的会话。
    const backstop = setTimeout(() => {
      window.pi.get().then((snapshot) => {
        setWorkspaces((current) => {
          const map = new Map(current.map((workspace) => [workspace.id, workspace]));
          for (const workspace of snapshot.workspaces) map.set(workspace.id, { ...map.get(workspace.id), ...workspace });
          return [...map.values()];
        });
        for (const workspace of snapshot.workspaces) {
          const count = (workspace.messages || []).length;
          console.log(`[backstop] ${workspace.cwd} messages=${count}`);
          if (count) {
            setChats((current) => (current[workspace.id]?.length ? current : { ...current, [workspace.id]: historyToChat(workspace.messages as never[]) }));
          }
        }
      }).catch(() => {});
    }, 2500);
    const stops = [
      window.pi.onWorkspace(applyWorkspace),
      window.pi.onMessages(({ id, messages }) => {
        console.log(`[pi:messages] ${id} count=${messages?.length || 0}`);
        setChats((current) => ({ ...current, [id]: historyToChat(messages) }));
      }),
      window.pi.onEvent(({ id, event }) => setChats((current) => ({ ...current, [id]: applyEvent(current[id] || [], event) }))),
      window.pi.onClosed(({ id }) => {
        setWorkspaces((current) => {
          const next = current.filter((workspace) => workspace.id !== id);
          setActiveId((currentId) => (currentId === id ? next[0]?.id || "" : currentId));
          return next;
        });
      }),
      window.pi.onNotice(({ text }) => setNotice(text)),
      window.pi.onEditor(({ id, text }) => setDrafts((current) => ({ ...current, [id]: text }))),
      window.pi.onDialog(({ id, request }) => {
        setDialog({ workspaceId: id, request });
        setDialogText(request.prefill || "");
      }),
    ];
    return () => {
      clearTimeout(backstop);
      stops.forEach((stop) => stop());
    };
  }, []);

  useEffect(() => {
    const node = transcriptRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [chats, activeId]);

  useEffect(() => window.pi.onWindowState(({ maximized: next }) => {
    setMaximized(next);
  }), []);

  useEffect(() => {
    window.pi.githubState().then(setGithub).catch(() => {});
    return window.pi.onGithubState((state) => setGithub(state));
  }, []);

  useEffect(() => window.pi.onFocusWorkspace(({ id }) => setActiveId(id)), []);

  // 切换工作区/会话后重置窗口化渲染计数，避免大对话首屏卡顿
  useEffect(() => {
    setVisibleCount(80);
    setFindOpen(false);
    setFindQuery("");
  }, [activeId]);

  useEffect(() => {
    window.pi.getUiState().then((state) => {
      if (typeof state.veil === "number") setBgVeil(state.veil);
      if (!state.onboarded) setOnboardStep(1);
      if (typeof state.background === "string" && state.background !== "default") void applyBackground(state.background);
    }).catch(() => {}).finally(() => { veilLoadedRef.current = true; });
  }, []);

  async function applyBackground(id: string) {
    setBgId(id);
    void window.pi.setUiState({ background: id });
    if (id.startsWith("custom:")) {
      const data = await window.pi.bgData(id);
      if (data) {
        setBgUrl(data);
      } else {
        setBgId("default");
        setBgUrl("");
        void window.pi.setUiState({ background: "default" });
      }
    } else {
      setBgUrl("");
    }
  }

  function openBgSheet() {
    window.pi.bgList().then(setBackgrounds).catch(() => {});
    setBgSheet(true);
  }

  async function addBackgrounds() {
    setBgBusy(true);
    try {
      const added = await window.pi.bgAdd();
      if (added.length) setBackgrounds((current) => [...current, ...added]);
    } finally {
      setBgBusy(false);
    }
  }

  async function deleteBackground(id: string) {
    const ok = await window.pi.bgDelete(id);
    if (!ok) return;
    setBackgrounds((current) => current.filter((item) => item.id !== id));
    if (bgId === id) await applyBackground("default");
  }

  const bgStyle = useMemo(() => {
    if (bgId === "none") return { background: `${BG_NOISE}, ${BG_VEIL}, linear-gradient(180deg, #e9edf4 0%, #d7dde7 100%)` };
    if (bgId.startsWith("custom:") && bgUrl) return { background: `${BG_NOISE}, ${BG_VEIL}, url("${bgUrl}") center / cover no-repeat` };
    return {};
  }, [bgId, bgUrl]);

  useEffect(() => {
    if (!veilLoadedRef.current) return;
    const timer = setTimeout(() => { void window.pi.setUiState({ veil: bgVeil }); }, 300);
    return () => clearTimeout(timer);
  }, [bgVeil]);

  function markOnboarded() {
    void window.pi.setUiState({ onboarded: true });
    setOnboardStep(0);
  }

  async function openRepoHome() {
    if (!active) return;
    const repo = await window.pi.githubRepo(active.id);
    if (repo) void window.pi.openUrl(`https://github.com/${repo.owner}/${repo.repo}`);
    else setNotice("当前工作区没有 GitHub 远程仓库（origin）");
  }

  async function submitIssue() {
    if (!active) return;
    setGhActionBusy(true);
    try {
      const result = await window.pi.githubIssue(active.id, ghIssueTitle, ghIssueBody);
      if (result.ok) {
        setNotice(`Issue #${result.number} 已创建`);
        if (result.url) void window.pi.openUrl(result.url);
        setGhAction("");
      } else setNotice(result.error || "创建失败");
    } finally {
      setGhActionBusy(false);
    }
  }

  async function submitPush() {
    if (!active) return;
    setGhActionBusy(true);
    try {
      const result = await window.pi.gitPush(active.id, ghCommitMsg);
      if (result.ok) {
        setNotice("已提交并推送 ✅");
        setGhAction("");
      } else {
        setResult({ title: "git push 失败", body: result.error || "未知错误" });
      }
    } finally {
      setGhActionBusy(false);
    }
  }

  useEffect(() => {
    if (!activeId) {
      setUsage(null);
      return;
    }
    let cancelled = false;
    const load = () => window.pi.sessionStats(activeId).then((data) => { if (!cancelled) setUsage(data); }).catch(() => {});
    load();
    const timer = setInterval(load, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeId, busy]);

  async function ghLogin() {
    setGhBusy(true);
    try {
      const res = await window.pi.githubLogin();
      if (!res.ok) setNotice(res.error || "登录失败");
      setGithub(await window.pi.githubState());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setGhBusy(false);
    }
  }

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    window.pi.listFiles(activeId, "").then((entries) => {
      if (cancelled) return;
      setListings((current) => ({ ...current, [`${activeId}::`]: entries }));
    }).catch((error) => {
      if (!cancelled) setFileError(error instanceof Error ? error.message : String(error));
    });
    return () => { cancelled = true; };
  }, [activeId]);

  useEffect(() => {
    if (!activeId) return;
    void refreshGit(activeId);
    const timer = setInterval(() => { void refreshGit(activeId); }, 3000);
    return () => clearInterval(timer);
  }, [activeId]);

  useEffect(() => {
    document.body.classList.toggle("maximized", maximized);
    return () => document.body.classList.remove("maximized");
  }, [maximized]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest(".menubar")) setMenu("");
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette(true);
        setQuery("");
        setMenu("");
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveFile();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o") {
        event.preventDefault();
        setMenu("");
        openFolder();
      } else if ((event.ctrlKey || event.metaKey) && event.key === ",") {
        event.preventDefault();
        void openSettings();
      } else if ((event.ctrlKey || event.metaKey) && (event.key === "=" || event.key === "+")) {
        event.preventDefault();
        void window.pi.appZoom(0.5);
      } else if ((event.ctrlKey || event.metaKey) && event.key === "-") {
        event.preventDefault();
        void window.pi.appZoom(-0.5);
      } else if ((event.ctrlKey || event.metaKey) && event.key === "0") {
        event.preventDefault();
        void window.pi.appZoom(0);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFindOpen(true);
        setTimeout(() => findInputRef.current?.focus(), 30);
      } else if (event.key === "Escape") {
        if (palette || pending || hotkeys || menu) {
          setPalette(false);
          setPending(null);
          setHotkeys(false);
          setMenu("");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [palette, pending, hotkeys, menu]);

  const paletteItems = useMemo(() => {
    const dynamic = (active?.commands || []).map((command) => ({
      name: command.name,
      group: sourceText[command.source || ""] || "工作区",
      input: "dynamic",
      summary: command.summary,
    }));
    const dynamicNames = new Set(dynamic.map((command) => command.name));
    const all = [...commands.filter((command) => !dynamicNames.has(command.name)), ...dynamic];
    const needle = query.trim().toLowerCase().replace(/^\//, "");
    const matched = needle ? all.filter((command) => `${command.name} ${command.summary} ${command.group}`.toLowerCase().includes(needle)) : all;
    if (needle || moreCommands) return matched;
    const picked = featuredCommands.map((name) => matched.find((command) => command.name === name)).filter((command) => command !== undefined);
    const extra = dynamic.filter((command) => !featuredCommands.includes(command.name));
    return [...picked, ...extra];
  }, [commands, active, query, moreCommands]);

  async function toggleDir(dirPath: string) {
    if (!active) return;
    const key = `${active.id}::${dirPath}`;
    if (openDirs[key]) {
      setOpenDirs((current) => ({ ...current, [key]: false }));
      return;
    }
    setOpenDirs((current) => ({ ...current, [key]: true }));
    if (listings[key]) return;
    try {
      const entries = await window.pi.listFiles(active.id, dirPath);
      setListings((current) => ({ ...current, [key]: entries }));
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  function leaveFile() {
    const current = fileViewRef.current;
    if (current && current.mode === "edit" && !current.binary && !current.truncated && current.text !== current.saved) {
      return window.confirm("这个文件还有未保存的修改，确定离开吗？");
    }
    return true;
  }

  async function openDiff(filePath: string) {
    if (!active) return;
    const current = fileViewRef.current;
    if (current && current.id === active.id && current.path === filePath && current.mode === "diff") return;
    if (!leaveFile()) return;
    try {
      const diff = await window.pi.gitDiff(active.id, filePath);
      setFileView((view) => view && view.id === active.id && view.path === filePath
        ? { ...view, mode: "diff", diff }
        : { id: active.id, path: filePath, text: "", saved: "", binary: false, truncated: false, mode: "diff", diff });
      setFileError("");
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  async function saveFile() {
    const current = fileViewRef.current;
    if (!current || current.binary || current.truncated || current.text === current.saved) return;
    try {
      await window.pi.writeFile(current.id, current.path, current.text);
      setFileView((view) => view && view.id === current.id && view.path === current.path ? { ...view, saved: current.text } : view);
      setNotice("已保存");
      void refreshGit(current.id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function openFile(filePath: string, mode: ViewerMode = "read") {
    if (!active) return;
    const current = fileViewRef.current;
    if (current && current.id === active.id && current.path === filePath && current.mode !== "diff") {
      setFileView((view) => view && view.mode !== mode && mode !== "read" ? { ...view, mode } : view);
      return;
    }
    if (!leaveFile()) return;
    try {
      const result = await window.pi.readFile(active.id, filePath);
      const finalMode: ViewerMode = result.binary || result.truncated ? "read" : mode;
      setFileView({ id: active.id, path: filePath, text: result.text, saved: result.text, binary: result.binary, truncated: result.truncated, mode: finalMode, diff: "" });
      setFileError("");
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  async function refreshGit(id: string) {
    try {
      const result = await window.pi.gitChanges(id);
      setGitState({ id, repo: result.repo, changes: result.changes });
    } catch {
      setGitState({ id, repo: false, changes: [] });
    }
  }

  async function openFolder() {
    try {
      const workspace = await window.pi.pickFolder();
      if (!workspace) return;
      setActiveId(workspace.id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  function readAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
      reader.readAsDataURL(file);
    });
  }

  async function addFiles(files: FileList | File[]) {
    if (!activeId) return;
    const added: Attachment[] = [];
    for (const file of Array.from(files)) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const path = window.pi.filePathForFile(file);
      if (/^image\//i.test(file.type)) {
        if (file.size > 8 * 1024 * 1024) {
          setNotice(`「${file.name}」超过 8MB，已跳过`);
          continue;
        }
        try {
          const dataUrl = await readAsDataUrl(file);
          added.push({ id, name: file.name || "截图", mime: file.type || "image/png", path, dataUrl, size: file.size, image: true });
        } catch (error) {
          setNotice(error instanceof Error ? error.message : String(error));
        }
      } else if (path) {
        added.push({ id, name: file.name, mime: file.type || "application/octet-stream", path, dataUrl: "", size: file.size, image: false });
      } else {
        setNotice("非图片文件需要从磁盘拖入或选择（粘贴只支持图片）");
      }
    }
    if (added.length) setAttachments((current) => ({ ...current, [activeId]: [...(current[activeId] || []), ...added] }));
  }

  function removeAttachment(id: string) {
    if (!activeId) return;
    setAttachments((current) => ({ ...current, [activeId]: (current[activeId] || []).filter((item) => item.id !== id) }));
  }

  function setDraft(text: string) {
    if (!activeId) return;
    setDrafts((current) => ({ ...current, [activeId]: text }));
  }

  async function send(kind: "prompt" | "steer" | "follow", text = draft) {
    if (!active) return;
    const atts = attachments[active.id] || [];
    const trimmed = text.trim();
    if (!trimmed && !atts.length) return;
    // 首条提问自动生成会话标题（仅在无标题时，不弹窗不打扰）
    if (kind === "prompt" && !active.sessionName && trimmed) void window.pi.sessionTitle(active.id, trimmed).catch(() => {});
    const images = atts.filter((item) => item.image).map((item) => ({ type: "image" as const, data: item.dataUrl.split(",")[1] || "", mimeType: item.mime }));
    const fileNotes = atts.filter((item) => !item.image && item.path).map((item) => `[附件文件：${item.path}]`);
    const fullText = [...fileNotes, trimmed].filter(Boolean).join("\n") || (images.length ? "请查看这些图片。" : "");
    const shownText = [...fileNotes, trimmed].filter(Boolean).join("\n");
    const shownImages = images.map((img) => ({ data: img.data, mimeType: img.mimeType }));
    setDraft("");
    setAttachments((current) => ({ ...current, [active.id]: [] }));
    setChats((current) => ({
      ...current,
      [active.id]: [...(current[active.id] || []), { key: `local-${Date.now()}`, role: "user", text: shownText, thinking: "", tools: [], ...(shownImages.length ? { images: shownImages } : {}) }],
    }));
    try {
      if (kind === "steer") await window.pi.steer(active.id, fullText, images);
      else if (kind === "follow") await window.pi.follow(active.id, fullText, images);
      else await window.pi.prompt(active.id, fullText, images);
    } catch (error) {
      setDraft(text);
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function openSessions(workspaceId = activeId) {
    const id = workspaceId || activeId;
    if (!id) return;
    try {
      setSessionList(await window.pi.sessions(id));
      setSessionTarget(id);
      setSessionSheet(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function resumeSession(item: SessionInfo) {
    if (!sessionTarget) return;
    try {
      await window.pi.command(sessionTarget, "resume", { path: item.path });
      setSessionList(await window.pi.sessions(sessionTarget));
      setVisibleCount(80);
      setNotice(`已切换到 ${item.title || item.name.replace(/\.jsonl$/, "")}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function runCleanHistory() {
    setCleanBusy(true);
    try {
      const res = await window.pi.historyClean();
      if (res.ok) {
        setNotice(`已清除 ${res.removed} 项历史（保留 ${res.kept} 个活跃会话记录），释放 ${res.freedMB} MB`);
        setCleanSheet(false);
      } else {
        setNotice("清除失败");
      }
    } catch (error) {
      setNotice(`清除失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setCleanBusy(false);
    }
  }

  async function openCheckpoints(workspaceId = activeId) {
    const id = workspaceId || activeId;
    if (!id) return;
    setCkptConfirm("");
    setCkptSheetId(id);
    try {
      const data = await window.pi.ckptList(id);
      setCkptTurns(data.turns || []);
      if (data.error) setNotice(`检查点读取失败：${data.error}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function rollbackCheckpoint(turnId: string) {
    if (!ckptSheetId || ckptBusy) return;
    setCkptBusy(true);
    try {
      const result = await window.pi.ckptRollback(ckptSheetId, turnId);
      const parts = [
        result.restored.length ? `恢复 ${result.restored.length} 个文件` : "",
        result.deleted.length ? `删除 ${result.deleted.length} 个新文件` : "",
        result.skipped.length ? `跳过 ${result.skipped.length} 个无法恢复的文件` : "",
      ].filter(Boolean);
      setNotice(`已回滚${parts.length ? "：" + parts.join("，") : "（工作区已是所选状态）"}${result.warnings.length ? `。注意：${result.warnings[0]}` : ""}`);
      setCkptConfirm("");
      const data = await window.pi.ckptList(ckptSheetId);
      setCkptTurns(data.turns || []);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setCkptBusy(false);
    }
  }

  async function forkFromUser(userIndex: number, text: string) {
    if (!active) return;
    try {
      const entries = await window.pi.forkMessages(active.id);
      const target = entries[userIndex];
      if (!target) {
        setNotice("找不到对应的会话条目");
        return;
      }
      await window.pi.command(active.id, "fork", { entryId: target.entryId });
      setDraft(text);
      setNotice("已从该消息分叉，输入框已填入原文，可编辑后回车发送");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function regenerateLast() {
    if (!active) return;
    try {
      const entries = await window.pi.forkMessages(active.id);
      const last = entries.at(-1);
      if (!last) {
        setNotice("没有可回退的提问");
        return;
      }
      await window.pi.command(active.id, "fork", { entryId: last.entryId });
      setDraft(last.text);
      setNotice("已回到上一条提问，回车即可重新生成");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function stop() {
    if (!active) return;
    try {
      const restored = await window.pi.abort(active.id);
      if (restored) setDraft(restored);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function changeModel(value: string) {
    if (!active || !value) return;
    const [provider, modelId] = JSON.parse(value) as [string, string];
    try {
      await window.pi.setModel(active.id, provider, modelId);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function changeThinking(level: string) {
    if (!active) return;
    try {
      await window.pi.setThinking(active.id, level);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function openSettings() {
    setSettings(true);
    setSettingsTab("providers");
    setFormError("");
    setProviders(await window.pi.providers());
  }

  async function chooseCommand(command: BuiltinCommand) {
    setPalette(false);
    setQuery("");
    if (!active && command.input !== "local-settings" && command.input !== "local-hotkeys") {
      setNotice("先打开一个工作区");
      return;
    }
    if (command.input === "local-settings") return openSettings();
    if (command.input === "local-hotkeys") return setHotkeys(true);
    if (command.input === "none" || command.input === "dynamic") {
      await runCommand(command.name, {});
      return;
    }
    setPending(command);
    setPendingText("");
    setPendingSecret("");
    setChoices([]);
    if (!active) return;
    try {
      if (command.input === "thinking") {
        const levels = await window.pi.thinkingLevels(active.id);
        setChoices(levels.map((level) => ({ id: level, label: level, payload: { level } })));
      } else if (command.input === "session") {
        const sessions = await window.pi.sessions(active.id);
        setChoices(sessions.map((session) => ({ id: session.path, label: session.name, payload: { path: session.path } })));
      } else if (command.input === "fork") {
        const messages = await window.pi.forkMessages(active.id);
        setChoices(messages.map((message) => ({ id: message.entryId, label: message.text || message.entryId, payload: { entryId: message.entryId } })));
      } else if (command.input === "model") {
        setChoices(active.availableModels.map((model) => ({
          id: modelValue(model),
          label: `${model.provider} / ${model.name}`,
          payload: { provider: model.provider, modelId: model.id },
        })));
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function runCommand(name: string, payload: Record<string, unknown>) {
    if (!active) return;
    try {
      const response = await window.pi.command(active.id, name, payload);
      setPending(null);
      if (response.restore) {
        setDraft(response.body || "");
        setNotice(response.title);
        return;
      }
      if (response.body) setResult(response);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function saveForm() {
    if (!form.id.trim()) { setFormError("厂家 ID 不能为空"); return; }
    if (form.baseUrl && !/^https?:\/\//i.test(form.baseUrl)) { setFormError("接口地址需要以 http(s):// 开头"); return; }
    setFormError("");
    try {
      const next = await window.pi.saveProvider({
        ...form,
        models: form.models.filter((model) => model.id.trim()).map((model) => ({
          id: model.id.trim(),
          name: model.name.trim() || model.id.trim(),
          contextWindow: Number(model.contextWindow) || undefined,
          maxTokens: Number(model.maxTokens) || undefined,
          reasoning: model.reasoning,
          input: model.image ? ["text", "image"] : ["text"],
        })),
      });
      setProviders(next);
      setNotice("已保存。空闲的工作区会重新连接并刷新模型列表。");
      setEditing(false);
      setForm({ id: "", name: "", api: apis[0], baseUrl: "", apiKey: "", clearApiKey: false, models: [emptyModel()] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function replyDialog(body: Record<string, unknown>) {
    if (!dialog) return;
    await window.pi.replyUi(dialog.workspaceId, dialog.request.id, body);
    setDialog(null);
  }

  const messages = active ? chats[active.id] || [] : [];
  // 窗口化渲染：只渲染最近 N 条，避免大对话（上千条）首屏卡死/白屏
  const shownMessages = messages.length > visibleCount ? messages.slice(messages.length - visibleCount) : messages;
  const findLower = findQuery.trim().toLowerCase();
  const findMatches = findLower ? messages.filter((item) => item.text.toLowerCase().includes(findLower) || item.tools.some((tool) => tool.output.toLowerCase().includes(findLower))) : [];
  function jumpToMessage(key: string) {
    setHighlightKey(key);
    document.querySelector(`[data-key="${key}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => setHighlightKey(""), 2200);
  }
  const changes = active && gitState.id === active.id ? gitState.changes : [];
  const marks = Object.fromEntries(changes.map((change) => [change.path, change.kind]));

  function chooseMenu(action?: () => void) {
    setMenu("");
    action?.();
  }

  function startResize(dir: string, event: React.MouseEvent) {
    if (maximized) return;
    event.preventDefault();
    window.pi.resizeStart(dir);
    const move = () => window.pi.resizeMove();
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      window.pi.resizeEnd();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  async function checkUpdates() {
    setNotice("正在检查更新…");
    try {
      const res = await window.pi.updateCheck();
      if (res.status === "available") setNotice(`发现新版本 v${res.version}，点击系统通知下载，完成后点击安装`);
      else if (res.status === "latest") setNotice(`已是最新版本（v${res.version ?? ""}）`);
      else if (res.status === "dev") setNotice(res.message || "开发模式不支持检查更新");
      else setNotice(`检查失败：${res.message || "未知错误"}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  function formatDownloads(count: number): string {
    return count >= 10000 ? `${(count / 10000).toFixed(1)} 万` : String(count);
  }

  async function loadExtensions() {
    setExtLoading(true);
    setExtError("");
    try {
      const [catalog, installed] = await Promise.all([window.pi.extCatalog(), window.pi.extList()]);
      setExtCatalog(catalog.ok && catalog.items ? catalog.items : []);
      setExtError(catalog.ok ? "" : catalog.error || "目录获取失败");
      setExtInstalled(installed);
    } catch (error) {
      setExtError(error instanceof Error ? error.message : String(error));
    } finally {
      setExtLoading(false);
    }
  }

  async function reloadAllWorkspaces() {
    for (const workspace of workspaces) {
      try { await window.pi.reload(workspace.id); } catch {}
    }
  }

  async function installExtension(source: string) {
    setExtBusy(source);
    try {
      const res = await window.pi.extInstall(source);
      if (res.ok) {
        setNotice(`插件 ${source.replace(/^npm:/, "")} 安装成功，已重新加载工作区`);
        setExtInstalled(await window.pi.extList());
        await reloadAllWorkspaces();
      } else {
        setNotice(`安装失败：${res.error || "未知错误"}`);
      }
    } finally {
      setExtBusy("");
    }
  }

  async function removeExtension(source: string) {
    if (!window.confirm(`确定移除插件 ${source.replace(/^npm:/, "")}？移除后需要重新加载工作区。`)) return;
    setExtBusy(source);
    try {
      const res = await window.pi.extRemove(source);
      if (res.ok) {
        setNotice(`插件 ${source.replace(/^npm:/, "")} 已移除`);
        setExtInstalled(await window.pi.extList());
        await reloadAllWorkspaces();
      } else {
        setNotice(`移除失败：${res.error || "未知错误"}`);
      }
    } finally {
      setExtBusy("");
    }
  }

  const menus: Array<{ id: string; label: string; items: Array<{ label: string; shortcut?: string; disabled?: boolean; separator?: boolean; action?: () => void }> }> = [
    {
      id: "file",
      label: "文件",
      items: [
        { label: "打开文件夹…", shortcut: "Ctrl+O", action: () => { void openFolder(); } },
        { label: "历史会话…", disabled: !active, action: () => { void openSessions(); } },
        { label: "检查点与回滚…", disabled: !active, action: () => { void openCheckpoints(); } },
        { separator: true, label: "" },
        { label: "导出当前对话…", disabled: !active, action: () => { void runCommand("export", {}); } },
        { label: "保存文件", shortcut: "Ctrl+S", disabled: !active, action: () => { void saveFile(); } },
        { label: "清除本地历史…", action: () => { setCleanSheet(true); } },
        { separator: true, label: "" },
        { label: "设置…", shortcut: "Ctrl+,", action: () => { void openSettings(); } },
        { label: "退出", action: () => { void window.pi.windowClose(); } },
      ],
    },
    {
      id: "edit",
      label: "编辑",
      items: [
        { label: "撤销", shortcut: "Ctrl+Z", action: () => { void window.pi.edit("undo"); } },
        { label: "重做", shortcut: "Ctrl+Y", action: () => { void window.pi.edit("redo"); } },
        { separator: true, label: "" },
        { label: "剪切", shortcut: "Ctrl+X", action: () => { void window.pi.edit("cut"); } },
        { label: "复制", shortcut: "Ctrl+C", action: () => { void window.pi.edit("copy"); } },
        { label: "粘贴", shortcut: "Ctrl+V", action: () => { void window.pi.edit("paste"); } },
        { label: "全选", shortcut: "Ctrl+A", action: () => { void window.pi.edit("selectAll"); } },
        { separator: true, label: "" },
        { label: "命令面板", shortcut: "Ctrl+K", action: () => { setPalette(true); setQuery(""); setMoreCommands(false); } },
      ],
    },
    {
      id: "session",
      label: "会话",
      items: [
        { label: "新会话", disabled: !active, action: () => { void runCommand("new", {}); } },
        { label: "历史会话…", disabled: !active, action: () => { void openSessions(); } },
        { label: "检查点与回滚…", disabled: !active, action: () => { void openCheckpoints(); } },
        { separator: true, label: "" },
        { label: "压缩上下文", disabled: !active, action: () => { void runCommand("compact", {}); } },
        { label: "会话信息", disabled: !active, action: () => { void runCommand("session", {}); } },
        { separator: true, label: "" },
        ...(active?.availableModels.length ? [
          ...(active.availableModels.map((model) => ({
            label: `${model.provider === active.provider && model.id === active.modelId ? "✓ " : ""}${model.name}`,
            action: () => { void changeModel(modelValue(model)); },
          }))),
          { separator: true, label: "" },
        ] : [{ label: "配置模型…", action: () => { void openSettings(); } }, { separator: true, label: "" }]),
        ...((active?.thinkingLevels || []).map((level) => ({
          label: `${active?.thinking === level ? "✓ " : ""}思考：${level}`,
          action: () => { void changeThinking(level); },
        }))),
        { separator: true, label: "" },
        { label: "重新连接", disabled: !active, action: () => { void runCommand("reload", {}); } },
        { label: "模型配置…", action: () => { void openSettings(); } },
      ],
    },
    {
      id: "view",
      label: "视图",
      items: [
        { label: "放大", shortcut: "Ctrl+=", action: () => { void window.pi.appZoom(0.5); } },
        { label: "缩小", shortcut: "Ctrl+-", action: () => { void window.pi.appZoom(-0.5); } },
        { label: "重置缩放", shortcut: "Ctrl+0", action: () => { void window.pi.appZoom(0); } },
        { separator: true, label: "" },
        { label: "管理背景…", action: () => { openBgSheet(); } },
      ],
    },
    {
      id: "window",
      label: "窗口",
      items: [
        ...workspaces.map((workspace) => ({
          label: `${workspace.id === activeId ? "✓ " : ""}${workspace.sessionName || workspace.title}`,
          action: () => setActiveId(workspace.id),
        })),
        ...(workspaces.length ? [{ separator: true, label: "" }] : []),
        { label: "最小化", action: () => { void window.pi.minimize(); } },
        { label: maximized ? "还原" : "最大化", action: () => { void window.pi.maximize(); } },
        { label: "关闭", action: () => { void window.pi.windowClose(); } },
      ],
    },
    {
      id: "account",
      label: "账号",
      items: github?.loggedIn && github.user ? [
        { label: `${github.user.name}（@${github.user.login}）`, disabled: true },
        { separator: true, label: "" },
        { label: "打开仓库主页", disabled: !active, action: () => { void openRepoHome(); } },
        { label: "创建 Issue…", disabled: !active, action: () => { setGhIssueTitle(""); setGhIssueBody(""); setGhAction("issue"); } },
        { label: "提交并推送全部更改…", disabled: !active, action: () => { setGhCommitMsg(""); setGhAction("push"); } },
        { separator: true, label: "" },
        { label: "退出登录", action: () => { void window.pi.githubLogout().then(setGithub); } },
      ] : [
        { label: github ? "登录 GitHub" : "加载中…", disabled: !github, action: () => { void ghLogin(); } },
      ],
    },
    {
      id: "bg",
      label: "背景",
      items: [],
    },
    {
      id: "help",
      label: "帮助",
      items: [
        { label: "检查更新…", action: () => { void checkUpdates(); } },
        { separator: true, label: "" },
        { label: "快捷键", action: () => setHotkeys(true) },
        { label: "反馈问题", action: () => { void window.pi.openUrl("https://github.com/Liangzi-qyh/PI-Liangzi/issues"); } },
        { label: "关于 PI-Liangzi", action: () => setResult({ title: "关于 PI-Liangzi", body: "PI-Liangzi 是 Pi 的桌面工作区。每个文件夹单独对话，模型来自同一份配置。" }) },
      ],
    },
  ];

  return (
    <div className="app" style={{ "--veil": bgVeil / 100, ...bgStyle } as unknown as React.CSSProperties}>
      <div className="menubar" onDoubleClick={(event) => { if ((event.target as HTMLElement).closest("button")) return; void window.pi.maximize(); }}>
        <strong><Icon name="terminal" size={15} className="ic-brand" /> PI-Liangzi</strong>
        {menus.map((entry) => (
          <div key={entry.id} className="menu-slot" onMouseEnter={() => { if (menu) setMenu(entry.id); }}>
            <button className={menu === entry.id ? "open" : ""} onClick={() => setMenu(menu === entry.id ? "" : entry.id)}>{entry.label}</button>
            {menu === entry.id ? (
              entry.id === "bg" ? (
                <div className="dropdown slider-dropdown">
                  <div className="slider-head"><span>背景白色遮罩</span><b>{bgVeil}%</b></div>
                  <input type="range" min={0} max={100} value={bgVeil} onChange={(event) => setBgVeil(Number(event.target.value))} aria-label="背景白色遮罩透明度" />
                  <div className="slider-scale"><span>全透（只看照片）</span><span>纯白</span></div>
                  <div className="sep" />
                  <button className="bg-manage" onClick={() => openBgSheet()}><Icon name="image" size={12} /> 管理背景…</button>
                </div>
              ) : (
              <div className="dropdown">
                {entry.items.map((item, index) => item.separator ? <div key={`s-${index}`} className="sep" /> : (
                  <button key={item.label + index} disabled={item.disabled} onClick={() => chooseMenu(item.action)}>
                    <span>{item.label}</span>
                    {item.shortcut ? <small>{item.shortcut}</small> : null}
                  </button>
                ))}
              </div>
              )
            ) : null}
          </div>
        ))}
        <div className="window-controls">
          <button aria-label="最小化" onClick={() => window.pi.minimize()}><Icon name="minus" size={15} /></button>
          <button aria-label={maximized ? "还原" : "最大化"} onClick={() => window.pi.maximize()}><Icon name={maximized ? "restore" : "maximize"} size={13} /></button>
          <button className="close" aria-label="关闭" onClick={() => window.pi.windowClose()}><Icon name="x" size={15} /></button>
        </div>
      </div>
      <aside className="rail">
        <div className="brand">
          <span>工作区</span>
          <button className="add" aria-label="打开文件夹" onClick={openFolder}><Icon name="folder-plus" size={14} /></button>
        </div>
        <div className="workspace-list">
          {workspaces.map((workspace) => {
            return (
              <div
                key={workspace.id}
                className={workspace.id === activeId ? "workspace active" : "workspace"}
                onClick={() => setActiveId(workspace.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setCtxMenu({
                    x: event.clientX,
                    y: event.clientY,
                    items: [
                      { label: "在资源管理器中显示", action: () => { void window.pi.reveal(workspace.id); } },
                      { label: "历史会话", action: () => { void openSessions(workspace.id); } },
                      { label: "检查点与回滚", action: () => { void openCheckpoints(workspace.id); } },
                      { separator: true },
                      { label: "关闭工作区", danger: true, action: () => { void window.pi.closeWorkspace(workspace.id); } },
                    ],
                  });
                }}
              >
                <span className={`dot ${workspace.status}`} />
                <Icon name="folder" size={15} className="ic-lead" />
                <span>
                  <b>{workspace.sessionName || workspace.title}</b>
                  <small>{[workspace.sessionName ? workspace.title : "", workspace.modelName || statusText[workspace.status]].filter(Boolean).join(" · ")}</small>
                </span>
                <button className="icon-close" aria-label="关闭工作区" onClick={(event) => { event.stopPropagation(); window.pi.closeWorkspace(workspace.id); }}><Icon name="x" size={12} /></button>
              </div>
            );
          })}
        </div>
        <div className="rail-account">
          {github && github.loggedIn && github.user ? (
            <button className="rail-user" onClick={() => { setSettingsTab("account"); setSettings(true); }} title="GitHub 账号">
              <img src={github.user.avatarUrl} alt="" referrerPolicy="no-referrer" />
              <span>
                <b>{github.user.name}</b>
                <small>@{github.user.login}</small>
              </span>
            </button>
          ) : github && github.flow ? (
            <div className="rail-user pending" title="等待浏览器授权">
              <span className="rail-avatar"><Icon name="refresh" size={13} className="spin" /></span>
              <span>
                <b>等待授权</b>
                <small>去浏览器点击同意</small>
              </span>
            </div>
          ) : (
            <button className="rail-user signin" onClick={() => { setSettingsTab("account"); setSettings(true); }} title="使用 GitHub 登录">
              <span className="rail-avatar"><Icon name="github" size={14} /></span>
              <span>
                <b>登录 GitHub</b>
                <small>网页授权 · 点一下同意</small>
              </span>
            </button>
          )}
        </div>
      </aside>
      <main>
        <header>
          <div className="path" title={active?.cwd || ""}>{active?.title || "未打开文件夹"}</div>
          {active ? (
            <>
              {active.availableModels.length === 0 ? (
                <button onClick={openSettings}><Icon name="settings" size={13} /> 配置模型</button>
              ) : (
                <span className="select-wrap">
                  <Icon name="cpu" size={13} className="ic-select" />
                  <select
                    aria-label="模型"
                    value={active.availableModels.some((model) => model.provider === active.provider && model.id === active.modelId) ? modelValue({ provider: active.provider, id: active.modelId, name: active.modelName }) : ""}
                    onChange={(event) => changeModel(event.target.value)}
                  >
                    {active.availableModels.map((model) => (
                      <option key={modelValue(model)} value={modelValue(model)}>{model.name}</option>
                    ))}
                  </select>
                </span>
              )}
              {(active.thinkingLevels || []).length ? (
                <span className="select-wrap">
                  <Icon name="lightbulb" size={13} className="ic-select" />
                  <select aria-label="思考程度" value={active.thinking || active.thinkingLevels[0]} onChange={(event) => changeThinking(event.target.value)}>
                    {active.thinkingLevels.map((level) => <option key={level} value={level}>{level}</option>)}
                  </select>
                </span>
              ) : null}
              <button onClick={() => { setPalette(true); setQuery(""); setMoreCommands(false); }}><Icon name="command" size={13} /> 命令</button>
              {github?.loggedIn ? (
                <button
                  onClick={(event) => {
                    if (!active) return;
                    event.preventDefault();
                    setCtxMenu({
                      x: event.clientX,
                      y: event.clientY + 8,
                      items: [
                        { label: "打开仓库主页", action: () => { void openRepoHome(); } },
                        { label: "创建 Issue", action: () => { setGhIssueTitle(""); setGhIssueBody(""); setGhAction("issue"); } },
                        { label: "提交并推送全部更改", action: () => { setGhCommitMsg(""); setGhAction("push"); } },
                      ],
                    });
                  }}
                ><Icon name="github" size={13} /> GitHub</button>
              ) : null}
            </>
          ) : null}
        </header>
        {active ? (
          <div className="stage">
          <div className="conversation">
            {active.error ? <div className="banner">{active.error}</div> : null}
            {fileView && fileView.id === active.id ? (
              <div className="viewer">
                <div className="viewer-bar">
                  <div className="crumbs" title={fileView.path}>
                    {fileView.path.split("/").map((part, index, all) => (
                      <span key={index} className={index === all.length - 1 ? "crumb last" : "crumb"}>{part}{index < all.length - 1 ? <i>›</i> : null}</span>
                    ))}
                  </div>
                  {fileView.mode === "edit" && fileView.text !== fileView.saved ? <em className="unsaved">未保存</em> : null}
                  {fileView.mode === "diff" ? <em className="mode-tag">改动对比</em> : null}
                  {fileView.mode === "diff" ? (
                    <button onClick={() => { void openFile(fileView.path, "read"); }}><Icon name="file-text" size={13} /> 查看文件</button>
                  ) : fileView.mode === "read" && !fileView.binary && !fileView.truncated ? (
                    <button onClick={() => setFileView((view) => view ? { ...view, mode: "edit" } : view)}><Icon name="pencil" size={13} /> 编辑</button>
                  ) : null}
                  {fileView.mode === "edit" ? (
                    <button className="primary" disabled={fileView.text === fileView.saved} onClick={() => { void saveFile(); }}><Icon name="save" size={13} /> 保存</button>
                  ) : null}
                  <button onClick={() => window.pi.openExternal(active.id, fileView.path)}><Icon name="external-link" size={13} /> 系统</button>
                  <button onClick={() => { if (leaveFile()) setFileView(null); }}><Icon name="arrow-left" size={13} /> 返回</button>
                </div>
                {fileView.mode === "diff" ? (
                  <div className="diff-view">
                    {fileView.diff ? fileView.diff.split("\n").map((line, index) => {
                      const cls = line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff") || line.startsWith("index ") ? "meta" : line.startsWith("@@") ? "hunk" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
                      return <div key={index} className={`diff-line ${cls}`}><span className="diff-no">{index + 1}</span><span className="diff-text">{line || " "}</span></div>;
                    }) : <p className="diff-empty">没有未暂存的改动内容（可能是新文件或改动已暂存）</p>}
                  </div>
                ) : fileView.binary ? (
                  <p>这是二进制文件，可以用系统程序打开。</p>
                ) : fileView.mode === "read" ? (
                  <div className="code-scroll">
                    <div className="v-gutter">{Array.from({ length: lineCount(fileView.text) }, (_, n) => <span key={n}>{n + 1}</span>)}</div>
                    <pre className="v-code"><code>{highlightLines(fileView.text, fileView.path).map((line, index) => <div key={index} className="v-line">{line.length ? line : " "}</div>)}</code></pre>
                  </div>
                ) : fileView.truncated ? (
                  <p>… 文件较长，这里不能直接改，请用系统程序修改。</p>
                ) : (
                  <div className="editor">
                    <div className="v-gutter" ref={gutterRef}>{Array.from({ length: lineCount(fileView.text) }, (_, n) => <span key={n}>{n + 1}</span>)}</div>
                    <textarea
                      ref={editorRef}
                      value={fileView.text}
                      spellCheck={false}
                      onScroll={(event) => { if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop; }}
                      onChange={(event) => setFileView((view) => view ? { ...view, text: event.target.value } : view)}
                    />
                  </div>
                )}
              </div>
            ) : (
            <div className="transcript" ref={transcriptRef}>
              {findOpen ? (
                <div className="findbar">
                  <Icon name="search" size={13} />
                  <input ref={findInputRef} autoFocus value={findQuery} onChange={(event) => setFindQuery(event.target.value)} placeholder="在当前对话中查找…" onKeyDown={(event) => { if (event.key === "Escape") setFindOpen(false); }} />
                  <span className="find-count">{findLower ? `${findMatches.length} 条匹配` : ""}</span>
                  <button onClick={() => { setFindOpen(false); setFindQuery(""); }}>✕</button>
                </div>
              ) : null}
              {findOpen && findLower && findMatches.length ? (
                <div className="find-results">
                  {findMatches.slice(-12).map((item) => (
                    <button key={item.key} onClick={() => jumpToMessage(item.key)}>{item.text.replace(/\s+/g, " ").slice(0, 90) || "（工具输出匹配）"}</button>
                  ))}
                </div>
              ) : null}
              {messages.length === 0 ? (
                <div className="empty">
                  <p><Icon name="sparkles" size={13} /> 从一件具体的事开始。</p>
                  <div className="starters">
                    {starters.map((text) => <button className="starter" key={text} onClick={() => send("prompt", text)}>{text}</button>)}
                  </div>
                </div>
              ) : null}
              {messages.length > shownMessages.length ? (
                <button className="load-earlier" onClick={() => setVisibleCount((count) => count + 200)}>
                  ↑ 加载更早的对话（还有 {messages.length - shownMessages.length} 条）
                </button>
              ) : null}
              {shownMessages.map((message, index) => {
                const streaming = busy && index === shownMessages.length - 1 && message.role === "assistant";
                const seconds = message.thinkingMs && message.thinkingMs >= 1000 ? Math.round(message.thinkingMs / 1000) : 0;
                return (
                  <article
                    key={message.key}
                    data-key={message.key}
                    className={`${message.role}${highlightKey === message.key ? " find-hit" : ""}`}
                    onContextMenu={(event) => {
                      if (!message.text) return;
                      event.preventDefault();
                      const full = messages.map((item) => item.text).filter(Boolean).join("\n\n");
                      const items: CtxItem[] = [
                        { label: message.role === "user" ? "复制这条消息" : "复制这条回复", action: () => { void window.pi.copyText(message.text); setNotice("已复制"); } },
                        { label: "复制整段对话", action: () => { void window.pi.copyText(full); setNotice("已复制整段对话"); } },
                      ];
                      if (message.role === "user") {
                        items.push({ label: "编辑并重发（放入输入框）", action: () => { setDraft(message.text); setNotice("已放入输入框，编辑后回车发送"); } });
                        const userIndex = shownMessages.slice(0, index + 1).filter((item) => item.role === "user").length - 1;
                        items.push({ label: "从此处分叉新会话", action: () => { void forkFromUser(userIndex, message.text); } });
                      }
                      if (message.role === "assistant" && index === messages.length - 1) {
                        items.push({ label: "重新生成（回到上一条提问）", action: () => { void regenerateLast(); } });
                      }
                      setCtxMenu({
                        x: event.clientX,
                        y: event.clientY,
                        items,
                      });
                    }}
                  >
                    {message.thinking && !message.text ? (
                      <details className="thinking" open>
                        <summary>思考</summary>
                        <pre>{message.thinking}{streaming ? <i className="caret" /> : null}</pre>
                      </details>
                    ) : null}
                    {message.thinking && message.text ? (
                      <details className="thinking">
                        <summary>{seconds ? `思考了 ${seconds} 秒` : "查看思考"}</summary>
                        <pre>{message.thinking}</pre>
                      </details>
                    ) : null}
                    {message.role === "user" && message.images?.length ? (
                      <div className="msg-images">
                        {message.images.map((img, imgIndex) => (
                          <img
                            key={imgIndex}
                            src={`data:${img.mimeType};base64,${img.data}`}
                            alt=""
                            onClick={() => setLightbox(`data:${img.mimeType};base64,${img.data}`)}
                          />
                        ))}
                      </div>
                    ) : null}
                    {message.role === "user" && message.text ? (
                      <div className="bubble">{message.text}</div>
                    ) : null}
                    {message.role === "assistant" && (message.text || (streaming && !message.thinking)) ? (
                      <div className="prose md-body">
                        {message.text ? <Markdown text={message.text} /> : null}
                        {streaming ? <i className="caret" /> : null}
                      </div>
                    ) : null}
                    {message.tools.map((tool) => (
                      <ToolRow key={`${tool.id}-${tool.running ? "run" : "done"}`} tool={tool} />
                    ))}
                  </article>
                );
              })}
              {busy && messages.at(-1)?.role !== "assistant" ? (
                <article className="assistant"><div className="prose"><i className="caret" /></div></article>
              ) : null}
            </div>
            )}
            {active.widget.length ? <pre className="widget">{active.widget.join("\n")}</pre> : null}
            <div
              className={`composer-wrap${dragOver ? " drag" : ""}`}
              onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(false);
                if (event.dataTransfer.files.length) void addFiles(event.dataTransfer.files);
              }}
            >
              <div className="composer">
                <div className="composer-meta">
                  <span className="usage-group">
                    {usage?.contextUsage && usage.contextUsage.percent != null ? (
                      <span
                        className={`ctx-meter ${usage.contextUsage.percent > 85 ? "hot" : usage.contextUsage.percent > 65 ? "warm" : ""}`}
                        title={`上下文约 ${fmtTokens(usage.contextUsage.tokens)} / ${fmtTokens(usage.contextUsage.contextWindow)} tokens${usage.contextUsage.percent > 85 ? "，建议 /compact 压缩" : ""}`}
                      >
                        <i className="ctx-bar"><b style={{ width: `${Math.min(100, usage.contextUsage.percent)}%` }} /></i>
                        <small>{Math.round(usage.contextUsage.percent)}%</small>
                      </span>
                    ) : null}
                    {usage?.stats?.tokens?.total ? (
                      <span
                        className="stats-chip"
                        title={`输入 ${fmtTokens(usage.stats.tokens.input)} · 输出 ${fmtTokens(usage.stats.tokens.output)} · 缓存读 ${fmtTokens(usage.stats.tokens.cacheRead)} · 消息 ${usage.stats.userMessages ?? "-"} 条 / 工具调用 ${usage.stats.toolCalls ?? "-"} 次`}
                      >
                        {fmtTokens(usage.stats.tokens.total)} tok{usage.stats.cost ? ` · $${usage.stats.cost.toFixed(2)}` : ""}
                      </span>
                    ) : null}
                  </span>
                  <span>{statusText[active.status] || active.status}</span>
                  {busy ? <button className="link" onClick={() => send("steer")}>现在改口</button> : null}
                  {busy ? <button className="link" onClick={() => send("follow")}>做完再说</button> : null}
                </div>
                {activeAttachments.length ? (
                  <div className="attach-row">
                    {activeAttachments.map((item) => (
                      <span className="attach-chip" key={item.id} title={item.path || item.name}>
                        {item.image ? <img src={item.dataUrl} alt="" /> : <Icon name="file-text" size={13} />}
                        <small>{item.name}</small>
                        <button aria-label="移除附件" onClick={() => removeAttachment(item.id)}><Icon name="x" size={11} /></button>
                      </span>
                    ))}
                    <small className="attach-hint">Enter 发送时一并附上</small>
                  </div>
                ) : null}
                <div className="field">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    style={{ display: "none" }}
                    onChange={(event) => {
                      if (event.target.files?.length) void addFiles(event.target.files);
                      event.target.value = "";
                    }}
                  />
                  <button className="attach" aria-label="添加附件" title="添加图片或文件" onClick={() => fileInputRef.current?.click()}><Icon name="paperclip" size={15} /></button>
                  <textarea
                    value={draft}
                    placeholder={busy ? "生成中。Enter 是现在改口。" : "输入任务，可粘贴截图或拖入图片/文件。行首按 / 或 Ctrl+K 打开命令。"}
                    onPaste={(event) => {
                      const files = event.clipboardData?.files;
                      if (files && files.length) {
                        event.preventDefault();
                        void addFiles(files);
                      }
                    }}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      event.currentTarget.focus();
                      setCtxMenu({
                        x: event.clientX,
                        y: event.clientY,
                        items: [
                          { label: "剪切", action: () => void window.pi.edit("cut") },
                          { label: "复制", action: () => void window.pi.edit("copy") },
                          { label: "粘贴", action: () => void window.pi.edit("paste") },
                          { separator: true, label: "" },
                          { label: "全选", action: () => void window.pi.edit("selectAll") },
                        ],
                      });
                    }}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "/" && !draft) {
                        event.preventDefault();
                        setPalette(true);
                        setQuery("");
                      } else if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        send(busy ? "steer" : "prompt");
                      }
                    }}
                  />
                  <button className={busy ? "send stop" : "send"} aria-label={busy ? "停止" : "发送"} onClick={() => (busy ? stop() : send("prompt"))}><Icon name={busy ? "square" : "arrow-up"} size={15} /></button>
                </div>
              </div>
            </div>
          </div>
          <aside className="files">
            <div className="files-title"><span><Icon name="git-branch" size={12} /> 更改</span><small>{gitState.id === active.id && gitState.repo ? changes.length : ""}</small></div>
            <div className="changes">
              {gitState.id === active.id && !gitState.repo ? <p>这个文件夹还不是 Git 仓库</p> : null}
              {gitState.id === active.id && gitState.repo && changes.length === 0 ? <p>没有未提交的修改</p> : null}
              {changes.map((change) => (
                <button key={`${change.kind}-${change.path}`} className="change-row" onClick={() => {
                  if (change.kind === "deleted") setFileError("这个文件已从工作区删除");
                  else void openDiff(change.path);
                }}>
                  <em className={`git ${change.kind}`}>{gitMark[change.kind] || "M"}</em>
                  <span title={change.path}>{change.path}</span>
                  <small>{gitText[change.kind] || "已修改"}</small>
                </button>
              ))}
            </div>
            <div className="files-title"><span><Icon name="folder" size={12} /> 目录</span></div>
            {fileError ? <p className="file-error">{fileError}</p> : null}
            <div className="files-scroll">
              <FileTree
                workspaceId={active.id}
                dir=""
                depth={0}
                listings={listings}
                openDirs={openDirs}
                selected={fileView?.id === active.id ? fileView.path : ""}
                marks={marks}
                onToggle={toggleDir}
                onOpen={openFile}
                onFileContext={(path, x, y) => {
                  setCtxMenu({
                    x,
                    y,
                    items: [
                      { label: "打开", action: () => { void openFile(path, "read"); } },
                      { label: "编辑", action: () => { void openFile(path, "edit"); } },
                      { label: "用系统程序打开", action: () => { if (active) void window.pi.openExternal(active.id, path); } },
                      { separator: true },
                      { label: "复制路径", action: () => { void window.pi.copyText(path); setNotice("路径已复制"); } },
                    ],
                  });
                }}
              />
            </div>
          </aside>
          </div>
        ) : (
          <section className="welcome">
            <div className="welcome-icon"><Icon name="folder-open" size={30} /></div>
            <h1>打开一个文件夹</h1>
            <p>每个文件夹是一个工作区，可以同时开着。模型来自同一份配置，每个工作区各自选择。</p>
            <button className="primary" onClick={openFolder}>打开文件夹</button>
          </section>
        )}
      </main>
      {maximized ? null : (
        <>
          <div className="resize n" onMouseDown={(event) => startResize("n", event)} />
          <div className="resize s" onMouseDown={(event) => startResize("s", event)} />
          <div className="resize e" onMouseDown={(event) => startResize("e", event)} />
          <div className="resize w" onMouseDown={(event) => startResize("w", event)} />
          <div className="resize ne" onMouseDown={(event) => startResize("ne", event)} />
          <div className="resize nw" onMouseDown={(event) => startResize("nw", event)} />
          <div className="resize se" onMouseDown={(event) => startResize("se", event)} />
          <div className="resize sw" onMouseDown={(event) => startResize("sw", event)} />
        </>
      )}
      {palette ? (
        <div className="overlay" onMouseDown={() => setPalette(false)}>
          <div className="sheet palette" onMouseDown={(event) => event.stopPropagation()}>
            <input
              autoFocus
              value={query}
              placeholder="搜索命令或注释"
              onChange={(event) => {
                setQuery(event.target.value);
                setPaletteIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setPaletteIndex((current) => Math.min(current + 1, Math.max(paletteItems.length - 1, 0)));
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setPaletteIndex((current) => Math.max(current - 1, 0));
                } else if (event.key === "Enter") {
                  const item = paletteItems[Math.min(paletteIndex, Math.max(paletteItems.length - 1, 0))];
                  if (item) {
                    event.preventDefault();
                    chooseCommand(item as BuiltinCommand);
                  }
                }
              }}
            />
            <div className="menu">
              {paletteItems.length === 0 ? <p className="palette-empty">没有匹配的命令</p> : null}
              {paletteItems.map((command, index) => (
                <button
                  key={`${command.group}-${command.name}`}
                  className={index === paletteIndex ? "active" : ""}
                  onMouseEnter={() => setPaletteIndex(index)}
                  onClick={() => chooseCommand(command as BuiltinCommand)}
                  ref={index === paletteIndex ? (el) => { el?.scrollIntoView({ block: "nearest" }); } : undefined}
                >
                  <b><Icon name="command" size={12} /> /{highlightMatch(command.name, query)}</b>
                  <span>{command.summary}</span>
                  <small>{command.group}</small>
                </button>
              ))}
            </div>
            {!query.trim() ? (
              <button className="more" onClick={() => setMoreCommands((current) => !current)}>{moreCommands ? "只看常用" : "更多命令"}</button>
            ) : null}
            <div className="palette-hints">
              <span><b>↑↓</b> 选择</span>
              <span><b>Enter</b> 执行</span>
              <span><b>Esc</b> 关闭</span>
            </div>
          </div>
        </div>
      ) : null}
      {pending ? (
        <div className="overlay" onMouseDown={() => setPending(null)}>
          <div className="sheet narrow" onMouseDown={(event) => event.stopPropagation()}>
            <h2>/{pending.name}</h2>
            <p>{pending.summary}</p>
            {pending.input === "confirm" ? <p>{pending.confirm}</p> : null}
            {choices.length ? (
              <div className="menu">
                {choices.map((choice) => (
                  <button key={choice.id} onClick={() => runCommand(pending.name, choice.payload)}>{choice.label}</button>
                ))}
              </div>
            ) : null}
            {["model", "thinking", "session", "fork"].includes(pending.input) && choices.length === 0 ? <p>没有可选项</p> : null}
            {["text", "login", "provider"].includes(pending.input) ? (
              <input autoFocus value={pendingText} placeholder={pending.textLabel || "输入"} onChange={(event) => setPendingText(event.target.value)} />
            ) : null}
            {pending.input === "login" ? (
              <input type="password" value={pendingSecret} placeholder="API key，可留空" onChange={(event) => setPendingSecret(event.target.value)} />
            ) : null}
            <div className="actions">
              <button onClick={() => setPending(null)}>取消</button>
              {pending.input === "confirm" ? <button className="primary" onClick={() => runCommand(pending.name, { confirmed: true })}>确认</button> : null}
              {["text", "login", "provider"].includes(pending.input) ? (
                <button className="primary" onClick={() => runCommand(pending.name, { text: pendingText, provider: pendingText, apiKey: pendingSecret })}>执行</button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {settings ? (
        <div className="overlay" onMouseDown={() => setSettings(false)}>
          <div className="sheet wide" onMouseDown={(event) => event.stopPropagation()}>
            <h2>{settingsTab === "providers" ? "模型厂家" : settingsTab === "appearance" ? "外观" : settingsTab === "account" ? "GitHub 账号" : settingsTab === "extensions" ? "扩展 · 社区插件" : "关于"}</h2>
            <div className="settings-body">
              <div className="settings-nav">
                <button className={settingsTab === "providers" ? "active" : ""} onClick={() => setSettingsTab("providers")}><Icon name="cpu" size={14} /> 模型厂家</button>
                <button className={settingsTab === "appearance" ? "active" : ""} onClick={() => setSettingsTab("appearance")}><Icon name="sparkles" size={14} /> 外观</button>
                <button className={settingsTab === "account" ? "active" : ""} onClick={() => setSettingsTab("account")}><Icon name="github" size={14} /> 账号</button>
                <button className={settingsTab === "extensions" ? "active" : ""} onClick={() => { setSettingsTab("extensions"); void loadExtensions(); }}><Icon name="package" size={14} /> 扩展</button>
                <button className={settingsTab === "about" ? "active" : ""} onClick={() => setSettingsTab("about")}><Icon name="message-circle" size={14} /> 关于</button>
              </div>
              <div className="settings-content">
            {settingsTab === "providers" ? (
            <>
            <p>写进 Pi 的 models.json。保存后，每个已打开的工作区都能选到这些模型。</p>
            <div className="provider-list">
              {providers.map((provider) => (
                <div className="provider-card" key={provider.id}>
                  <b><Icon name="cpu" size={13} /> {provider.name}</b>
                  <span>{apiNames[provider.api] || provider.api || "内置"} · {provider.baseUrl || "默认地址"} · {provider.hasApiKey ? "已有密钥" : "无密钥"}</span>
                  <small>{provider.models.map((model) => model.name).join("、") || "使用厂家自带模型"}</small>
                  {tests[provider.id] ? <em className={tests[provider.id] === "连接成功" ? "ok" : ""}>{tests[provider.id]}</em> : null}
                  <button onClick={async () => {
                    setTests((current) => ({ ...current, [provider.id]: "正在连接…" }));
                    try {
                      const result = await window.pi.testProvider(provider.id);
                      setTests((current) => ({ ...current, [provider.id]: result.message }));
                    } catch (error) {
                      setTests((current) => ({ ...current, [provider.id]: error instanceof Error ? error.message : String(error) }));
                    }
                  }}>测试连接</button>
                  <button onClick={() => {
                    setEditing(true);
                    setForm({
                    id: provider.id,
                    name: provider.name,
                    api: provider.api || apis[0],
                    baseUrl: provider.baseUrl,
                    apiKey: "",
                    clearApiKey: false,
                    models: provider.models.length ? provider.models.map((model) => ({
                      id: model.id,
                      name: model.name,
                      contextWindow: model.contextWindow || 128000,
                      maxTokens: model.maxTokens || 8192,
                      reasoning: model.reasoning,
                      image: model.input.includes("image"),
                    })) : [emptyModel()],
                  })}}>编辑</button>
                  <button onClick={async () => setProviders(await window.pi.deleteProvider(provider.id))}>删除</button>
                </div>
              ))}
            </div>
            {editing ? (
            <>
            <label>厂家 ID<input value={form.id} onChange={(event) => setForm({ ...form, id: event.target.value })} /></label>
            <label>显示名<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
            <label>协议
              <select value={form.api} onChange={(event) => setForm({ ...form, api: event.target.value })}>
                {apis.map((api) => <option key={api}>{api}</option>)}
              </select>
            </label>
            <label>接口地址<input value={form.baseUrl} placeholder="https://example.com/v1" onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} /></label>
            <label>API key<input type="password" value={form.apiKey} placeholder={form.id ? "留空则不修改" : ""} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} /></label>
            {form.models.map((model, index) => (
              <div className="model-row" key={index}>
                <input placeholder="模型 ID" value={model.id} onChange={(event) => {
                  const models = form.models.slice();
                  models[index] = { ...model, id: event.target.value };
                  setForm({ ...form, models });
                }} />
                <input placeholder="显示名" value={model.name} onChange={(event) => {
                  const models = form.models.slice();
                  models[index] = { ...model, name: event.target.value };
                  setForm({ ...form, models });
                }} />
                <label><input type="checkbox" checked={model.reasoning} onChange={(event) => {
                  const models = form.models.slice();
                  models[index] = { ...model, reasoning: event.target.checked };
                  setForm({ ...form, models });
                }} />思考</label>
                <label><input type="checkbox" checked={model.image} onChange={(event) => {
                  const models = form.models.slice();
                  models[index] = { ...model, image: event.target.checked };
                  setForm({ ...form, models });
                }} />图像</label>
              </div>
            ))}
            </>
            ) : null}
            <div className="actions">
              {editing ? <button onClick={() => setForm({ ...form, models: [...form.models, emptyModel()] })}>加一个模型</button> : (
                <button onClick={() => {
                  setForm({ id: "", name: "", api: apis[0], baseUrl: "", apiKey: "", clearApiKey: false, models: [emptyModel()] });
                  setEditing(true);
                }}>添加厂家</button>
              )}
              <button onClick={async () => {
                const imported = await window.pi.importModels();
                if (!imported) return;
                setProviders(await window.pi.providers());
                setNotice(imported.replaced.length ? `已导入，覆盖了 ${imported.replaced.join("、")}` : "已导入");
              }}>导入 models.json</button>
              {formError ? <em className="form-error">{formError}</em> : null}
              {editing ? <button className="primary" onClick={saveForm}>保存</button> : null}
              {editing ? <button onClick={() => { setEditing(false); setFormError(""); }}>取消</button> : null}
              <button onClick={() => setSettings(false)}>关闭</button>
            </div>
            </>
            ) : null}
            {settingsTab === "appearance" ? (
              <div className="appearance-block">
                <div className="slider-head"><span>背景白色遮罩</span><b>{bgVeil}%</b></div>
                <input type="range" min={0} max={100} value={bgVeil} onChange={(event) => setBgVeil(Number(event.target.value))} aria-label="背景白色遮罩透明度" />
                <div className="slider-scale"><span>全透（只看照片）</span><span>纯白</span></div>
                <p className="settings-note">菜单栏「背景」菜单里也可以随时调节。</p>
              </div>
            ) : null}
            {settingsTab === "account" ? (
              <div className="about-block">
                {github && github.loggedIn && github.user ? (
                  <div className="gh-user">
                    <img className="gh-avatar" src={github.user.avatarUrl} alt="" referrerPolicy="no-referrer" />
                    <div className="gh-id">
                      <b>{github.user.name}</b>
                      <small>@{github.user.login}</small>
                    </div>
                    <button onClick={() => { void window.pi.githubLogout().then(setGithub); }}>退出登录</button>
                  </div>
                ) : github && github.flow ? (
                  <div className="gh-flow">
                    <p>浏览器已打开 GitHub 授权页，点击绿色 <b>Authorize</b> 按钮即可完成登录：</p>
                    <div className="actions">
                      <button onClick={() => { void window.pi.openUrl(github.flow ? github.flow.authUrl : "https://github.com/login/oauth/authorize"); }}>重新打开浏览器</button>
                      <button onClick={() => { void window.pi.githubCancel().then(setGithub); }}>取消</button>
                    </div>
                    <p className="dim"><Icon name="refresh" size={12} className="spin" /> 等待授权中…授权成功后会自动跳回，5 分钟后超时</p>
                  </div>
                ) : github && !github.clientIdSet ? (
                  <div className="gh-setup">
                    <p>首次使用需要一次性注册 OAuth App 并配置凭据：</p>
                    <p className="dim">
                      打开
                      <a
                        href="https://github.com/settings/developers"
                        onClick={(event) => { event.preventDefault(); void window.pi.openUrl("https://github.com/settings/developers"); }}
                      >github.com/settings/developers</a>
                      → Generate new OAuth App → 名称随意，Homepage 填任意网址，<b>Authorization callback URL 填 http://localhost</b> → 创建后把 Client ID 和 Client Secret 粘贴到这里。
                    </p>
                    <input
                      value={ghClientId}
                      placeholder="Client ID（形如 Ov23li… 或 40 位十六进制）"
                      onChange={(event) => setGhClientId(event.target.value)}
                    />
                    <input
                      value={ghSecret}
                      type="password"
                      placeholder="Client Secret"
                      onChange={(event) => setGhSecret(event.target.value)}
                    />
                    <div className="actions">
                      <button
                        className="primary"
                        disabled={!ghClientId.trim() || !ghSecret.trim()}
                        onClick={() => {
                          void window.pi.githubSaveClient({ clientId: ghClientId.trim(), clientSecret: ghSecret.trim() }).then((state) => {
                            setGithub(state);
                            setGhClientId("");
                            setGhSecret("");
                            setNotice("凭据已保存");
                          });
                        }}
                      >保存</button>
                    </div>
                  </div>
                ) : github ? (
                  <div className="gh-signin">
                    <p>跳转到 GitHub 网页授权，点击同意即可登录。首次授权后，下次会自动跳回无需再点。</p>
                    <button className="primary" disabled={ghBusy} onClick={() => { void ghLogin(); }}>
                      <Icon name="github" size={14} /> 使用 GitHub 登录
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {settingsTab === "extensions" ? (
              <div className="ext-pane">
                {extError ? (
                  <div className="ext-error">{extError} <button onClick={() => void loadExtensions()}>重试</button></div>
                ) : null}
                <div className="ext-search">
                  <input
                    value={extQuery}
                    onChange={(event) => setExtQuery(event.target.value)}
                    placeholder="搜索社区插件，如 web、mcp、memory…"
                  />
                  <button onClick={() => { void window.pi.openUrl("https://pi.dev/packages"); }} title="打开官方插件画廊 pi.dev/packages">官方画廊</button>
                </div>
                <div className="ext-section">
                  <h4>已安装（{extInstalled.length}）<small>安装/移除后自动重新加载所有工作区</small></h4>
                  {extInstalled.length ? extInstalled.map((source) => (
                    <div className="ext-row installed" key={source}>
                      <Icon name="package" size={14} />
                      <span className="ext-name">{source.replace(/^npm:/, "")}</span>
                      <span className="ext-meta">{source}</span>
                      <button className="ghost" disabled={extBusy === source} onClick={() => void removeExtension(source)}>{extBusy === source ? "移除中…" : "移除"}</button>
                    </div>
                  )) : <p className="dim">尚未安装任何插件</p>}
                </div>
                <div className="ext-section">
                  <h4>社区目录{extCatalog.length ? ` · ${extCatalog.length} 个插件` : ""}{extQuery ? ` · 搜索“${extQuery}”` : " · 按下载量排序"}</h4>
                  {extLoading ? <p className="dim">正在获取 pi.dev 插件目录…</p> : null}
                  {!extLoading && !extCatalog.length && !extError ? <p className="dim">目录为空</p> : null}
                  <div className="ext-list">
                    {(extQuery.trim()
                      ? extCatalog.filter((item) => item.name.toLowerCase().includes(extQuery.trim().toLowerCase()) || item.description.toLowerCase().includes(extQuery.trim().toLowerCase()))
                      : extCatalog
                    ).slice(0, 40).map((item) => {
                      const source = `npm:${item.name}`;
                      const installedAlready = extInstalled.includes(source);
                      return (
                        <div className="ext-row" key={item.name}>
                          <div className="ext-main">
                            <span className="ext-name">{item.name}</span>
                            <span className="ext-meta">{formatDownloads(item.downloads)} 下载{item.types.length ? " · " + item.types.join(" / ") : ""}</span>
                            {item.description ? <p className="ext-desc">{item.description}</p> : null}
                          </div>
                          {installedAlready ? (
                            <span className="ext-badge"><Icon name="check" size={12} /> 已安装</span>
                          ) : (
                            <button disabled={extBusy === item.name} onClick={() => void installExtension(source)}>{extBusy === item.name ? "安装中…" : "安装"}</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
            {settingsTab === "about" ? (
              <div className="about-block">
                <div className="welcome-icon"><Icon name="terminal" size={26} /></div>
                <h3>PI-Liangzi <small>v0.4.2</small></h3>
                <p>Pi 的桌面工作区。每个文件夹单独对话，模型来自同一份配置。</p>
                <p className="dim">
                  反馈与源码：
                  <a
                    href="https://github.com/Liangzi-qyh/PI-Liangzi"
                    onClick={(event) => { event.preventDefault(); void window.pi.openUrl("https://github.com/Liangzi-qyh/PI-Liangzi"); }}
                  >github.com/Liangzi-qyh/PI-Liangzi</a>
                </p>
              </div>
            ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {dialog ? (
        <div className="overlay">
          <div className="sheet narrow">
            <h2>{dialog.request.title || "需要你确认"}</h2>
            {dialog.request.message ? <p>{dialog.request.message}</p> : null}
            {dialog.request.method === "select" ? (
              <>
                <div className="menu">
                  {(dialog.request.options || []).map((option) => (
                    <button key={option} onClick={() => replyDialog({ value: option })}>{option}</button>
                  ))}
                </div>
                <div className="actions">
                  <button onClick={() => replyDialog({ cancelled: true })}>取消（拒绝此操作）</button>
                </div>
              </>
            ) : null}
            {dialog.request.method === "confirm" ? (
              <div className="actions">
                <button onClick={() => replyDialog({ confirmed: false })}>取消</button>
                <button className="primary" onClick={() => replyDialog({ confirmed: true })}>确认</button>
              </div>
            ) : null}
            {dialog.request.method === "input" || dialog.request.method === "editor" ? (
              <>
                {dialog.request.method === "editor"
                  ? <textarea value={dialogText} onChange={(event) => setDialogText(event.target.value)} />
                  : <input autoFocus value={dialogText} placeholder={dialog.request.placeholder || ""} onChange={(event) => setDialogText(event.target.value)} />}
                <div className="actions">
                  <button onClick={() => replyDialog({ cancelled: true })}>取消</button>
                  <button className="primary" onClick={() => replyDialog({ value: dialogText })}>确定</button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      {ghAction ? (
        <div className="overlay" onMouseDown={() => setGhAction("")}>
          <div className="sheet narrow" onMouseDown={(event) => event.stopPropagation()}>
            {ghAction === "issue" ? (
              <>
                <h2>创建 Issue</h2>
                <div className="gh-form">
                  <input autoFocus placeholder="标题" value={ghIssueTitle} onChange={(event) => setGhIssueTitle(event.target.value)} />
                  <textarea placeholder="描述（可选，支持 Markdown）" rows={5} value={ghIssueBody} onChange={(event) => setGhIssueBody(event.target.value)} />
                </div>
                <div className="actions">
                  <button onClick={() => setGhAction("")}>取消</button>
                  <button className="primary" disabled={ghActionBusy || !ghIssueTitle.trim()} onClick={() => { void submitIssue(); }}>创建</button>
                </div>
              </>
            ) : (
              <>
                <h2>提交并推送</h2>
                <div className="gh-form">
                  <input autoFocus placeholder="Commit message" value={ghCommitMsg} onChange={(event) => setGhCommitMsg(event.target.value)} />
                  <p className="settings-note">将执行 git add -A → commit → push（使用本机 git 凭据）。</p>
                </div>
                <div className="actions">
                  <button onClick={() => setGhAction("")}>取消</button>
                  <button className="primary" disabled={ghActionBusy || !ghCommitMsg.trim()} onClick={() => { void submitPush(); }}>提交并推送</button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
      {onboardStep ? (
        <div className="overlay">
          <div className="sheet narrow onboard">
            <div className="onboard-dots">{[1, 2, 3].map((n) => <i key={n} className={n <= onboardStep ? "on" : ""} />)}</div>
            {onboardStep === 1 ? (
              <>
                <h2>欢迎使用 PI-Liangzi 🍈</h2>
                <p className="dim">Pi 编码智能体的桌面工作台：每个文件夹一段独立对话，支持截图粘贴多模态识别、历史会话分叉、GitHub 账号与用量统计。</p>
                <div className="actions">
                  <button onClick={markOnboarded}>跳过</button>
                  <button className="primary" onClick={() => setOnboardStep(2)}>下一步</button>
                </div>
              </>
            ) : onboardStep === 2 ? (
              <>
                <h2>调节外观</h2>
                <div className="slider-head"><span>背景白色遮罩</span><b>{bgVeil}%</b></div>
                <input type="range" min={0} max={100} value={bgVeil} onChange={(event) => setBgVeil(Number(event.target.value))} aria-label="背景白色遮罩透明度" />
                <div className="slider-scale"><span>全透（只看照片）</span><span>纯白</span></div>
                <p className="settings-note">后续可在菜单「背景」或设置 → 外观里随时调节，设置会自动记住。</p>
                <div className="actions">
                  <button onClick={() => setOnboardStep(2)}>上一步</button>
                  <button className="primary" onClick={() => setOnboardStep(3)}>下一步</button>
                </div>
              </>
            ) : (
              <>
                <h2>连接你的工作流</h2>
                <div className="onboard-actions">
                  <button onClick={openSettings}><Icon name="cpu" size={13} /> 配置模型厂家</button>
                  {github?.loggedIn && github.user ? (
                    <span className="onboard-ok"><Icon name="check" size={13} /> GitHub：{github.user.name}</span>
                  ) : (
                    <button disabled={ghBusy} onClick={() => { void ghLogin(); }}><Icon name="github" size={13} /> 登录 GitHub</button>
                  )}
                  <button onClick={() => { void openFolder(); }}><Icon name="folder-plus" size={13} /> 打开第一个文件夹</button>
                </div>
                <div className="actions">
                  <button onClick={() => setOnboardStep(2)}>上一步</button>
                  <button className="primary" onClick={markOnboarded}>开始使用</button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
      {bgSheet ? (
        <div className="overlay" onMouseDown={() => setBgSheet(false)}>
          <div className="sheet" onMouseDown={(event) => event.stopPropagation()}>
            <h2>背景管理</h2>
            <div className="bg-grid">
              <button className={`bg-card${bgId === "default" ? " active" : ""}`} onClick={() => { void applyBackground("default"); }}>
                <span className="bg-preview default-bg" />
                <small>默认壁纸</small>
              </button>
              <button className={`bg-card${bgId === "none" ? " active" : ""}`} onClick={() => { void applyBackground("none"); }}>
                <span className="bg-preview none-bg" />
                <small>纯净玻璃</small>
              </button>
              {backgrounds.map((item) => (
                <div key={item.id} className={`bg-card${bgId === item.id ? " active" : ""}`} onClick={() => { void applyBackground(item.id); }}>
                  <BgThumb id={item.id} />
                  <small>{item.name}</small>
                  <button
                    className="bg-del"
                    aria-label="删除背景"
                    onClick={(event) => { event.stopPropagation(); void deleteBackground(item.id); }}
                  ><Icon name="x" size={11} /></button>
                </div>
              ))}
              <button className="bg-card bg-add" disabled={bgBusy} onClick={() => { void addBackgrounds(); }}>
                <Icon name="plus" size={20} />
                <small>添加图片</small>
              </button>
            </div>
            <p className="settings-note">自定义背景保存在本机 ~/.pi/desktop/backgrounds/，点选卡片即可切换；透暗程度用菜单「背景」滑块调节。</p>
            <div className="actions">
              <button className="primary" onClick={() => setBgSheet(false)}>完成</button>
            </div>
          </div>
        </div>
      ) : null}
      {sessionSheet ? (
        <div className="overlay left" onMouseDown={() => setSessionSheet(false)}>
          <div className="chat-panel" onMouseDown={(event) => event.stopPropagation()}>
            <div className="chat-panel-head">
              <h2>历史会话</h2>
              <button
                className="new-chat"
                onClick={async () => {
                  if (!sessionTarget) return;
                  try {
                    await window.pi.command(sessionTarget, "new", {});
                    setSessionSheet(false);
                    setNotice("已开始新会话");
                  } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
                }}
              >
                <Icon name="sparkles" size={13} /> 新会话
              </button>
            </div>
            <div className="chat-search">
              <Icon name="search" size={13} />
              <input value={sessionQuery} onChange={(event) => setSessionQuery(event.target.value)} placeholder="搜索会话…" />
            </div>
            <div className="chat-list">
              {(() => {
                const q = sessionQuery.trim().toLowerCase();
                const list = q ? sessionList.filter((item) => (item.title || "").toLowerCase().includes(q) || item.name.toLowerCase().includes(q)) : sessionList;
                if (!list.length) return <p className="chat-empty">{sessionList.length === 0 ? "还没有历史会话" : "没有匹配的会话"}</p>;
                return list.map((item) => (
                  <div
                    key={item.path}
                    className={`chat-row${item.current ? " current" : ""}`}
                    onClick={() => { void resumeSession(item); }}
                  >
                    <Icon name="file-text" size={14} />
                    <span className="chat-row-body">
                      <b>{item.title || item.name.replace(/\.jsonl$/, "")}</b>
                      <small>{new Date(item.mtime).toLocaleString("zh-CN")}{item.size ? ` · ${Math.max(1, Math.round(item.size / 1024))} KB` : ""}{item.current ? " · 当前" : ""}</small>
                    </span>
                    <button
                      className="chat-row-del"
                      title="删除这条会话"
                      onClick={async (event) => {
                        event.stopPropagation();
                        if (!sessionTarget) return;
                        try {
                          const result = await window.pi.sessionDelete(sessionTarget, item.path);
                          setSessionList((list) => list.filter((entry) => entry.path !== item.path));
                          setNotice(result.wasCurrent ? "已删除该会话（当前工作区已切到新会话）" : "已删除该会话");
                        } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
                      }}
                    >✕</button>
                  </div>
                ));
              })()}
            </div>
            <div className="actions">
              <button onClick={() => setSessionSheet(false)}>关闭</button>
            </div>
          </div>
        </div>
      ) : null}
      {ckptSheetId ? (
        <div className="overlay" onMouseDown={() => setCkptSheetId("")}>
          <div className="sheet" onMouseDown={(event) => event.stopPropagation()}>
            <h2>检查点与回滚</h2>
            <p className="ckpt-hint">AI 每轮修改的文件都会自动记录改前内容（保留最近 20 轮）。回滚到某轮 = 撤销该轮之后的所有文件修改；终端命令造成的改动无法自动恢复，会以警告形式列出。</p>
            {ckptTurns.length === 0 ? (
              <p className="ckpt-empty">还没有检查点。让 AI 修改一次文件后，这里就会出现记录。</p>
            ) : (
              <div className="ckpt-list">
                {ckptTurns.map((turn) => (
                  <div key={turn.id} className="ckpt-row">
                    <div className="ckpt-head">
                      <Icon name="history" size={14} />
                      <b title={turn.label}>{turn.label || "自动运行"}</b>
                      <small>{new Date(turn.ts).toLocaleString("zh-CN")}</small>
                    </div>
                    {turn.files.length ? (
                      <div className="ckpt-files">
                        {turn.files.slice(0, 4).map((file) => (
                          <code key={file.rel} className={file.skip ? "skip" : ""} title={file.skip ? "内容过大或为二进制，未记录，无法恢复" : file.rel}>
                            {file.rel}{file.skip ? "（未记录）" : ""}
                          </code>
                        ))}
                        {turn.files.length > 4 ? <span className="ckpt-more">+{turn.files.length - 4} 个文件</span> : null}
                      </div>
                    ) : null}
                    {turn.shell.length ? (
                      <div className="ckpt-shell">⚡ 终端改动（无法自动恢复）：{turn.shell.join("、")}</div>
                    ) : null}
                    {ckptConfirm === turn.id ? (
                      <div className="actions">
                        <span className="ckpt-warn">回滚将撤销此轮之后的所有文件修改，确定？</span>
                        <button onClick={() => setCkptConfirm("")}>再想想</button>
                        <button className="primary danger" disabled={ckptBusy} onClick={() => { void rollbackCheckpoint(turn.id); }}>{ckptBusy ? "回滚中…" : "确认回滚"}</button>
                      </div>
                    ) : (
                      <div className="actions">
                        <button onClick={() => setCkptConfirm(turn.id)}>回滚到这里</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="actions">
              <button onClick={() => setCkptSheetId("")}>关闭</button>
            </div>
          </div>
        </div>
      ) : null}
      {cleanSheet ? (
        <div className="overlay" onMouseDown={() => setCleanSheet(false)}>
          <div className="sheet" onMouseDown={(event) => event.stopPropagation()}>
            <h2>清除本地历史</h2>
            <p className="ckpt-hint">清除后所有工作区立即开始全新会话，重启后不会出现旧对话：</p>
            <div className="clean-list">
              <div className="clean-row remove">
                <b>将清除</b>
                <span>全部对话记录（包括当前对话）、恢复记忆、全部检查点快照、插件目录快照缓存</span>
              </div>
              <div className="clean-row keep">
                <b>将保留</b>
                <span>工作区列表、模型配置、GitHub 登录、背景图片</span>
              </div>
            </div>
            <div className="actions">
              <button onClick={() => setCleanSheet(false)}>取消</button>
              <button className="danger-btn" disabled={cleanBusy} onClick={() => { void runCleanHistory(); }}>{cleanBusy ? "清除中…" : "确认清除"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {result ? (
        <div className="overlay" onMouseDown={() => setResult(null)}>
          <div className="sheet narrow" onMouseDown={(event) => event.stopPropagation()}>
            <h2>{result.title}</h2>
            <pre>{result.body}</pre>
            <button onClick={() => setResult(null)}>关闭</button>
          </div>
        </div>
      ) : null}
      {hotkeys ? (
        <div className="overlay" onMouseDown={() => setHotkeys(false)}>
          <div className="sheet narrow" onMouseDown={(event) => event.stopPropagation()}>
            <h2>快捷键</h2>
            <p>Ctrl+K 打开命令面板</p>
            <p>Enter 发送。生成中则作为插话</p>
            <p>Shift+Enter 换行</p>
            <p>输入框为空时按 / 打开命令</p>
            <p>Ctrl+O 打开文件夹 · Ctrl+S 保存文件</p>
            <p>Ctrl+, 打开设置</p>
            <p>Ctrl+= / Ctrl+- / Ctrl+0 缩放界面</p>
            <button onClick={() => setHotkeys(false)}>关闭</button>
          </div>
        </div>
      ) : null}
      {lightbox ? (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="" />
        </div>
      ) : null}
      {notice ? <button className="toast" onClick={() => setNotice("")}>{notice}</button> : null}
      {ctxMenu ? (
        <div
          className="ctxmenu"
          style={{ left: Math.min(ctxMenu.x, window.innerWidth - 260), top: Math.min(ctxMenu.y, window.innerHeight - 240) }}
        >
          {ctxMenu.items.map((item, index) =>
            item.separator ? <div key={`s-${index}`} className="sep" /> : (
              <button
                key={item.label}
                className={item.danger ? "danger" : ""}
                onMouseDown={(event) => {
                  event.stopPropagation();
                  item.action?.();
                  setCtxMenu(null);
                }}
              >
                <span>{item.label}</span>
              </button>
            )
          )}
        </div>
      ) : null}
    </div>
  );
}
