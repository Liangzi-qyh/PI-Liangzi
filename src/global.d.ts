export type ModelChoice = {
  provider: string;
  id: string;
  name: string;
  contextWindow?: number;
  reasoning?: boolean;
};

export type ExtCatalogItem = {
  name: string;
  description: string;
  types: string[];
  downloads: number;
  updated: number;
};

export type DynamicCommand = {
  name: string;
  summary: string;
  source?: string;
};

export type BuiltinCommand = {
  name: string;
  group: string;
  input: string;
  summary: string;
  textLabel?: string;
  confirm?: string;
};

export type Workspace = {
  id: string;
  cwd: string;
  title: string;
  status: string;
  error: string;
  provider: string;
  modelId: string;
  modelName: string;
  thinking: string;
  sessionName: string;
  availableModels: ModelChoice[];
  thinkingLevels: string[];
  commands: DynamicCommand[];
  extStatus: string;
  widget: string[];
  messages?: unknown[];
};

export type ProviderModel = {
  id: string;
  name: string;
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  input: string[];
};

export type ProviderConfig = {
  id: string;
  name: string;
  api: string;
  baseUrl: string;
  hasApiKey: boolean;
  models: ProviderModel[];
};

export type CommandResult = {
  title: string;
  body: string;
  restore?: boolean;
  copy?: boolean;
};

export type UiRequest = {
  id: string;
  method: "select" | "confirm" | "input" | "editor";
  title?: string;
  message?: string;
  options?: string[];
  placeholder?: string;
  prefill?: string;
};

export type GithubUser = { login: string; name: string; avatarUrl: string };
export type GithubState = {
  builtIn: boolean;
  clientIdSet: boolean;
  loggedIn: boolean;
  user: GithubUser | null;
  flow: { authUrl: string } | null;
};

export type SessionStatsInfo = {
  userMessages?: number;
  assistantMessages?: number;
  toolCalls?: number;
  tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; total?: number };
  cost?: number;
};

export type ContextUsageInfo = { tokens: number | null; contextWindow: number; percent: number | null };

export type WorkspaceStats = { stats: SessionStatsInfo | null; contextUsage: ContextUsageInfo | null };

export type SessionInfo = { path: string; name: string; mtime: number; size?: number; title?: string; current?: boolean };

export type BackgroundInfo = { id: string; name: string };

export type CheckpointFile = { rel: string; skip: string | null };
export type CheckpointTurn = { id: string; ts: number; label: string; files: CheckpointFile[]; shell: string[] };
export type RollbackResult = { restored: string[]; deleted: string[]; skipped: string[]; warnings: string[]; remaining: number };

