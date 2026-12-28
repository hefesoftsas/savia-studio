const paths = {
  terminal: (
    <>
      <rect x="2" y="3" width="16" height="14" rx="3" />
      <path d="m5 7 3 3-3 3m5 0h4" />
    </>
  ),
  folder: (
    <path d="M2 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6Zm0 2.5h16" />
  ),

  book: (
    <path d="M10 5C7.8 3.4 5.4 3 2 3.5v12c3.4-.5 5.8-.1 8 1.5 2.2-1.6 4.6-2 8-1.5v-12c-3.4-.5-5.8-.1-8 1.5Zm0 0v12" />
  ),
  fork: (
    <>
      <circle cx="5" cy="4" r="2" />
      <circle cx="15" cy="4" r="2" />
      <circle cx="5" cy="16" r="2" />
      <path d="M5 6v8M15 6v1a4 4 0 0 1-4 4H9a4 4 0 0 0-4 3" />
    </>
  ),
  thumbsUp: (
    <path d="M2.5 8.6h3.7v8H2.5zM6.2 9l3.4-4.3.6-2.5c2.2 0 3 1.5 2.2 4.9h3.5c1.5 0 2.2 1 1.9 2.3l-1.4 5.8a2 2 0 0 1-2 1.5H9l-2.8-1.2" />
  ),
  thumbsDown: (
    <g transform="rotate(180 10 10)">
      <path d="M2.5 8.6h3.7v8H2.5zM6.2 9l3.4-4.3.6-2.5c2.2 0 3 1.5 2.2 4.9h3.5c1.5 0 2.2 1 1.9 2.3l-1.4 5.8a2 2 0 0 1-2 1.5H9l-2.8-1.2" />
    </g>
  ),
  chat: (
    <path d="M5 15.5 2.7 18V5.7A2.7 2.7 0 0 1 5.4 3h9.2a2.7 2.7 0 0 1 2.7 2.7v7.1a2.7 2.7 0 0 1-2.7 2.7H5Zm1.2-8.3h7.5m-7.5 4h4.6" />
  ),
  history: <path d="M2.5 4v4h4M3 8a7.1 7.1 0 1 1 .6 5M10 6v4l3 2" />,
  send: <path d="M10 16V4m-6 6 6-6 6 6" />,
  down: <path d="M10 4v12m-6-6 6 6 6-6" />,
  caret: <path d="m5 8 5 5 5-5" />,
  back: <path d="m12.5 4-6 6 6 6" />,
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="4" cy="10" r="1.55" />
      <circle cx="10" cy="10" r="1.55" />
      <circle cx="16" cy="10" r="1.55" />
    </g>
  ),
  tune: (
    <>
      <path d="M3 6h4m4 0h6M3 14h7m4 0h3" />
      <circle cx="9" cy="6" r="2.1" />
      <circle cx="12" cy="14" r="2.1" />
    </>
  ),
  regenerate: (
    <path d="M16.8 3v5h-5M16.5 8A6.9 6.9 0 0 0 3.6 7m-.4 10v-5h5m-4.7 0A6.9 6.9 0 0 0 16.4 13" />
  ),
  attach: (
    <path d="M7.5 11.8 13.8 5.5a2.3 2.3 0 0 1 3.3 3.3l-7.8 7.8a4.5 4.5 0 0 1-6.4-6.4l8-8a3.4 3.4 0 0 1 4.8 0" />
  ),
  file: <path d="M4 2.5h7l5 5v10H4Zm7 0v5h5M7.5 11h5m-5 3h3" />,
  pin: <path d="m11 2 7 7m-2-2-4 4v3l-1 1-6-6 1-1h3l4-4M3 17l5-5" />,
  compare: (
    <>
      <rect x="2" y="3" width="6.5" height="14" rx="1.5" />
      <rect x="11.5" y="3" width="6.5" height="14" rx="1.5" />
    </>
  ),
  lock: (
    <>
      <rect x="4" y="8.5" width="12" height="9" rx="2" />
      <path d="M6.5 8.5V6a3.5 3.5 0 0 1 7 0v2.5M10 12v2" />
    </>
  ),
  search: (
    <>
      <circle cx="8.5" cy="8.5" r="5.8" />
      <path d="m13 13 4 4" />
    </>
  ),
  plan: <path d="M8 5h9M8 10h9M8 15h9M3 5h.5M3 10h.5M3 15h.5" />,
  download: <path d="M10 2v10m-4-4 4 4 4-4M3 13v4h14v-4" />,
  microphone: (
    <>
      <rect x="7" y="2" width="6" height="10" rx="3" />
      <path d="M4 9a6 6 0 0 0 12 0M10 15v3m-3 0h6" />
    </>
  ),
  agent: (
    <>
      <rect x="2.5" y="6" width="15" height="11" rx="4" />
      <path d="M7 10.5v2m6-2v2M10 6V3m-2 0h4" />
    </>
  ),
  activity: <path d="M2 10h4l2-6 4 12 2-6h4" />,
  clock: (
    <>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 5.5V10l3 2" />
    </>
  ),
  chevron: <path d="m7 4 6 6-6 6" />,
  warning: (
    <>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 6v4.5m0 3h.01" />
    </>
  ),
  external: <path d="M5 15 15 5M6 5h9v9" />,
  key: (
    <>
      <circle cx="7" cy="8" r="4" />
      <path d="m10 11 6 6m-3-3 2-2m0 4 2-2" />
    </>
  ),
  copy: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <path d="M4 13H3V4a1 1 0 0 1 1-1h9v1" />
    </>
  ),
  edit: (
    <>
      <path d="m4 16 1-4L14 3l3 3-9 9-4 1Z" />
      <path d="m12 5 3 3" />
    </>
  ),
  upload: (
    <>
      <path d="M10 13V3m-4 4 4-4 4 4" />
      <path d="M4 12v5h12v-5" />
    </>
  ),
  delete: (
    <>
      <path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6m4-6v6" />
    </>
  ),
  plus: <path d="M10 4v12M4 10h12" />,
  check: <path d="m4 10 4 4 8-8" />,
  close: <path d="m5 5 10 10M15 5 5 15" />,
  play: <path d="m6 3 11 7-11 7V3Z" />,
  pause: <path d="M7 4v12m6-12v12" />,
  stop: <path d="M5 5h10v10H5z" />,
};
export function ActionIcon({ kind }: { kind: keyof typeof paths }) {
  return (
    <svg
      className="action-icon"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[kind]}
    </svg>
  );
}
