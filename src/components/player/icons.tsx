/** Hairline player glyphs, 16px grid, drawn in currentColor. Decorative: buttons carry the labels. */

const base = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  "aria-hidden": true,
  focusable: false,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.25,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

export const PlayIcon = () => (
  <svg {...base}>
    <path d="M5 3.2v9.6L12.6 8z" fill="currentColor" />
  </svg>
);

export const PauseIcon = () => (
  <svg {...base}>
    <path d="M5.5 3.5v9M10.5 3.5v9" strokeWidth={1.8} />
  </svg>
);

export const PrevIcon = () => (
  <svg {...base}>
    <path d="M4 3.5v9" />
    <path d="M12.5 3.8v8.4L6 8z" fill="currentColor" />
  </svg>
);

export const NextIcon = () => (
  <svg {...base}>
    <path d="M12 3.5v9" />
    <path d="M3.5 3.8v8.4L10 8z" fill="currentColor" />
  </svg>
);

export const ShuffleIcon = () => (
  <svg {...base}>
    <path d="M2 4.5h2.4c1.4 0 2.2.6 3 1.9l1.2 2c.8 1.3 1.6 2.1 3 2.1H14" />
    <path d="M2 11.5h2.4c.9 0 1.5-.3 2.1-.9M9.5 5.4c.6-.6 1.2-.9 2.1-.9H14" />
    <path d="M12.3 2.8 14 4.5l-1.7 1.7M12.3 8.8 14 10.5l-1.7 1.7" />
  </svg>
);

export const RepeatIcon = ({ one = false }: { one?: boolean }) => (
  <svg {...base}>
    <path d="M3 7.5V6.3c0-1 .8-1.8 1.8-1.8H13" />
    <path d="M11.3 2.8 13 4.5l-1.7 1.7" />
    <path d="M13 8.5v1.2c0 1-.8 1.8-1.8 1.8H3" />
    <path d="M4.7 13.2 3 11.5l1.7-1.7" />
    {one && <path d="M7.4 7.1 8.3 6.6v3" strokeWidth={1.1} />}
  </svg>
);

export const VolumeIcon = ({ level }: { level: "muted" | "low" | "high" }) => (
  <svg {...base}>
    <path d="M2.5 6.2v3.6h2.4L8 12.5v-9L4.9 6.2z" fill="currentColor" strokeWidth={1} />
    {level === "muted" && <path d="m10.5 6 3.5 4M14 6l-3.5 4" />}
    {level !== "muted" && <path d="M10.4 6.1a2.7 2.7 0 0 1 0 3.8" />}
    {level === "high" && <path d="M12.2 4.4a5.1 5.1 0 0 1 0 7.2" />}
  </svg>
);

export const QueueIcon = () => (
  <svg {...base}>
    <path d="M2.5 4h11M2.5 8h11M2.5 12h6.5" />
    <path d="M11.5 10.3v3.4l2.6-1.7z" fill="currentColor" strokeWidth={1} />
  </svg>
);

export const PlusIcon = () => (
  <svg {...base}>
    <path d="M8 3v10M3 8h10" />
  </svg>
);

export const CheckIcon = () => (
  <svg {...base}>
    <path d="m3.5 8.5 3 3 6-7" />
  </svg>
);

/** Save mark. Outline when not saved; filled when `filled`. */
export const HeartIcon = ({ filled = false }: { filled?: boolean }) => (
  <svg {...base}>
    <path
      d="M8 13.2 3.1 8.5A2.9 2.9 0 0 1 7.2 4.4L8 5.2l.8-.8a2.9 2.9 0 0 1 4.1 4.1z"
      fill={filled ? "currentColor" : "none"}
    />
  </svg>
);
