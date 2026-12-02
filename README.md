<div align="center">

# 🍈 PI-Liangzi

**Pi 编码智能体的桌面工作台 —— 每个文件夹，都是一段独立对话**

[![Electron](https://img.shields.io/badge/Electron-33-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D4?logo=windows11&logoColor=white)](https://github.com/Liangzi-qyh/PI-Liangzi/releases)
[![Release](https://img.shields.io/badge/Release-v0.3.0-f9a825)](../../releases)

*macOS HIG 玻璃质感 · 多工作区并行 · 多模态输入 · GitHub 账号体系*

</div>

---

## 📖 简介

PI-Liangzi 是 [Pi 编码智能体](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)的桌面外壳：把"终端里的 AI 编程助手"变成一个真正好用的桌面应用。

- **每个文件夹一个工作区**——互不干扰的会话、模型、状态，侧栏一键切换
- **看得见的思考过程**——流式输出、思考时间、工具调用卡片全部可视化
- **玻璃质感界面**——毛玻璃面板、液态玻璃气泡、4K 壁纸、可调白色遮罩

## ✨ 功能特性

### 🗂 多工作区
- 打开任意文件夹即创建工作区，侧栏并行管理多个会话
- 每个工作区独立的状态指示（连接中/空闲/生成中/出错）、模型与思考档位
- 会话重命名、分叉（fork）、克隆、压缩（compact）、导入 `.jsonl` 会话

### 💬 对话
- **多模态输入**：粘贴截图（Ctrl+V）、拖拽图片/文件进输入框、📎 按钮多选
  - 图片以多模态消息直达模型（≤ 8MB）
  - 非图片文件以磁盘路径注记，由智能体自行用工具读取
- **插话与排队**：生成中 Enter 直接改口（steer），"做完再说"排队（followUp）
- 工具调用卡片：按类型配图标，运行中旋转、完成 ✓、出错 ✕，长输出折叠/展开
- "查看思考"：展开模型推理过程与耗时

### 🔑 GitHub 账号
- 标准网页 OAuth 授权：点登录 → 浏览器点 **Authorize** → 自动跳回
- 本地回环回调 + `state` 防 CSRF，令牌安全落盘
- 左下角常驻账户区：头像、昵称、@用户名，一键退出

### 📁 文件能力
- 内置文件树浏览（懒加载目录）
- 文件查看器三模式：**阅读**（语法高亮 + 行号）/ **编辑**（行号同步）/ **改动对比**（红绿 diff）
- Git 面板：未提交更改列表（M/A/U/D/R 标记），点击即看 diff
- 零依赖语法高亮：JS/TS/JSON/CSS/MD/Python/Shell/HTML

### 🛡 安全防护
- **权限审批**：危险操作（递归删除、git 强推/硬重置、系统破坏命令、远程脚本执行、读写敏感路径、工作区外写入）执行前弹窗确认——允许一次 / 本会话总是允许 / 拒绝
- **检查点与回滚**：AI 每轮修改的文件自动保存改前快照（最近 20 轮），随时一键回滚到任意一轮；工作区右键或 文件/会话 菜单打开

### 🎛 系统集成
- **命令面板**：Ctrl+K 唤起，内置命令 + 工作区扩展命令 + 提示模板 + 技能
- **右键菜单**：工作区（资源管理器定位/关闭）、消息（复制）、文件树（打开/编辑/系统打开）、输入框（剪贴板操作）
- 多厂家模型：OpenAI 兼容 / OpenAI Responses / Anthropic / Google，密钥本地保存、脱敏显示
- 思考档位：off → minimal → low → medium → high → xhigh → max（按模型实际支持显示）
- 无边框窗口：拖拽移动、四边八向缩放、最大化/全屏，窗口状态实时同步

## 🚀 快速开始

```bash
# 环境要求：Node.js ≥ 18，Windows 10/11
git clone https://github.com/Liangzi-qyh/PI-Liangzi.git
cd PI-Liangzi
npm install

# 开发模式（Vite + Electron 热重载）
npm run dev

# 生产构建
npm run build
npm run smoke   # 冒烟测试
```

首次启动后：**Ctrl+O** 打开一个文件夹 → 右下角设置里配置模型厂家 → 开始对话。

## 🔑 配置 GitHub 登录（开发者一次性配置）

> 登录功能读取同目录下被 `.gitignore` 的 `electron/github.local.json`，凭据不会进入仓库。

1. 打开 [github.com/settings/developers](https://github.com/settings/developers) → **Generate new OAuth App**
2. **Authorization callback URL** 填 `http://localhost`（不要勾选 90 天令牌过期）
3. 在项目根目录创建 `electron/github.local.json`：

```json
{
  "clientId": "你的 Client ID",
  "clientSecret": "你的 Client Secret"
}
```

4. 重启应用，左下角点「登录 GitHub」→ 浏览器点 **Authorize** → 完成 ✅

## 🏗️ 架构

```mermaid
flowchart LR
    subgraph R["渲染层（React 19 + TS）"]
        UI["App.tsx\n玻璃质感界面"]
    end
    subgraph M["Electron 主进程"]
        H["host.js\n工作区管理"]
        P["pi-process.js\nRPC 客户端"]
        G["github.js\nOAuth 网页授权"]
    end
    subgraph B["Node 桥接进程"]
        BR["bridge.mjs"] --- SDK["pi-coding-agent\nRPC Client"]
    end
    UI <-- "contextBridge\nIPC" --> H
    H --> P --> BR
    G -. "回环回调\nhttp://localhost:随机端口" .-> GH["GitHub OAuth"]
    SDK --> A["Pi Agent\n会话/工具/扩展"]
```

- **渲染层 ⇄ 主进程**：`preload.cjs` 通过 `contextBridge` 暴露类型安全的 `window.pi` API
- **主进程 ⇄ 智能体**：每个工作区一个 Node 子进程，行协议 JSON-RPC 与 pi agent 通信
- **流式事件**：agent 事件 → host 广播 → 渲染层增量渲染

## ⌨️ 快捷键

| 按键 | 作用 |
| --- | --- |
| `Ctrl+K` | 命令面板 |
| `/`（行首） | 打开命令 |
| `Enter` | 发送；生成中 = 现在改口 |
| `Shift+Enter` | 换行 |
| `Ctrl+S` | 保存正在编辑的文件 |
| `Ctrl+O` | 打开文件夹（新工作区） |
| 右键 | 上下文菜单（消息/文件/工作区/输入框） |

## 📂 项目结构

```
pi-desktop/
├── electron/            # 主进程
│   ├── main.js          # 窗口、IPC、GitHub OAuth
│   ├── host.js          # 工作区生命周期管理
│   ├── pi-process.js    # Pi 子进程 RPC 客户端
│   ├── bridge.mjs       # RPC 协议桥接
│   ├── github.js        # OAuth 网页授权（回环回调）
│   ├── files.js / git.js# 文件与 Git 操作
│   ├── models.js        # 模型厂家配置（models.json）
│   └── github.local.json# 凭据（gitignore，不入仓库）
├── src/                 # 渲染层（React + TypeScript）
│   ├── App.tsx          # 界面主组件
│   ├── messages.ts      # 消息/事件 → 聊天记录归并
│   ├── markdown.tsx     # Markdown 渲染
│   ├── highlight.tsx    # 零依赖语法高亮
│   ├── icons.tsx        # SVG 图标库
│   └── styles.css       # 玻璃质感主题
├── shared/              # 共享类型
└── CHANGELOG.md         # 更新日志
```

## 🗺️ 路线图

- [ ] 多主题（深色 / 跟随系统）
- [ ] 应用内截图工具（直接标注后发送）
- [ ] 会话搜索与全局命令
- [ ] 自动更新
- [ ] 开源许可证

## 📝 更新日志

见 [CHANGELOG.md](./CHANGELOG.md)

---

<div align="center">

**PI-Liangzi** · 用玻璃与光，包裹最强的编码智能体

⭐ 觉得有用就点个 Star 吧

</div>