declare global {
  interface Window {
    pi: {
      get: () => Promise<{ commands: BuiltinCommand[]; workspaces: Workspace[] }>;
      setTitle: (title: string) => Promise<void>;
      minimize: () => Promise<void>;
      maximize: () => Promise<boolean>;
      windowClose: () => Promise<void>;
      edit: (command: "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll") => Promise<void>;
      copyText: (text: string) => Promise<void>;
      openUrl: (url: string) => Promise<void>;
      resizeStart: (dir: string) => void;
      resizeMove: () => void;
      resizeEnd: () => void;
      onWindowState: (callback: (payload: { maximized: boolean }) => void) => () => void;
      pickFolder: () => Promise<Workspace | null>;
      closeWorkspace: (id: string) => Promise<boolean>;
      listFiles: (id: string, dir: string) => Promise<Array<{ name: string; path: string; directory: boolean }>>;
      gitChanges: (id: string) => Promise<{ repo: boolean; changes: Array<{ path: string; code: string; kind: string }> }>;
      gitDiff: (id: string, file: string) => Promise<string>;
      reveal: (id: string, file?: string) => Promise<void>;
      readFile: (id: string, file: string) => Promise<{ binary: boolean; size: number; truncated: boolean; text: string }>;
      writeFile: (id: string, file: string, text: string) => Promise<boolean>;
      openExternal: (id: string, file: string) => Promise<string>;
      setModel: (id: string, provider: string, modelId: string) => Promise<unknown>;
      setThinking: (id: string, level: string) => Promise<unknown>;
      thinkingLevels: (id: string) => Promise<string[]>;
      prompt: (id: string, text: string, images?: Array<{ type: "image"; data: string; mimeType: string }>) => Promise<unknown>;
      steer: (id: string, text: string, images?: Array<{ type: "image"; data: string; mimeType: string }>) => Promise<unknown>;
      follow: (id: string, text: string, images?: Array<{ type: "image"; data: string; mimeType: string }>) => Promise<unknown>;
      filePathForFile: (file: File) => string;
      abort: (id: string) => Promise<string>;
      sessions: (id: string) => Promise<SessionInfo[]>;
      sessionDelete: (id: string, filePath: string) => Promise<{ ok: boolean; wasCurrent: boolean }>;
      sessionTitle: (id: string, title: string) => Promise<boolean>;
      sessionStats: (id: string) => Promise<WorkspaceStats>;
      getUiState: () => Promise<Record<string, unknown>>;
      setUiState: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>;
      githubRepo: (id: string) => Promise<{ owner: string; repo: string } | null>;
      githubIssue: (id: string, title: string, body: string) => Promise<{ ok: boolean; url?: string; number?: number; error?: string }>;
      gitPush: (id: string, message: string) => Promise<{ ok: boolean; output?: string; error?: string }>;
      bgList: () => Promise<Array<{ id: string; name: string }>>;
      bgAdd: () => Promise<Array<{ id: string; name: string }>>;
      bgData: (id: string) => Promise<string>;
      bgDelete: (id: string) => Promise<boolean>;
      reload: (id: string) => Promise<boolean>;
      extCatalog: () => Promise<{ ok: boolean; items?: ExtCatalogItem[]; cached?: boolean; stale?: boolean; error?: string }>;
      extList: () => Promise<string[]>;
      extInstall: (source: string) => Promise<{ ok: boolean; output?: string; error?: string }>;
      extRemove: (source: string) => Promise<{ ok: boolean; output?: string; error?: string }>;
      updateCheck: () => Promise<{ status: "available" | "latest" | "error" | "dev"; version?: string; message?: string }>;
      appZoom: (delta: number) => Promise<boolean>;
      onFocusWorkspace: (callback: (payload: { id: string }) => void) => () => void;
      forkMessages: (id: string) => Promise<Array<{ entryId: string; text: string }>>;
      command: (id: string, name: string, payload?: Record<string, unknown>) => Promise<CommandResult>;
      replyUi: (id: string, requestId: string, body: Record<string, unknown>) => Promise<boolean>;
      ckptList: (id: string) => Promise<{ turns: CheckpointTurn[]; error?: string }>;
      ckptRollback: (id: string, turnId: string) => Promise<RollbackResult>;
      historyClean: () => Promise<{ ok: boolean; removed: number; kept: number; freedMB: number }>;
      providers: () => Promise<ProviderConfig[]>;
      saveProvider: (provider: unknown) => Promise<ProviderConfig[]>;
      deleteProvider: (id: string) => Promise<ProviderConfig[]>;
      importModels: () => Promise<{ replaced: string[] } | null>;
      testProvider: (id: string) => Promise<{ ok: boolean; message: string }>;
      onEvent: (callback: (payload: { id: string; event: never }) => void) => () => void;
      onWorkspace: (callback: (workspace: Workspace) => void) => () => void;
      onClosed: (callback: (payload: { id: string }) => void) => () => void;
      onNotice: (callback: (payload: { id: string; text: string }) => void) => () => void;
      onDialog: (callback: (payload: { id: string; request: UiRequest }) => void) => () => void;
      onEditor: (callback: (payload: { id: string; text: string }) => void) => () => void;
      onMessages: (callback: (payload: { id: string; messages: never[] }) => void) => () => void;
      githubState: () => Promise<GithubState>;
      githubSaveClient: (credentials: { clientId: string; clientSecret: string }) => Promise<GithubState>;
      githubLogin: () => Promise<{ ok: boolean; userCode?: string; verificationUri?: string; error?: string }>;
      githubCancel: () => Promise<GithubState>;
      githubLogout: () => Promise<GithubState>;
      onGithubState: (callback: (payload: GithubState) => void) => () => void;
    };
  }
}
