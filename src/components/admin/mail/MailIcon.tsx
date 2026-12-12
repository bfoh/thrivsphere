import * as React from "react";

/** Line icons for the mail pages, on the same 24px grid and stroke as NavIcon. */
const PATHS = {
  bold: <path d="M7 4.5h6a3.6 3.6 0 0 1 0 7.2H7zM7 11.7h7a3.9 3.9 0 0 1 0 7.8H7z" />,
  italic: <path d="M10 4.5h7M7 19.5h7M14 4.5l-4 15" />,
  underline: <path d="M7 4v7a5 5 0 0 0 10 0V4M5.5 20.5h13" />,
  strike: <path d="M4 12h16M16.5 7.5C16 5.5 14.2 4.5 12 4.5c-2.6 0-4.5 1.3-4.5 3.5 0 1 .4 1.8 1.2 2.5M7.5 16.5c.5 2 2.3 3 4.5 3 2.6 0 4.5-1.3 4.5-3.5" />,
  bullets: <path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />,
  numbers: <path d="M10 6.5h10M10 12h10M10 17.5h10M4 5l1.5-.8V9M4 14.5c0-1 2.8-1.2 2.8.3 0 1.2-2.8 2.2-2.8 3.7h3" />,
  quote: <path d="M5 5v14M10 8h9M10 12h9M10 16h6" />,
  link: <path d="M10 14a4 4 0 0 0 6 .4l2.6-2.6a4 4 0 0 0-5.7-5.7L11.5 7.5M14 10a4 4 0 0 0-6-.4l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.4-1.4" />,
  clear: <path d="M6 5h13M12.5 5l-3 14M4 4l16 16" />,
  clip: <path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6" />,
  star: <path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z" />,
  reply: <path d="M9.5 6L4 11.5 9.5 17M4.5 11.5H14a6 6 0 0 1 6 6v1" />,
  replyAll: <path d="M7.5 6L2.5 11.5l5 5.5M12.5 6l-5 5.5 5 5.5M8 11.5h7a6 6 0 0 1 6 6v1" />,
  forward: <path d="M14.5 6L20 11.5 14.5 17M19.5 11.5H10a6 6 0 0 0-6 6v1" />,
  archive: <path d="M3.5 4.5h17v4h-17zM5 8.5v9.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5M10 12.5h4" />,
  trash: <path d="M4 6.5h16M9.5 6.5V4.5h5v2M6 6.5l1 12a2 2 0 0 0 2 1.8h6a2 2 0 0 0 2-1.8l1-12M10 10.5v6M14 10.5v6" />,
  spam: <path d="M8.2 3.5h7.6l4.7 4.7v7.6l-4.7 4.7H8.2l-4.7-4.7V8.2zM12 8v4.5M12 15.8v.1" />,
  folder: <path d="M3.5 6.5a2 2 0 0 1 2-2H9l2 2.5h7.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  send: <path d="M20.5 3.5L10 14M20.5 3.5L14 20.5l-4-6.5-6.5-4z" />,
  draft: <path d="M6 3.5h8l4.5 4.5V20.5H6zM14 3.5V8h4.5M9.5 13h5M9.5 16.5h3" />,
  refresh: <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 3.5v4h-4" />,
  check: <path d="M4 8.5l8 5.5 8-5.5M4 6.5h16v7M4 6.5v12h8M14.5 18.5l2 2 4-4.5" />,
  unread: <path d="M4 8.5l8 5.5 8-5.5M4 8.5v9a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-9M4 8.5L12 3.5l8 5" />,
  print: <path d="M7 8.5v-5h10v5M7 17H5a1.5 1.5 0 0 1-1.5-1.5V10A1.5 1.5 0 0 1 5 8.5h14a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 19 17h-2M7 14h10v6.5H7z" />,
  settings: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4" />,
  back: <path d="M14.5 5.5L8 12l6.5 6.5" />,
  down: <path d="M6 9.5l6 6 6-6" />,
  minimise: <path d="M5 17.5h14" />,
  expand: <path d="M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5L13.5 10.5M4.5 19.5l6-6" />,
  shrink: <path d="M19.5 10H14V4.5M4.5 14H10v5.5M14 10l6-6M10 14l-6 6" />,
  download: <path d="M12 4v11M7 10.5l5 5 5-5M4.5 19.5h15" />,
  filter: <path d="M4 6.5h16M7 12h10M10 17.5h4" />,
  clock: <path d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2" />,
  image: <path d="M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 9.2v.1" />,
} as const;
export type MailIconName = keyof typeof PATHS;

export function MailIcon({ name, size = 18, filled = false }: { name: MailIconName; size?: number; filled?: boolean }): React.ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
