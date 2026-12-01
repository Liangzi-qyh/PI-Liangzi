import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// 全局错误可视化：任何崩溃都直接显示在窗口里，不再无声透明
function showFatal(message: string) {
  let node = document.getElementById("fatal-error");
  if (!node) {
    node = document.createElement("div");
    node.id = "fatal-error";
    node.style.cssText =
      "position:fixed;inset:0;z-index:99999;background:#fff;color:#c0392b;font:12px/1.6 Consolas,monospace;padding:16px;overflow:auto;white-space:pre-wrap";
    document.body.appendChild(node);
  }
  node.textContent += message + "\n\n";
}

window.addEventListener("error", (event) => {
  showFatal(`[error] ${event.message}\n${event.filename}:${event.lineno}`);
});
window.addEventListener("unhandledrejection", (event) => {
  showFatal(`[unhandledrejection] ${String(event.reason)}`);
});

const root = createRoot(document.getElementById("root")!);
try {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
} catch (error) {
  showFatal(String(error));
}
