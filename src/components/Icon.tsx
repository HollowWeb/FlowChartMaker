import type { ContainerType, ControlFlowType, FlowContainer } from "../types";

const PATHS = {
  play: <path d="M7 5l11 7-11 7z" />,
  step: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="3" />
      <path d="M8 10h8M8 14h5" />
    </>
  ),
  question: (
    <>
      <path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z" />
      <path d="M9.9 9.8a2.2 2.2 0 1 1 3.1 2c-.7.3-1 .8-1 1.5M12 16v.1" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="6" rx="7.5" ry="3" />
      <path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" />
    </>
  ),
  screen: (
    <>
      <rect x="3.5" y="4.5" width="17" height="12" rx="2" />
      <path d="M8.5 20h7" />
    </>
  ),
  input: <path d="M4 12h10M10 8l4 4-4 4M13 4.5h4a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-4" />,
  group: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="3" strokeDasharray="3.4 3" />
      <rect x="8" y="8" width="8" height="8" rx="2" />
    </>
  ),
  split: <path d="M4 12h5c3 0 3-6 6-6h5M9 12c3 0 3 6 6 6h5M17 3l3 3-3 3M17 15l3 3-3 3" />,
  combine: <path d="M4 6h5c3 0 3 6 6 6h5M4 18h5c3 0 3-6 6-6M17 9l3 3-3 3" />,
  error: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.3v.1" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.3l2.8 2.7L16 9.6" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6v.1" />
    </>
  ),
  ai: <path d="M10.5 5l1.9 5.1 5.1 1.9-5.1 1.9-1.9 5.1-1.9-5.1L3.5 12l5.1-1.9zM18.5 3.5v4M16.5 5.5h4" />,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" />,
  open: <path d="M13 5h6v6M19 5l-8 8M10 6H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-3" />,
  settings: (
    <>
      <path d="M4 7.5h8M17 7.5h3M4 16.500h3M12 16.500h8" />
      <circle cx="14.5" cy="7.5" r="2.5" />
      <circle cx="9.5" cy="16.5" r="2.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  back: <path d="M15 5l-7 7 7 7" />,
  down: <path d="M6 9l6 6 6-6" />,
  next: <path d="M4.5 12h15M13.5 6l6 6-6 6" />,
  checklist: <path d="M3.5 7.5l2 2L9 5.5M12.5 7.5h8M3.5 16.5l2 2 3.5-4M12.5 16.5h8" />,
  parallel: <path d="M4 7.5h15M16 4.5l3 3-3 3M4 16.5h15M16 13.5l3 3-3 3" />,
  loop: <path d="M5 11.5a7 7 0 0 1 12.2-4.2L20 10M20 4.5V10h-5.5M19 12.5a7 7 0 0 1-12.2 4.2L4 14M4 19.5V14h5.5" />,
  undo: <path d="M8 5L4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-3" />,
  redo: <path d="M16 5l4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h3" />,
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  arrange: (
    <>
      <rect x="3" y="9.5" width="6" height="5" rx="1.5" />
      <rect x="15" y="4" width="6" height="5" rx="1.5" />
      <rect x="15" y="15" width="6" height="5" rx="1.5" />
      <path d="M9 12h3M15 6.5h-1a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h1" />
    </>
  ),
  overview: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <rect x="12" y="11" width="6" height="5" rx="1" />
    </>
  ),
  edit: <path d="M5 19l.8-3.8L15.6 5.4a1.8 1.8 0 0 1 2.6 0l.4.4a1.8 1.8 0 0 1 0 2.6L8.8 18.2z" />,
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l.8 12h8.4L17 7" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  more: <path d="M5.5 12h.1M12 12h.1M18.5 12h.1" style={{ strokeWidth: 3 }} />,
  star: <path d="M12 4l2.4 5 5.6.8-4 3.9.9 5.5L12 16.6 7.1 19.2l.9-5.5-4-3.9 5.6-.8z" />,
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className ?? ""}`.trim()} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

const TYPE_ICONS: Record<ContainerType, IconName> = {
  step: "step",
  decision: "question",
  if_else: "question",
  group: "group",
  input: "input",
  output: "screen",
  external: "database",
  split: "split",
  multi_split: "split",
  combine: "combine",
  end: "check",
  ai: "ai",
};

export const iconForType = (type: ContainerType): IconName => TYPE_ICONS[type] ?? "step";

export const isStartStep = (step: Pick<FlowContainer, "title" | "metadata">) =>
  step.metadata?.system === "start" || step.title.toUpperCase() === "START";

export function iconForStep(step: Pick<FlowContainer, "title" | "containerType" | "color" | "metadata">): IconName {
  if (isStartStep(step)) {
    return "play";
  }
  if (step.containerType !== "end" && step.color === "red") {
    return "error";
  }
  return iconForType(step.containerType);
}

const CONNECTION_ICONS: Record<ControlFlowType, { name: IconName; className: string }> = {
  THEN: { name: "next", className: "tone-gray" },
  XOR: { name: "question", className: "tone-yellow" },
  OR: { name: "checklist", className: "tone-yellow" },
  AND: { name: "parallel", className: "tone-blue" },
  LOOP: { name: "loop", className: "tone-blue" },
  ERROR: { name: "error", className: "tone-red" },
};

export const iconForConnection = (type: ControlFlowType) => CONNECTION_ICONS[type] ?? CONNECTION_ICONS.THEN;
