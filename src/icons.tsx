import type { ReactNode } from "react";

// 实心图形的公共属性：填充当前颜色、不描边
const solid = { fill: "currentColor", stroke: "none" } as const;

const paths: Record<string, ReactNode> = {
  // —— 实心对象类 ——
  folder: (
    <path
      {...solid}
      d="M3 7.4A2.9 2.9 0 0 1 5.9 4.5h3c.63 0 1.22.3 1.6.8l1.05 1.4c.18.25.48.4.79.4h5.86A2.9 2.9 0 0 1 21 10v7.1a2.9 2.9 0 0 1-2.9 2.9H5.9A2.9 2.9 0 0 1 3 17.1V7.4Z"
    />
  ),
  "folder-open": (
    <>
      <path
        {...solid}
        d="M3 8.5V7.4A2.9 2.9 0 0 1 5.9 4.5h3c.63 0 1.22.3 1.6.8l1.05 1.4c.18.25.48.4.79.4h5.86A2.9 2.9 0 0 1 21 10v1.2H3v-2.7Z"
      />
      <path
        {...solid}
        opacity="0.5"
        d="M2.1 13.2a2 2 0 0 1 1.95-2.5h15.9a2 2 0 0 1 1.94 2.5l-1.4 5.4a2.6 2.6 0 0 1-2.52 1.95H6.03a2.6 2.6 0 0 1-2.52-1.95l-1.4-5.4Z"
      />
    </>
  ),
  file: (
    <>
      <path
        {...solid}
        d="M13.4 3H7.4A2.4 2.4 0 0 0 5 5.4v13.2A2.4 2.4 0 0 0 7.4 21h9.2a2.4 2.4 0 0 0 2.4-2.4V8.6L13.4 3Z"
      />
      <path {...solid} opacity="0.5" d="M13.4 3v3.9a1.7 1.7 0 0 0 1.7 1.7h3.9L13.4 3Z" />
    </>
  ),
  send: (
    <path
      {...solid}
      d="M3.3 20.5 21.9 12a.55.55 0 0 0 0-.99L3.3 2.5a.55.55 0 0 0-.76.68l2.75 7.06a1 1 0 0 0 .75.62l7.66 1.64-7.64 1.36a1 1 0 0 0-.76.62L2.54 19.8a.55.55 0 0 0 .76.69Z"
    />
  ),
  square: <rect {...solid} x="5.5" y="5.5" width="13" height="13" rx="3" />,
  "message-circle": (
    <path
      {...solid}
      d="M12 3.2a8.6 8.6 0 0 1 8.6 8.6c0 4.75-3.85 8.6-8.6 8.6a8.55 8.55 0 0 1-3.9-.93L3.5 21l1.05-4.3A8.6 8.6 0 0 1 12 3.2Z"
    />
  ),
  sparkles: (
    <>
      <path {...solid} d="M11 3.5l1.7 4.6 4.6 1.7-4.6 1.7L11 16.1l-1.7-4.6-4.6-1.7 4.6-1.7L11 3.5Z" />
      <path
        {...solid}
        opacity="0.55"
        d="M18.6 14.2l.85 2.45 2.45.85-2.45.85-.85 2.45-.85-2.45-2.45-.85 2.45-.85.85-2.45Z"
      />
    </>
  ),
  lightbulb: (
    <>
      <path
        {...solid}
        d="M12 3.2a6.5 6.5 0 0 0-3.9 11.7c.68.52 1.1 1.24 1.2 2.04h5.4c.1-.8.52-1.52 1.2-2.04A6.5 6.5 0 0 0 12 3.2Z"
      />
      <path d="M9.7 18.9h4.6M10.5 21h3" fill="none" />
    </>
  ),

  // —— 加粗圆角描边类 ——
  "folder-plus": (
    <>
      <path d="M3 7.4A2.9 2.9 0 0 1 5.9 4.5h3c.63 0 1.22.3 1.6.8l1.05 1.4c.18.25.48.4.79.4h5.86A2.9 2.9 0 0 1 21 10v7.1a2.9 2.9 0 0 1-2.9 2.9H5.9A2.9 2.9 0 0 1 3 17.1V7.4Z" />
      <path d="M12 10.5v5M9.5 13h5" />
    </>
  ),
  "file-text": (
    <>
      <path d="M13.4 3H7.4A2.4 2.4 0 0 0 5 5.4v13.2A2.4 2.4 0 0 0 7.4 21h9.2a2.4 2.4 0 0 0 2.4-2.4V8.6L13.4 3Z" />
      <path d="M13.4 3v4.2a1.7 1.7 0 0 0 1.7 1.7h3.9M8.8 13h6.4M8.8 16.5h6.4" />
    </>
  ),
  save: (
    <>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" />
      <path d="M17 21v-8H7v8M7 3v5h8" />
    </>
  ),
  "external-link": (
    <>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <path d="M15 3h6v6M10 14 21 3" />
    </>
  ),
  "chevron-down": <path d="m6 9 6 6 6-6" />,
  "chevron-right": <path d="m9 6 6 6-6 6" />,
  "arrow-left": (
    <>
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </>
  ),
  "arrow-up": (
    <>
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </>
  ),
  command: (
    <path d="M15 6a3 3 0 1 1 3 3h-3V6Zm0 3h-6v6h6V9Zm-6 9a3 3 0 1 1-3-3h3v3Zm0-9H6a3 3 0 1 1 3-3v3Zm6 6h3a3 3 0 1 1-3 3v-3Z" />
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  terminal: (
    <>
      <path d="m4 17 6-6-6-6" />
      <path d="M12 19h8" />
    </>
  ),
  cpu: (
    <>
      <rect x="5" y="5" width="14" height="14" rx="2.5" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="1.5" />
      <path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </>
  ),
  "git-branch": (
    <>
      <path d="M6 3v12" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="6" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </>
  ),
  refresh: (
    <>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </>
  ),
  minus: <path d="M5 12h14" />,
  maximize: <path d="M8 4h10a2 2 0 0 1 2 2v10M6 8h10a2 2 0 0 1 2 2v10H8a2 2 0 0 1-2-2Z" />,
  restore: (
    <>
      <path d="M8 4h10a2 2 0 0 1 2 2v10" />
      <rect x="4" y="8" width="12" height="12" rx="2" />
    </>
  ),
  x: <path d="M18 6 6 18M6 6l12 12" />,
  plus: <path d="M12 5v14M5 12h14" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M5 14.5V5a2 2 0 0 1 2-2h9.5" />
    </>
  ),
  check: <path d="m4.5 12.5 5 5 10-11" />,
  pencil: (
    <>
      <path d="M16.8 3.7a2.05 2.05 0 0 1 2.9 2.9L7.3 19 3 20l1-4.3L16.8 3.7Z" />
      <path d="m14.5 6 3.5 3.5" />
    </>
  ),
};

export function Icon({ name, size = 14, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `ic ${className}` : "ic"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? null}
    </svg>
  );
}

export type IconName = keyof typeof paths;
