import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ProjectHubView } from "./components/ProjectHubView";
import { EditorHeader } from "./components/EditorHeader";
import { MenuItem } from "./components/Menu";
import { Dialog } from "./components/Dialog";
import { Button } from "./components/Button";
import { WorkflowEditorView } from "./components/WorkflowEditorView";
import type { ConnectionDraft } from "./components/ConnectionForm";
import { AiChangeDialog } from "./components/AiChangeDialog";
import { FileLinkDialog, fileNameOf, type FileState, type LinkResult } from "./components/FileLinkDialog";
import { ProblemList } from "./components/ProblemList";
import { SettingsDialog } from "./components/SettingsDialog";
import { ChangesPanel, CheckPanel } from "./components/SidePanel";
import { api } from "./lib/tauri";
import {
  CANVAS_PADDING,
  NODE_HEIGHT,
  NODE_WIDTH,
  besideStep,
  estimateNodeHeight,
  layoutFlow,
  routeEdges,
  type EdgeRequest,
  type Rect,
} from "./lib/flowLayout";
import { edgeLabelWidth, readBranchLabel } from "./lib/connections";
import {
  AI_INSTRUCTIONS,
  EXAMPLE_FUNCTION_MAP,
  buildChangeRequest,
  parseFunctionMap,
  type FunctionMap,
  type FunctionMapResult,
} from "./lib/functionMap";
import {
  canonicalMap,
  isUntouched,
  mergeMaps,
  prepareNewMap,
  prepareUpdate,
  stepKeys,
  syncStep,
  toFunctionMap,
  writeFunctionMap,
  type AppMap,
  type MapChange,
} from "./lib/mapChanges";
import { checkMap, openedMapOf, sameName, type Finding } from "./lib/mapChecks";
import { applySettings, readSettings } from "./lib/applySettings";
import { mapSizes, type Settings } from "./lib/settings";
import type {
  AppStateSnapshot,
  CommentStatus,
  CommentTargetType,
  ContainerColor,
  ContainerInput,
  ContainerType,
  ControlFlowType,
  DeleteChallengeResponse,
  FlowComment,
  FlowConnection,
  FlowContainer,
  MergeLogicType,
  MergeNode,
} from "./types";

const DEFAULT_SNAPSHOT: AppStateSnapshot = {
  projects: [],
  workflows: [],
  containers: [],
  connections: [],
  importSources: [],
  containerTemplates: [],
  mergeNodes: [],
  comments: [],
  workflowFiles: [],
};

const FLOW_CONTROL_TYPES: ContainerType[] = ["split", "combine", "if_else", "multi_split", "end"];
const STEP_CONTAINER_TYPES: ContainerType[] = ["step", "decision", "group", "input", "output", "external", "ai"];
const CONTAINER_COLORS: ContainerColor[] = ["blue", "green", "yellow", "purple", "red", "orange", "gray"];
const CONTROL_FLOW_TYPES: ControlFlowType[] = ["THEN", "AND", "OR", "XOR", "LOOP", "ERROR"];
const MERGE_LOGIC_TYPES: MergeLogicType[] = ["AND", "OR", "XOR"];
const COLOR_MEANINGS: Record<ContainerColor, string> = {
  blue: "Blue: normal step",
  green: "Green: start or input",
  yellow: "Yellow: decision",
  purple: "Purple: AI step",
  red: "Red: error handling",
  orange: "Orange: external system",
  gray: "Gray: optional helper",
};

const CONNECTION_TYPE_LABELS: Record<ControlFlowType, string> = {
  THEN: "Next step: always goes on",
  XOR: "Choice: only one path is taken",
  OR: "Options: one or more paths",
  AND: "Parallel: all paths run",
  LOOP: "Loop: goes back to a step",
  ERROR: "Error: when the step fails",
};

const FLOW_NODE_LABELS: Record<ContainerType, string> = {
  step: "Step",
  decision: "Decision",
  group: "Group",
  input: "Input",
  output: "Output",
  external: "External system",
  split: "Split",
  combine: "Combine",
  if_else: "If / else",
  multi_split: "Split many ways",
  end: "End",
  ai: "AI step",
};

const COLOR_BY_TYPE: Record<ContainerType, ContainerColor> = {
  step: "blue",
  decision: "yellow",
  group: "gray",
  input: "green",
  output: "purple",
  external: "orange",
  split: "yellow",
  combine: "purple",
  if_else: "yellow",
  multi_split: "orange",
  end: "red",
  ai: "purple",
};

/** Details only an AI step has. */
const AI_DETAILS = ["model", "prompt", "input", "output"];
/** Details of a step that the form can change. */
const STEP_DETAILS = ["source", "opensMap", ...AI_DETAILS];

/** Short names for lists of changes, such as "Choice" for XOR. */
const typeName = (value: string) =>
  FLOW_NODE_LABELS[value as ContainerType] ?? CONNECTION_TYPE_LABELS[value as ControlFlowType]?.split(":")[0] ?? value;

/** Connections out of a decision are choices unless said otherwise. */
const usualConnectionType = (from: FlowContainer | undefined): ControlFlowType => (from?.containerType === "decision" ? "XOR" : "THEN");

type StarterTemplateId = "blank" | "approval" | "intake";

interface StarterTemplateContainer {
  title: string;
  description: string;
  containerType: ContainerType;
  color: ContainerColor;
}

interface StarterTemplate {
  id: StarterTemplateId;
  name: string;
  description: string;
  workflowName?: string;
  workflowDescription?: string;
  containers: StarterTemplateContainer[];
  connections: Array<{ fromIndex: number; toIndex: number; controlFlowType: ControlFlowType; label?: string }>;
}

const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: "blank",
    name: "Blank project",
    description: "Start with an empty project and create the first map yourself.",
    containers: [],
    connections: [],
  },
  {
    id: "approval",
    name: "Approval workflow",
    description: "Request intake, approval decision, approved output, and revision path.",
    workflowName: "Approval Workflow",
    workflowDescription: "Starter flow for reviewing and approving a request.",
    containers: [
      { title: "Receive Request", description: "Capture request details.", containerType: "input", color: "green" },
      { title: "Review Request", description: "Check policy, context, and owner.", containerType: "step", color: "blue" },
      { title: "Approved?", description: "Choose approval or revision.", containerType: "decision", color: "yellow" },
      { title: "Publish Approval", description: "Notify stakeholders of approval.", containerType: "output", color: "purple" },
      { title: "Request Changes", description: "Send the requester revision notes.", containerType: "step", color: "orange" },
      { title: "END", description: "", containerType: "end", color: "gray" },
    ],
    connections: [
      { fromIndex: 0, toIndex: 1, controlFlowType: "THEN" },
      { fromIndex: 1, toIndex: 2, controlFlowType: "THEN" },
      { fromIndex: 2, toIndex: 3, controlFlowType: "XOR", label: "approved" },
      { fromIndex: 2, toIndex: 4, controlFlowType: "XOR", label: "needs changes" },
      { fromIndex: 3, toIndex: 5, controlFlowType: "THEN" },
      { fromIndex: 4, toIndex: 1, controlFlowType: "LOOP", label: "sent again" },
    ],
  },
  {
    id: "intake",
    name: "Customer intake",
    description: "Qualify a customer request, route support paths, and close with an outcome.",
    workflowName: "Customer Intake",
    workflowDescription: "Starter flow for triage and routing.",
    containers: [
      { title: "Capture Details", description: "Collect customer request data.", containerType: "input", color: "green" },
      { title: "Classify Request", description: "Determine urgency and request type.", containerType: "decision", color: "yellow" },
      { title: "Handle Standard Case", description: "Resolve through normal support flow.", containerType: "step", color: "blue" },
      { title: "Escalate", description: "Send urgent cases to a specialist.", containerType: "step", color: "red" },
      { title: "Send Outcome", description: "Confirm next steps to the customer.", containerType: "output", color: "purple" },
      { title: "END", description: "", containerType: "end", color: "gray" },
    ],
    connections: [
      { fromIndex: 0, toIndex: 1, controlFlowType: "THEN" },
      { fromIndex: 1, toIndex: 2, controlFlowType: "XOR", label: "standard" },
      { fromIndex: 1, toIndex: 3, controlFlowType: "XOR", label: "urgent" },
      { fromIndex: 2, toIndex: 4, controlFlowType: "THEN" },
      { fromIndex: 3, toIndex: 4, controlFlowType: "THEN" },
      { fromIndex: 4, toIndex: 5, controlFlowType: "THEN" },
    ],
  },
];

type Notice = { kind: "info" | "error"; message: string } | null;
type AppView = "projects" | "editor";
type OutputPort = "default" | "true" | "false";

function resolveOutputPortFromLabel(label: string | null | undefined, fromContainerType?: ContainerType): OutputPort {
  if (fromContainerType !== "if_else") {
    return "default";
  }
  return readBranchLabel(label).path === "else" ? "false" : "true";
}

/** While a step is dragged, it snaps to the height where one of its lines becomes straight (in pixels on screen). */
const SNAP_DISTANCE = 8;

function outputAnchorY(
  nodeRect: DOMRect,
  stageTop: number,
  zoomScale: number,
  containerType: ContainerType,
  outputPort: OutputPort,
): number {
  if (containerType === "if_else") {
    if (outputPort === "true") {
      return (nodeRect.top + nodeRect.height * 0.35 - stageTop) / zoomScale;
    }
    if (outputPort === "false") {
      return (nodeRect.top + nodeRect.height * 0.65 - stageTop) / zoomScale;
    }
  }
  return (nodeRect.top + nodeRect.height / 2 - stageTop) / zoomScale;
}

interface PositionedNode {
  container: FlowContainer;
  x: number;
  y: number;
  seeded: boolean;
}

const toLayoutEdge = (link: FlowConnection) => ({
  from: link.fromContainerId,
  to: link.toContainerId,
  type: link.controlFlowType,
  labelWidth: edgeLabelWidth(link),
});

interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  labelWidth?: number;
  controlFlowType: ControlFlowType;
  label: string | null;
  path: string;
  labelX: number;
  labelY: number;
  labelMaxWidth: number;
}

interface CanvasMergeJunction {
  id: string;
  targetContainerId: string;
  x: number;
  y: number;
  mergeLogicType: "AND" | "OR" | "XOR" | "MIXED";
  label: string;
  incomingCount: number;
  explicit: boolean;
}

interface MiniMapNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  selected: boolean;
}

interface MiniMapViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ConnectionDragPreview {
  fromContainerId: string;
  outputPort: OutputPort;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  targetContainerId: string | null;
}

interface HistoryCommand {
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

interface CommandPaletteItem {
  id: string;
  label: string;
  hint: string;
  disabled?: boolean;
  run: () => void;
}

interface ContextMenuState {
  kind: "container" | "connection";
  targetId: string;
  x: number;
  y: number;
}

interface DeleteDialogState {
  kind: "project" | "workflow";
  id: string;
  name: string;
  challenge: DeleteChallengeResponse;
  inputCode: string;
  impactLines: string[];
  error: string | null;
}

interface ProjectModalState {
  mode: "create" | "edit";
  projectId?: string;
  templateId?: StarterTemplateId;
}

interface WorkflowCreateModalState {
  /** Set when renaming a map instead of creating one. */
  id?: string;
  name: string;
  description: string;
  /** Created for a step that opens it, so there is a way back to that step's map. */
  fromStep?: boolean;
}

interface MergeNodeModalState {
  id: string | null;
  targetContainerId: string;
  mergeLogicType: MergeLogicType;
  label: string;
}

interface CommentModalState {
  id: string | null;
  targetType: CommentTargetType;
  targetId: string;
  author: string;
  source: string;
  body: string;
  status: CommentStatus;
  parentCommentId: string | null;
}

const normalizeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function App() {
  const [view, setView] = useState<AppView>("projects");
  const [snapshot, setSnapshot] = useState<AppStateSnapshot>(DEFAULT_SNAPSHOT);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>("");
  const [selectedContainerId, setSelectedContainerId] = useState<string>("");
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>("");
  const [connectionDraft, setConnectionDraft] = useState<ConnectionDraft>({ id: "", controlFlowType: "THEN", label: "" });
  const [collapsedContainerIds, setCollapsedContainerIds] = useState<Set<string>>(new Set());
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [canvasPan, setCanvasPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [nodePositionOverrides, setNodePositionOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusyState] = useState<boolean>(false);
  /** Same as busy, but up to date right away, so the file sync never runs in the middle of a change. */
  const busyRef = useRef<boolean>(false);
  const setBusy = (value: boolean) => {
    busyRef.current = value;
    setBusyState(value);
  };
  const [projectName, setProjectName] = useState<string>("");
  const [projectDescription, setProjectDescription] = useState<string>("");

  const [containerDraft, setContainerDraft] = useState<ContainerInput>({
    workflowId: "",
    parentContainerId: null,
    title: "",
    description: "",
    containerType: "step",
    color: "blue",
    metadata: {},
  });
  const [importText, setImportText] = useState<string>("");
  const [replaceOnImport, setReplaceOnImport] = useState<boolean>(false);
  const importCheck = useMemo(() => (importText.trim() ? parseFunctionMap(importText) : null), [importText]);
  const fitWhenReadyRef = useRef<string | null>(null);
  /** File the text in the import dialog came from, and whether to stay linked to it. */
  const [importPath, setImportPath] = useState<string | null>(null);
  const [linkOnImport, setLinkOnImport] = useState<boolean>(false);
  const [checkOpen, setCheckOpen] = useState<boolean>(false);
  const [mapUpdate, setMapUpdate] = useState<{ title: string; changes: MapChange[] } | null>(null);
  const [aiDialog, setAiDialog] = useState<{ fixProblems: boolean } | null>(null);
  const [fileDialogOpen, setFileDialogOpen] = useState<boolean>(false);
  const [fileState, setFileState] = useState<FileState>({ kind: "ok" });
  /** The linked file as last read. */
  const linkedFileRef = useRef<{ text: string; stamp: string; map: FunctionMapResult; seen: number } | null>(null);
  const lastSyncRef = useRef<string>("");
  /** Maps to go back to, after opening one from a step. */
  const [mapTrail, setMapTrail] = useState<string[]>([]);
  const [transferDialog, setTransferDialog] = useState<"import" | "export" | null>(null);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [newStepId, setNewStepId] = useState<string | null>(null);
  const bottomBarRef = useRef<HTMLDivElement | null>(null);

  const [reuseSourceProjectId, setReuseSourceProjectId] = useState<string>("");
  const [reuseSourceWorkflowId, setReuseSourceWorkflowId] = useState<string>("");
  const [reuseName, setReuseName] = useState<string>("");
  const [reuseNotes, setReuseNotes] = useState<string>("");
  const [templateName, setTemplateName] = useState<string>("");
  const [projectTemplateId, setProjectTemplateId] = useState<StarterTemplateId>("blank");
  // Core declutter: keep strict gate disabled so hidden validation does not block editing.
  const [canvasEdges, setCanvasEdges] = useState<CanvasEdge[]>([]);
  const [canvasMergeJunctions, setCanvasMergeJunctions] = useState<CanvasMergeJunction[]>([]);
  const [miniMapNodes, setMiniMapNodes] = useState<MiniMapNode[]>([]);
  const [miniMapViewport, setMiniMapViewport] = useState<MiniMapViewport | null>(null);
  const [miniMapVisible, setMiniMapVisible] = useState<boolean>(false);
  const [connectionDragPreview, setConnectionDragPreview] = useState<ConnectionDragPreview | null>(null);
  const [hoveredConnectionId, setHoveredConnectionId] = useState<string | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<DeleteDialogState | null>(null);
  const [projectModal, setProjectModal] = useState<ProjectModalState | null>(null);
  const [workflowCreateModal, setWorkflowCreateModal] = useState<WorkflowCreateModalState | null>(null);
  const [mergeNodeModal, setMergeNodeModal] = useState<MergeNodeModalState | null>(null);
  const [commentModal, setCommentModal] = useState<CommentModalState | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [commandQuery, setCommandQuery] = useState<string>("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [commentFilter, setCommentFilter] = useState<"all" | "open" | "resolved">("open");
  const [commentSearch, setCommentSearch] = useState<string>("");
  const [saveState, setSaveState] = useState<"saving" | "saved" | "error">("saved");
  const [, setLastActionLabel] = useState<string>("");
  const [undoCount, setUndoCount] = useState<number>(0);
  const [redoCount, setRedoCount] = useState<number>(0);

  const canvasPanDragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const startProvisionedWorkflowIds = useRef<Set<string>>(new Set());
  const startEnsureInFlight = useRef<Set<string>>(new Set());
  const nodeDragRef = useRef<
    { id: string; startClientX: number; startClientY: number; originX: number; originY: number; currentX: number; currentY: number; moved: boolean } | null
  >(null);
  const suppressNodeClickRef = useRef<boolean>(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasViewportRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const autosaveTimerRef = useRef<number | null>(null);
  const autosaveRetryRef = useRef<(() => Promise<void>) | null>(null);
  const historyRef = useRef<{ undo: HistoryCommand[]; redo: HistoryCommand[] }>({ undo: [], redo: [] });
  /** Old id -> new id of everything that undo or redo created again, so older undo steps still find it. */
  const replacedIdsRef = useRef(new Map<string, string>());
  const historyBusyRef = useRef<boolean>(false);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const contextMenuOpenerRef = useRef<HTMLElement | null>(null);
  const [showShortcutHelp, setShowShortcutHelp] = useState<boolean>(false);
  const [settings, setSettings] = useState<Settings>(readSettings);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  /** Counts up when the window got another scale and the map has to be fitted again. */
  const [scaleChanges, setScaleChanges] = useState<number>(0);

  const selectedProject = snapshot.projects.find((project) => project.id === selectedProjectId) ?? null;
  const workflowsInProject = useMemo(
    () => snapshot.workflows.filter((workflow) => workflow.projectId === selectedProjectId),
    [snapshot.workflows, selectedProjectId],
  );
  const selectedWorkflow = snapshot.workflows.find((workflow) => workflow.id === selectedWorkflowId) ?? null;
  const containersInWorkflow = useMemo(
    () =>
      snapshot.containers
        .filter((container) => container.workflowId === selectedWorkflowId)
        .sort((a, b) => a.positionIndex - b.positionIndex),
    [snapshot.containers, selectedWorkflowId],
  );
  const connectionsInWorkflow = useMemo(
    () => snapshot.connections.filter((connection) => connection.workflowId === selectedWorkflowId),
    [snapshot.connections, selectedWorkflowId],
  );
  const mergeNodesInWorkflow = useMemo(
    () => snapshot.mergeNodes.filter((node) => node.workflowId === selectedWorkflowId),
    [snapshot.mergeNodes, selectedWorkflowId],
  );
  const commentsInWorkflow = useMemo(
    () => snapshot.comments.filter((comment) => comment.workflowId === selectedWorkflowId),
    [snapshot.comments, selectedWorkflowId],
  );
  const commentCountByContainer = useMemo(() => {
    const map = new Map<string, number>();
    for (const comment of commentsInWorkflow) {
      if (comment.targetType !== "container") {
        continue;
      }
      map.set(comment.targetId, (map.get(comment.targetId) ?? 0) + 1);
    }
    return map;
  }, [commentsInWorkflow]);
  const commentCountByConnection = useMemo(() => {
    const map = new Map<string, number>();
    for (const comment of commentsInWorkflow) {
      if (comment.targetType !== "connection") {
        continue;
      }
      map.set(comment.targetId, (map.get(comment.targetId) ?? 0) + 1);
    }
    return map;
  }, [commentsInWorkflow]);
  const filteredComments = useMemo(() => {
    const query = commentSearch.trim().toLowerCase();
    return commentsInWorkflow.filter((comment) => {
      if (commentFilter !== "all" && comment.status !== commentFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        comment.body.toLowerCase().includes(query) ||
        comment.author.toLowerCase().includes(query) ||
        comment.source.toLowerCase().includes(query)
      );
    });
  }, [commentsInWorkflow, commentFilter, commentSearch]);
  const selectedContainer = containersInWorkflow.find((container) => container.id === selectedContainerId) ?? null;
  const selectedConnection = connectionsInWorkflow.find((connection) => connection.id === selectedConnectionId) ?? null;
  const appMap: AppMap | null = selectedWorkflow && {
    workflow: selectedWorkflow,
    steps: containersInWorkflow,
    connections: connectionsInWorkflow,
    mergeNodes: mergeNodesInWorkflow,
  };
  const linkedFile = snapshot.workflowFiles.find((file) => file.workflowId === selectedWorkflowId) ?? null;
  const findings = useMemo(
    () =>
      checkMap(containersInWorkflow, connectionsInWorkflow, {
        mapName: selectedWorkflow?.name,
        maps: workflowsInProject.map((workflow) => ({
          name: workflow.name,
          opens: snapshot.containers.filter((step) => step.workflowId === workflow.id).map(openedMapOf).filter(Boolean),
        })),
      }),
    [containersInWorkflow, connectionsInWorkflow, selectedWorkflow?.name, workflowsInProject, snapshot.containers],
  );
  /** Problems are always marked on the map; hints only while the check is open. */
  const findingByStep = useMemo(() => {
    const map = new Map<string, Finding>();
    for (const finding of findings) {
      if (finding.stepId && !map.has(finding.stepId) && (finding.level === "problem" || checkOpen)) {
        map.set(finding.stepId, finding);
      }
    }
    return map;
  }, [findings, checkOpen]);
  /** Where the changes that just came in are on the map. */
  const mapMarks = useMemo(() => {
    const keys = stepKeys(containersInWorkflow);
    const idOf = new Map([...keys].map(([id, key]) => [key, id]));
    const steps = new Map<string, "new" | "changed">();
    const connections = new Map<MapChange, string>();
    for (const change of mapUpdate?.changes ?? []) {
      const stepId = change.stepId && (idOf.get(change.stepId) ?? change.stepId);
      if (stepId && change.kind !== "removed") {
        steps.set(stepId, change.kind);
      }
      const { from, to, controlFlowType } = change.connection ?? {};
      const connection = connectionsInWorkflow.find(
        (link) =>
          keys.get(link.fromContainerId) === from && keys.get(link.toContainerId) === to && link.controlFlowType === controlFlowType,
      );
      if (connection) {
        connections.set(change, connection.id);
      }
    }
    return { idOf, steps, connections, connectionIds: new Set(connections.values()) };
  }, [mapUpdate, containersInWorkflow, connectionsInWorkflow]);
  const sidePanelOpen = Boolean(selectedWorkflow && (mapUpdate || checkOpen));
  const connectionIsDirty = Boolean(
    selectedConnection &&
      connectionDraft.id === selectedConnection.id &&
      (connectionDraft.controlFlowType !== selectedConnection.controlFlowType ||
        connectionDraft.label.trim() !== (selectedConnection.label ?? "")),
  );
  /** Only one thing is chosen at a time: a step or a connection. An empty id closes the form. */
  const selectStep = (id: string) => {
    setSelectedContainerId(id);
    setSelectedConnectionId("");
  };
  const selectConnection = (id: string) => {
    setSelectedContainerId("");
    setSelectedConnectionId(id);
  };
  const startContainerId =
    containersInWorkflow.find(
      (container) =>
        (container.metadata?.system as string | undefined) === "start" || container.title.toUpperCase() === "START",
    )?.id ?? null;
  const workflowHasStartContainer = containersInWorkflow.some(
    (container) =>
      (container.metadata?.system as string | undefined) === "start" || container.title.toUpperCase() === "START",
  );
  const isStartContainerSelected = Boolean(
    selectedContainer &&
      ((selectedContainer.metadata?.system as string | undefined) === "start" ||
        selectedContainer.title.toUpperCase() === "START"),
  );
  const stepIsDirty = Boolean(
    selectedContainer &&
      !isStartContainerSelected &&
      (containerDraft.title !== selectedContainer.title ||
        (containerDraft.description ?? "") !== (selectedContainer.description ?? "") ||
        containerDraft.containerType !== selectedContainer.containerType ||
        containerDraft.color !== selectedContainer.color ||
        (containerDraft.parentContainerId ?? null) !== selectedContainer.parentContainerId ||
        STEP_DETAILS.some((name) => (containerDraft.metadata?.[name] ?? "") !== (selectedContainer.metadata?.[name] ?? ""))),
  );
  const sourceWorkflows = snapshot.workflows.filter((workflow) => workflow.projectId === reuseSourceProjectId);
  const containerTemplates = snapshot.containerTemplates;

  const containerById = useMemo(() => {
    const map = new Map<string, FlowContainer>();
    for (const container of containersInWorkflow) {
      map.set(container.id, container);
    }
    return map;
  }, [containersInWorkflow]);

  const childMap = useMemo(() => {
    const map = new Map<string | null, FlowContainer[]>();
    for (const container of containersInWorkflow) {
      const key = container.parentContainerId ?? null;
      const list = map.get(key) ?? [];
      list.push(container);
      map.set(key, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => a.positionIndex - b.positionIndex);
    }
    return map;
  }, [containersInWorkflow]);

  const canvasLayout = useMemo(() => {
    const hiddenByCollapse = new Set<string>();
    const hideChildren = (containerId: string) => {
      for (const child of childMap.get(containerId) ?? []) {
        if (!hiddenByCollapse.has(child.id)) {
          hiddenByCollapse.add(child.id);
          hideChildren(child.id);
        }
      }
    };
    for (const collapsedId of collapsedContainerIds) {
      hideChildren(collapsedId);
    }

    // Stored x/y wins; steps without a position get the automatic layout.
    const visible = containersInWorkflow
      .filter((container) => !hiddenByCollapse.has(container.id))
      .sort((a, b) => a.positionIndex - b.positionIndex);
    const seededPositions = visible.some((container) => container.x == null || container.y == null)
      ? layoutFlow(
          visible.map((container) => ({ id: container.id, height: estimateNodeHeight(container) })),
          connectionsInWorkflow.map(toLayoutEdge),
          startContainerId ?? undefined,
        )
      : null;
    const nodes: PositionedNode[] = [];
    let maxX = 0;
    let maxY = 0;
    for (const container of visible) {
      const hasStored = container.x != null && container.y != null;
      const seededPosition = seededPositions?.get(container.id);
      const x = hasStored ? (container.x as number) : seededPosition?.x ?? CANVAS_PADDING;
      const y = hasStored ? (container.y as number) : seededPosition?.y ?? CANVAS_PADDING;
      nodes.push({ container, x, y, seeded: !hasStored });
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    const width = Math.max(640, maxX + NODE_WIDTH + CANVAS_PADDING);
    const height = Math.max(480, maxY + NODE_HEIGHT + CANVAS_PADDING);
    return { nodes, width, height };
  }, [childMap, collapsedContainerIds, connectionsInWorkflow, containersInWorkflow, startContainerId, settings]);

  const positionedNodes = canvasLayout.nodes;
  const canvasStageSize = useMemo(
    () => ({ width: canvasLayout.width, height: canvasLayout.height }),
    [canvasLayout.width, canvasLayout.height],
  );

  const positionedNodeById = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    for (const node of positionedNodes) {
      map.set(node.container.id, node);
    }
    return map;
  }, [positionedNodes]);

  const visibleContainerIds = useMemo(
    () => positionedNodes.map((node) => node.container.id),
    [positionedNodes],
  );

  const syncHistoryCounts = () => {
    setUndoCount(historyRef.current.undo.length);
    setRedoCount(historyRef.current.redo.length);
  };

  const scheduleAutosaveStatus = () => {
    setSaveState("saving");
    if (autosaveTimerRef.current != null) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(async () => {
      try {
        await api.getAppState();
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    }, 550);
  };

  function latestId(id: string): string;
  function latestId(id: string | null): string | null;
  function latestId(id: string | null) {
    let current = id;
    while (current !== null && replacedIdsRef.current.has(current)) {
      current = replacedIdsRef.current.get(current) ?? null;
    }
    return current;
  }

  const replaceId = (id: string, newId: string) => replacedIdsRef.current.set(latestId(id), newId);

  const pushHistoryCommand = (command: HistoryCommand) => {
    if (historyBusyRef.current) {
      return;
    }
    historyRef.current.undo.push(command);
    if (historyRef.current.undo.length > 100) {
      historyRef.current.undo.shift();
    }
    historyRef.current.redo = [];
    setLastActionLabel(command.label);
    syncHistoryCounts();
    scheduleAutosaveStatus();
  };

  useEffect(() => {
    historyRef.current.undo = [];
    historyRef.current.redo = [];
    syncHistoryCounts();
  }, [selectedProjectId, selectedWorkflowId]);

  const refresh = async (
    infoMessage?: string,
    options: { preferredProjectId?: string; preferredWorkflowId?: string } = {},
  ) => {
    setBusy(true);
    try {
      const data = await api.getAppState();
      setSnapshot(data);

      const hasPreferredProject =
        options.preferredProjectId != null && data.projects.some((project) => project.id === options.preferredProjectId);
      const hasCurrentProject = data.projects.some((project) => project.id === selectedProjectId);
      const nextProjectId = hasPreferredProject
        ? options.preferredProjectId ?? ""
        : hasCurrentProject
          ? selectedProjectId
          : data.projects[0]?.id ?? "";
      setSelectedProjectId(nextProjectId);

      const projectWorkflows = data.workflows.filter((workflow) => workflow.projectId === nextProjectId);
      const hasPreferredWorkflow =
        options.preferredWorkflowId != null && projectWorkflows.some((workflow) => workflow.id === options.preferredWorkflowId);
      const hasCurrentWorkflow = projectWorkflows.some((workflow) => workflow.id === selectedWorkflowId);
      const nextWorkflowId = hasPreferredWorkflow
        ? options.preferredWorkflowId ?? ""
        : hasCurrentWorkflow
          ? selectedWorkflowId
          : projectWorkflows[0]?.id ?? "";
      setSelectedWorkflowId(nextWorkflowId);

      setSelectedContainerId((id) => (data.containers.some((container) => container.id === id) ? id : ""));
      if (view === "editor" && !nextProjectId) {
        setView("projects");
      }

      if (nextWorkflowId) {
        setContainerDraft((old) => ({ ...old, workflowId: nextWorkflowId }));
      }
      if (infoMessage) {
        setNotice({ kind: "info", message: infoMessage });
      }
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    refresh().catch(() => undefined);
  }, []);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current != null) {
        window.clearTimeout(autosaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!notice || notice.kind !== "info") {
      return;
    }
    const timeout = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    setProjectName(selectedProject?.name ?? "");
    setProjectDescription(selectedProject?.description ?? "");
  }, [selectedProject?.id]);

  useEffect(() => {
    setContainerDraft((old) => ({ ...old, workflowId: selectedWorkflowId }));
    setConnectionDragPreview(null);
    setHoveredConnectionId(null);
    setSelectedConnectionId("");
    setConnectFromId(null);
    setMapUpdate(null);
    closeContextMenu(false);
  }, [selectedWorkflowId]);

  useEffect(() => {
    if (selectedConnection) {
      setConnectionDraft({
        id: selectedConnection.id,
        controlFlowType: selectedConnection.controlFlowType,
        label: selectedConnection.label ?? "",
      });
    }
  }, [selectedConnection?.id, selectedConnection?.controlFlowType, selectedConnection?.label]);

  useEffect(() => {
    closeContextMenu(false);
  }, [view]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }
    const menu = contextMenuRef.current;
    window.requestAnimationFrame(() => {
      const firstButton = menu?.querySelector<HTMLButtonElement>("button:not(:disabled)");
      firstButton?.focus();
    });
    const onPointerDown = (event: PointerEvent) => {
      if (!menu?.contains(event.target as Node)) {
        closeContextMenu();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [contextMenu]);

  useEffect(() => {
    if (selectedContainer) {
      setContainerDraft({
        workflowId: selectedContainer.workflowId,
        parentContainerId: selectedContainer.parentContainerId,
        title: selectedContainer.title,
        description: selectedContainer.description,
        containerType: selectedContainer.containerType,
        color: selectedContainer.color,
        positionIndex: selectedContainer.positionIndex,
        metadata: selectedContainer.metadata ?? {},
      });
    }
    // Follows the stored values, so the form is also right after saving and undo.
  }, [
    selectedContainer?.id,
    selectedContainer?.title,
    selectedContainer?.description,
    selectedContainer?.containerType,
    selectedContainer?.color,
    selectedContainer?.parentContainerId,
    selectedContainer?.positionIndex,
    JSON.stringify(selectedContainer?.metadata),
  ]);

  // A map the app arranged itself follows new sizes and spacing. Steps the user has moved stay where they are.
  const arrangedForRef = useRef(settings);
  useEffect(() => {
    const isNew = arrangedForRef.current.textSize !== settings.textSize || arrangedForRef.current.spacing !== settings.spacing;
    arrangedForRef.current = settings;
    if (isNew && view === "editor" && appMap && appMap.steps.length > 1 && isUntouched(toFunctionMap(appMap))) {
      fitWhenReadyRef.current = selectedWorkflowId;
      void autoArrangeCanvas(true);
    }
  }, [settings]);

  // Both of these run before the screen is painted, so a map never shows up in the wrong place first.
  useLayoutEffect(() => {
    if (view === "editor") {
      setCanvasPan({ x: 0, y: 0 });
      fitWhenReadyRef.current = selectedWorkflowId;
    }
  }, [selectedWorkflowId, view]);

  useEffect(() => {
    if (
      !selectedWorkflowId ||
      workflowHasStartContainer ||
      startProvisionedWorkflowIds.current.has(selectedWorkflowId) ||
      startEnsureInFlight.current.has(selectedWorkflowId)
    ) {
      return;
    }
    startEnsureInFlight.current.add(selectedWorkflowId);
    const ensureStart = async () => {
      try {
        await api.createContainer({
          workflowId: selectedWorkflowId,
          parentContainerId: null,
          title: "START",
          description: "Entry point for this map",
          containerType: "step",
          color: "green",
          positionIndex: 0,
          metadata: { system: "start", fixed: true },
        });
        startProvisionedWorkflowIds.current.add(selectedWorkflowId);
        await refresh("START added to map.");
      } catch (error) {
        setNotice({ kind: "error", message: normalizeError(error) });
      } finally {
        startEnsureInFlight.current.delete(selectedWorkflowId);
      }
    };
    void ensureStart();
  }, [selectedWorkflowId, workflowHasStartContainer]);

  const drawEdges = useCallback(() => {
    if (!stageRef.current) {
      setCanvasEdges([]);
      return;
    }
    const stageRect = stageRef.current.getBoundingClientRect();
    const zoomScale = Math.max(0.1, zoomPercent / 100);
    const edges: EdgeRequest[] = [];
    const cards = new Map<string, Rect>();
    for (const container of containersInWorkflow) {
      const rect = nodeRefs.current[container.id]?.getBoundingClientRect();
      if (rect) {
        cards.set(container.id, {
          left: (rect.left - stageRect.left) / zoomScale,
          top: (rect.top - stageRect.top) / zoomScale,
          right: (rect.right - stageRect.left) / zoomScale,
          bottom: (rect.bottom - stageRect.top) / zoomScale,
        });
      }
    }
    for (const connection of connectionsInWorkflow) {
      const fromEl = nodeRefs.current[connection.fromContainerId];
      const toEl = nodeRefs.current[connection.toContainerId];
      if (!fromEl || !toEl) {
        continue;
      }
      const fromContainer = containersInWorkflow.find((item) => item.id === connection.fromContainerId);
      const fromContainerType = fromContainer?.containerType ?? "step";
      const outputPort = resolveOutputPortFromLabel(connection.label, fromContainerType);
      const fromRect = fromEl.getBoundingClientRect();
      const source = cards.get(connection.fromContainerId);
      const target = cards.get(connection.toContainerId);
      if (!source || !target) {
        continue;
      }
      edges.push({
        id: connection.id,
        from: connection.fromContainerId,
        to: connection.toContainerId,
        x1: source.right,
        y1: outputAnchorY(fromRect, stageRect.top, zoomScale, fromContainerType, outputPort),
        x2: target.left,
        y2: (target.top + target.bottom) / 2,
        labelWidth: edgeLabelWidth(connection),
      });
    }
    const routes = routeEdges(edges, cards);
    const connectionById = new Map(connectionsInWorkflow.map((connection) => [connection.id, connection]));
    setCanvasEdges(
      edges.flatMap((edge) => {
        const route = routes.get(edge.id);
        const connection = connectionById.get(edge.id);
        return route && connection
          ? [{ ...edge, ...route, controlFlowType: connection.controlFlowType, label: connection.label }]
          : [];
      }),
    );
  }, [connectionsInWorkflow, containersInWorkflow, zoomPercent, settings]);

  const drawMergeJunctions = useCallback(() => {
    if (!stageRef.current) {
      setCanvasMergeJunctions([]);
      return;
    }
    const stageRect = stageRef.current.getBoundingClientRect();
    const junctionZoomScale = Math.max(0.1, zoomPercent / 100);
    const incomingMap = new Map<string, FlowConnection[]>();
    for (const connection of connectionsInWorkflow) {
      const list = incomingMap.get(connection.toContainerId) ?? [];
      list.push(connection);
      incomingMap.set(connection.toContainerId, list);
    }

    const mergeByTarget = new Map<string, MergeNode>();
    for (const mergeNode of mergeNodesInWorkflow) {
      mergeByTarget.set(mergeNode.targetContainerId, mergeNode);
    }

    const junctions: CanvasMergeJunction[] = [];
    for (const [targetContainerId, incomingConnections] of incomingMap.entries()) {
      if (incomingConnections.length < 2) {
        continue;
      }
      const nodeEl = nodeRefs.current[targetContainerId];
      if (!nodeEl) {
        continue;
      }
      const nodeRect = nodeEl.getBoundingClientRect();
      const explicitMerge = mergeByTarget.get(targetContainerId);
      const incomingTypes = new Set(incomingConnections.map((connection) => connection.controlFlowType));
      let inferredType: "AND" | "OR" | "XOR" | "MIXED" = "MIXED";
      if (incomingTypes.size === 1) {
        const onlyType = Array.from(incomingTypes)[0];
        if (onlyType === "AND" || onlyType === "OR" || onlyType === "XOR") {
          inferredType = onlyType;
        }
      }
      const mergeLogicType = explicitMerge?.mergeLogicType ?? inferredType;
      const labelBase = explicitMerge?.label?.trim();
      const label = labelBase && labelBase.length > 0 ? labelBase : mergeLogicType === "MIXED" ? "" : mergeLogicType;
      junctions.push({
        id: explicitMerge?.id ?? `virtual-${targetContainerId}`,
        targetContainerId,
        x: (nodeRect.left - stageRect.left) / junctionZoomScale - 22,
        y: (nodeRect.top + nodeRect.height / 2 - stageRect.top) / junctionZoomScale,
        mergeLogicType,
        label,
        incomingCount: incomingConnections.length,
        explicit: Boolean(explicitMerge),
      });
    }
    setCanvasMergeJunctions(junctions);
  }, [connectionsInWorkflow, mergeNodesInWorkflow, zoomPercent]);

  const updateMiniMapData = useCallback(() => {
    if (!stageRef.current) {
      setMiniMapNodes([]);
      return;
    }
    const zoomScale = Math.max(0.1, zoomPercent / 100);
    const stageRect = stageRef.current.getBoundingClientRect();
    const nodes: MiniMapNode[] = [];
    for (const container of containersInWorkflow) {
      const nodeEl = nodeRefs.current[container.id];
      if (!nodeEl) {
        continue;
      }
      const nodeRect = nodeEl.getBoundingClientRect();
      nodes.push({
        id: container.id,
        x: (nodeRect.left - stageRect.left) / zoomScale,
        y: (nodeRect.top - stageRect.top) / zoomScale,
        width: nodeRect.width / zoomScale,
        height: nodeRect.height / zoomScale,
        selected: container.id === selectedContainerId,
      });
    }
    setMiniMapNodes(nodes);
  }, [containersInWorkflow, selectedContainerId, zoomPercent]);

  const updateMiniMapViewport = useCallback(() => {
    const viewport = canvasViewportRef.current;
    if (!viewport) {
      setMiniMapViewport(null);
      return;
    }
    const zoomScale = Math.max(0.1, zoomPercent / 100);
    setMiniMapViewport({
      x: -canvasPan.x / zoomScale,
      y: -canvasPan.y / zoomScale,
      width: viewport.clientWidth / zoomScale,
      height: viewport.clientHeight / zoomScale,
    });
  }, [canvasPan.x, canvasPan.y, zoomPercent]);

  const getStageCoordinates = useCallback(
    (clientX: number, clientY: number) => {
      if (!stageRef.current) {
        return null;
      }
      const stageRect = stageRef.current.getBoundingClientRect();
      const zoomScale = Math.max(0.1, zoomPercent / 100);
      return {
        x: (clientX - stageRect.left) / zoomScale,
        y: (clientY - stageRect.top) / zoomScale,
      };
    },
    [zoomPercent],
  );

  const getNodeAnchorPosition = useCallback(
    (containerId: string, anchor: "input" | "output", outputPort: OutputPort = "default") => {
      if (!stageRef.current) {
        return null;
      }
      const nodeEl = nodeRefs.current[containerId];
      if (!nodeEl) {
        return null;
      }
      const container = containersInWorkflow.find((item) => item.id === containerId);
      const containerType = container?.containerType ?? "step";
      const stageRect = stageRef.current.getBoundingClientRect();
      const nodeRect = nodeEl.getBoundingClientRect();
      const zoomScale = Math.max(0.1, zoomPercent / 100);
      return {
        x: (anchor === "input" ? nodeRect.left - stageRect.left : nodeRect.right - stageRect.left) / zoomScale,
        y:
          anchor === "input"
            ? (nodeRect.top + nodeRect.height / 2 - stageRect.top) / zoomScale
            : outputAnchorY(nodeRect, stageRect.top, zoomScale, containerType, outputPort),
      };
    },
    [containersInWorkflow, zoomPercent],
  );

  const getConnectionValidationError = useCallback(
    (
      fromContainerId: string,
      toContainerId: string,
      controlFlowType: ControlFlowType,
      excludedConnectionId?: string,
    ) => {
      if (!selectedWorkflowId) {
        return "Choose a map first.";
      }
      const fromContainer = containersInWorkflow.find((container) => container.id === fromContainerId);
      const toContainer = containersInWorkflow.find((container) => container.id === toContainerId);
      if (!fromContainer || !toContainer) {
        return "Connection endpoints must be steps in the selected map.";
      }
      if (fromContainerId === toContainerId && controlFlowType !== "LOOP") {
        return "Only a loop can lead back to the same step.";
      }
      if (toContainerId === startContainerId) {
        return "Nothing can lead back to START.";
      }
      const duplicate = connectionsInWorkflow.some(
        (connection) =>
          connection.id !== excludedConnectionId &&
          connection.fromContainerId === fromContainerId &&
          connection.toContainerId === toContainerId &&
          connection.controlFlowType === controlFlowType,
      );
      if (duplicate) {
        return "These steps already have a connection of this type.";
      }
      return null;
    },
    [connectionsInWorkflow, containersInWorkflow, selectedWorkflowId, startContainerId],
  );

  const getFirstValidControlFlowType = useCallback(
    (fromContainerId: string, toContainerId: string, excludedConnectionId?: string): ControlFlowType | null => {
      for (const flowType of CONTROL_FLOW_TYPES) {
        if (getConnectionValidationError(fromContainerId, toContainerId, flowType, excludedConnectionId) == null) {
          return flowType;
        }
      }
      return null;
    },
    [getConnectionValidationError],
  );

  const isConnectionTargetValid = useCallback(
    (fromContainerId: string, toContainerId: string) => getFirstValidControlFlowType(fromContainerId, toContainerId) != null,
    [getFirstValidControlFlowType],
  );

  /** Returns the id of the new connection, or an empty text when it could not be created. */
  const createConnectionWithValidation = useCallback(
    async (
      input: { fromContainerId: string; toContainerId: string; controlFlowType: ControlFlowType; label?: string },
      successMessage: string,
    ) => {
      const validationError = getConnectionValidationError(input.fromContainerId, input.toContainerId, input.controlFlowType);
      if (validationError) {
        setNotice({ kind: "error", message: validationError });
        return "";
      }
      try {
        setBusy(true);
        const createInput = {
          workflowId: selectedWorkflowId,
          fromContainerId: input.fromContainerId,
          toContainerId: input.toContainerId,
          controlFlowType: input.controlFlowType,
          label: input.label ?? "",
        };
        const connectionId = ((await api.createConnection(createInput)) as FlowConnection).id;
        pushHistoryCommand({
          label: "Create connection",
          undo: async () => {
            await api.deleteConnection(latestId(connectionId));
            await refresh();
          },
          redo: async () => {
            const recreated = (await api.createConnection({
              ...createInput,
              fromContainerId: latestId(createInput.fromContainerId),
              toContainerId: latestId(createInput.toContainerId),
            })) as FlowConnection;
            replaceId(connectionId, recreated.id);
            await refresh();
          },
        });
        await refresh(successMessage);
        autosaveRetryRef.current = null;
        scheduleAutosaveStatus();
        return connectionId;
      } catch (error) {
        setSaveState("error");
        setNotice({ kind: "error", message: normalizeError(error) });
        return "";
      } finally {
        setBusy(false);
      }
    },
    [getConnectionValidationError, pushHistoryCommand, refresh, scheduleAutosaveStatus, selectedWorkflowId],
  );

  useEffect(() => {
    const scheduleDraw = () =>
      window.requestAnimationFrame(() => {
        drawEdges();
        drawMergeJunctions();
        updateMiniMapData();
        updateMiniMapViewport();
      });
    const frame = scheduleDraw();
    const onResize = () => scheduleDraw();
    window.addEventListener("resize", onResize);
    const viewport = canvasViewportRef.current;

    const observer = new ResizeObserver(() => {
      scheduleDraw();
    });
    if (stageRef.current) {
      observer.observe(stageRef.current);
    }
    if (viewport) {
      observer.observe(viewport);
    }
    for (const node of Object.values(nodeRefs.current)) {
      if (node) {
        observer.observe(node);
      }
    }

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      observer.disconnect();
    };
  }, [
    drawEdges,
    drawMergeJunctions,
    positionedNodes,
    nodePositionOverrides,
    zoomPercent,
    canvasPan.x,
    canvasPan.y,
    updateMiniMapData,
    updateMiniMapViewport,
  ]);

  useEffect(() => {
    if (view !== "editor" || !selectedWorkflowId) {
      return;
    }
    const frameOne = window.requestAnimationFrame(() => {
      drawEdges();
      drawMergeJunctions();
      updateMiniMapData();
      updateMiniMapViewport();
      window.requestAnimationFrame(() => {
        drawEdges();
        drawMergeJunctions();
      });
    });
    const delayed = window.setTimeout(() => {
      drawEdges();
      drawMergeJunctions();
      updateMiniMapData();
      updateMiniMapViewport();
    }, 120);
    return () => {
      window.cancelAnimationFrame(frameOne);
      window.clearTimeout(delayed);
    };
  }, [
    view,
    selectedWorkflowId,
    positionedNodes.length,
    connectionsInWorkflow.length,
    drawEdges,
    drawMergeJunctions,
    updateMiniMapData,
    updateMiniMapViewport,
  ]);

  useEffect(() => {
    const viewport = canvasViewportRef.current;
    if (!viewport) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      setZoomPercent((prev) => {
        const next = prev - Math.sign(event.deltaY) * 10;
        return Math.max(40, Math.min(200, Math.round(next / 10) * 10));
      });
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      viewport.removeEventListener("wheel", onWheel);
    };
  }, [view, selectedWorkflowId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
      const hasOpenDialog = Boolean(
        projectModal ||
          workflowCreateModal ||
          mergeNodeModal ||
          commentModal ||
          commandPaletteOpen ||
          contextMenu ||
          deleteDialog ||
          showShortcutHelp ||
          settingsOpen ||
          aiDialog ||
          fileDialogOpen ||
          transferDialog,
      );
      const isEditorShortcutContext = view === "editor" && !isTyping && !hasOpenDialog;
      if (event.key === "," && event.ctrlKey && !hasOpenDialog) {
        event.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (event.key.toLowerCase() === "k" && event.ctrlKey) {
        if (!isEditorShortcutContext) {
          return;
        }
        event.preventDefault();
        setCommandPaletteOpen(true);
        setCommandQuery("");
        closeContextMenu(false);
        return;
      }
      if (event.key === "Escape") {
        closeContextMenu();
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
          return;
        }
        if (isEditorShortcutContext) {
          if (connectFromId) {
            setConnectFromId(null);
          } else {
            void leaveStep(() => selectStep(""));
          }
          return;
        }
      }
      if (event.key.toLowerCase() === "s" && event.ctrlKey) {
        if (!isEditorShortcutContext) {
          return;
        }
        event.preventDefault();
        void refresh("Reloaded from the database.");
        return;
      }
      if (event.key.toLowerCase() === "z" && event.ctrlKey) {
        if (!isEditorShortcutContext) {
          return;
        }
        event.preventDefault();
        if (event.shiftKey) {
          void redoLastCommand();
        } else {
          void undoLastCommand();
        }
        return;
      }
      if (event.key.toLowerCase() === "y" && event.ctrlKey) {
        if (!isEditorShortcutContext) {
          return;
        }
        event.preventDefault();
        void redoLastCommand();
        return;
      }
      if (event.code === "Slash" && event.shiftKey && !event.ctrlKey && !event.metaKey) {
        if (!isEditorShortcutContext) {
          return;
        }
        event.preventDefault();
        setShowShortcutHelp(true);
        return;
      }
      if (!isEditorShortcutContext) {
        return;
      }
      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        void addStep("step");
      } else if (event.key.toLowerCase() === "c") {
        event.preventDefault();
        startConnect();
      } else if (event.key.toLowerCase() === "w") {
        event.preventDefault();
        openWorkflowCreateModal();
      } else if (event.key.toLowerCase() === "m") {
        event.preventDefault();
        setMiniMapVisible((old) => !old);
      } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        selectAdjacentContainer(1);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        selectAdjacentContainer(-1);
      } else if (event.key === "Delete" && selectedContainerId) {
        event.preventDefault();
        void removeContainer();
      } else if (event.key === "Delete" && selectedConnection) {
        event.preventDefault();
        void deleteConnection(selectedConnection.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    view,
    snapshot,
    containerDraft,
    connectionDraft,
    connectFromId,
    zoomPercent,
    canvasPan,
    selectedContainerId,
    selectedConnectionId,
    selectedWorkflowId,
    projectModal,
    workflowCreateModal,
    mergeNodeModal,
    commentModal,
    commandPaletteOpen,
    contextMenu,
    deleteDialog,
    showShortcutHelp,
    settingsOpen,
    aiDialog,
    fileDialogOpen,
    transferDialog,
  ]);

  const resetContainerDraft = () => {
    selectStep("");
    setContainerDraft({
      workflowId: selectedWorkflowId,
      parentContainerId: null,
      title: "",
      description: "",
      containerType: "step",
      color: "blue",
      metadata: {},
    });
  };

  const upsertProject = async (targetProjectId?: string): Promise<boolean> => {
    if (!projectName.trim()) {
      setNotice({ kind: "error", message: "Project name is required." });
      return false;
    }
    try {
      setBusy(true);
      if (targetProjectId) {
        await api.updateProject(targetProjectId, projectName, projectDescription);
        setSelectedProjectId(targetProjectId);
        await refresh("Project updated.");
      } else {
        const project = await api.createProject(projectName, projectDescription);
        setSelectedProjectId(project.id);
        await refresh("Project created.");
      }
      return true;
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const createStarterTemplateWorkflow = async (projectId: string, template: StarterTemplate) => {
    if (template.id === "blank") {
      return null;
    }
    const workflow = await api.createWorkflow(
      projectId,
      template.workflowName ?? `${template.name} Workflow`,
      template.workflowDescription ?? template.description,
    );
    startProvisionedWorkflowIds.current.add(workflow.id);
    const createdContainers: FlowContainer[] = [];
    const startContainer = await api.createContainer({
      workflowId: workflow.id,
      parentContainerId: null,
      title: "START",
      description: "Entry point for this map",
      containerType: "step",
      color: "green",
      positionIndex: 0,
      metadata: { system: "start", fixed: true },
    });
    for (const [index, item] of template.containers.entries()) {
      createdContainers.push(
        await api.createContainer({
          workflowId: workflow.id,
          parentContainerId: null,
          title: item.title,
          description: item.description,
          containerType: item.containerType,
          color: item.color,
          positionIndex: index + 1,
        }),
      );
    }
    if (createdContainers[0]) {
      await api.createConnection({
        workflowId: workflow.id,
        fromContainerId: startContainer.id,
        toContainerId: createdContainers[0].id,
        controlFlowType: "THEN",
        label: "",
      });
    }
    for (const connection of template.connections) {
      const from = createdContainers[connection.fromIndex];
      const to = createdContainers[connection.toIndex];
      if (!from || !to) {
        continue;
      }
      await api.createConnection({
        workflowId: workflow.id,
        fromContainerId: from.id,
        toContainerId: to.id,
        controlFlowType: connection.controlFlowType,
        label: connection.label ?? "",
      });
    }
    return workflow;
  };

  const beginDeleteProject = async (projectId: string, projectNameValue: string) => {
    try {
      setBusy(true);
      const challenge = await api.prepareDeleteProject(projectId);
      await confirmDelete("project", projectNameValue, projectId, challenge);
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const removeWorkflow = async () => {
    if (!selectedWorkflowId) {
      return;
    }
    try {
      setBusy(true);
      const challenge = await api.prepareDeleteWorkflow(selectedWorkflowId);
      await confirmDelete("workflow", selectedWorkflow?.name ?? "workflow", selectedWorkflowId, challenge);
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  /** Returns false when the step could not be saved, so callers can keep the form open. */
  const saveStep = async (): Promise<boolean> => {
    if (!selectedContainerId || !stepIsDirty) {
      return true;
    }
    if (!containerDraft.title.trim()) {
      setNotice({ kind: "error", message: "Give the step a title first." });
      return false;
    }
    try {
      setBusy(true);
      const beforeContainer = containersInWorkflow.find((container) => container.id === selectedContainerId);
      if (!beforeContainer) {
        throw new Error("Selected container no longer exists.");
      }
      const afterContainer = (await api.updateContainer({
        id: selectedContainerId,
        parentContainerId: containerDraft.parentContainerId,
        title: containerDraft.title,
        description: containerDraft.description,
        containerType: containerDraft.containerType,
        color: containerDraft.color,
        positionIndex: containerDraft.positionIndex ?? 0,
        metadata: Object.fromEntries(
          Object.entries(containerDraft.metadata ?? {}).filter(
            ([name]) => containerDraft.containerType === "ai" || !AI_DETAILS.includes(name),
          ),
        ),
      })) as FlowContainer;
      pushHistoryCommand({
        label: "Update step",
        undo: async () => {
          await api.updateContainer({
            id: latestId(afterContainer.id),
            parentContainerId: latestId(beforeContainer.parentContainerId),
            title: beforeContainer.title,
            description: beforeContainer.description,
            containerType: beforeContainer.containerType,
            color: beforeContainer.color,
            positionIndex: beforeContainer.positionIndex,
            metadata: beforeContainer.metadata,
          });
          await refresh();
        },
        redo: async () => {
          await api.updateContainer({
            id: latestId(beforeContainer.id),
            parentContainerId: latestId(afterContainer.parentContainerId),
            title: afterContainer.title,
            description: afterContainer.description,
            containerType: afterContainer.containerType,
            color: afterContainer.color,
            positionIndex: afterContainer.positionIndex,
            metadata: afterContainer.metadata,
          });
          await refresh();
        },
      });
      await refresh();
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      return true;
    } catch (error) {
      autosaveRetryRef.current = async () => {
        await saveStep();
      };
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Like saveStep, for the connection form. */
  const saveConnection = async (): Promise<boolean> => {
    if (!selectedConnection || !connectionIsDirty) {
      return true;
    }
    const before = selectedConnection;
    const problem = getConnectionValidationError(
      before.fromContainerId,
      before.toContainerId,
      connectionDraft.controlFlowType,
      before.id,
    );
    if (problem) {
      setNotice({ kind: "error", message: problem });
      return false;
    }
    const store = async (values: Pick<FlowConnection, "controlFlowType" | "label">) => {
      await api.updateConnection({
        id: latestId(before.id),
        fromContainerId: latestId(before.fromContainerId),
        toContainerId: latestId(before.toContainerId),
        controlFlowType: values.controlFlowType,
        label: values.label ?? "",
      });
      await refresh();
    };
    const after = { controlFlowType: connectionDraft.controlFlowType, label: connectionDraft.label.trim() };
    try {
      setBusy(true);
      await store(after);
      pushHistoryCommand({ label: "Update connection", undo: () => store(before), redo: () => store(after) });
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      return true;
    } catch (error) {
      autosaveRetryRef.current = async () => {
        await saveConnection();
      };
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveOpenForm = async () => (await saveStep()) && (await saveConnection());

  /** Saves what was typed in the open form before moving on to something else. */
  const leaveStep = async (next: () => void) => {
    if (await saveOpenForm()) {
      setNewStepId(null);
      next();
    }
  };

  const removeContainer = async (targetContainerId = selectedContainerId) => {
    if (!targetContainerId) {
      return;
    }
    const targetContainer = containersInWorkflow.find((container) => container.id === targetContainerId);
    const isTargetStartContainer = Boolean(
      targetContainer &&
        ((targetContainer.metadata?.system as string | undefined) === "start" || targetContainer.title.toUpperCase() === "START"),
    );
    if (isTargetStartContainer) {
      setNotice({ kind: "error", message: "START is fixed and cannot be deleted." });
      return;
    }
    try {
      setBusy(true);
      const containerBeforeDelete = targetContainer;
      if (!containerBeforeDelete) {
        throw new Error("Selected container no longer exists.");
      }
      const relatedConnections = connectionsInWorkflow.filter(
        (connection) => connection.fromContainerId === targetContainerId || connection.toContainerId === targetContainerId,
      );
      const relatedConnectionIdSet = new Set(relatedConnections.map((connection) => connection.id));
      const relatedComments = commentsInWorkflow.filter(
        (comment) =>
          (comment.targetType === "container" && comment.targetId === targetContainerId) ||
          (comment.targetType === "connection" && relatedConnectionIdSet.has(comment.targetId)),
      );
      await api.deleteContainer(containerBeforeDelete.id);
      pushHistoryCommand({
        label: "Delete step",
        undo: async () => {
          const restored = (await api.createContainer({
            workflowId: containerBeforeDelete.workflowId,
            parentContainerId: latestId(containerBeforeDelete.parentContainerId),
            title: containerBeforeDelete.title,
            description: containerBeforeDelete.description,
            containerType: containerBeforeDelete.containerType,
            color: containerBeforeDelete.color,
            positionIndex: containerBeforeDelete.positionIndex,
            metadata: containerBeforeDelete.metadata,
            x: containerBeforeDelete.x,
            y: containerBeforeDelete.y,
          })) as FlowContainer;
          replaceId(containerBeforeDelete.id, restored.id);
          const containerIdMap = new Map<string, string>([[containerBeforeDelete.id, restored.id]]);
          const connectionIdMap = new Map<string, string>();
          for (const connection of relatedConnections) {
            const recreated = await api.createConnection({
              workflowId: connection.workflowId,
              fromContainerId: latestId(connection.fromContainerId),
              toContainerId: latestId(connection.toContainerId),
              controlFlowType: connection.controlFlowType,
              label: connection.label ?? "",
            });
            connectionIdMap.set(connection.id, recreated.id);
            replaceId(connection.id, recreated.id);
          }
          if (relatedComments.length > 0) {
            await restoreCommentsWithMaps(relatedComments, containerIdMap, connectionIdMap);
          }
          await refresh();
        },
        redo: async () => {
          await api.deleteContainer(latestId(containerBeforeDelete.id));
          await refresh();
        },
      });
      await refresh("Step deleted. Use Undo to restore it.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      resetContainerDraft();
    } catch (error) {
      autosaveRetryRef.current = () => removeContainer(targetContainerId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const deleteConnection = async (connectionId: string) => {
    try {
      setBusy(true);
      const connectionBeforeDelete = connectionsInWorkflow.find((connection) => connection.id === connectionId);
      if (!connectionBeforeDelete) {
        throw new Error("Connection no longer exists.");
      }
      const relatedComments = commentsInWorkflow.filter(
        (comment) => comment.targetType === "connection" && comment.targetId === connectionBeforeDelete.id,
      );
      await api.deleteConnection(connectionBeforeDelete.id);
      pushHistoryCommand({
        label: "Delete connection",
        undo: async () => {
          const recreated = (await api.createConnection({
            workflowId: connectionBeforeDelete.workflowId,
            fromContainerId: latestId(connectionBeforeDelete.fromContainerId),
            toContainerId: latestId(connectionBeforeDelete.toContainerId),
            controlFlowType: connectionBeforeDelete.controlFlowType,
            label: connectionBeforeDelete.label ?? "",
          })) as FlowConnection;
          replaceId(connectionBeforeDelete.id, recreated.id);
          if (relatedComments.length > 0) {
            await restoreCommentsWithMaps(relatedComments, new Map(), new Map([[connectionBeforeDelete.id, recreated.id]]));
          }
          await refresh();
        },
        redo: async () => {
          await api.deleteConnection(latestId(connectionBeforeDelete.id));
          await refresh();
        },
      });
      await refresh("Connection deleted. Use Undo to restore it.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => deleteConnection(connectionId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  /** Puts a map back exactly as it was, with the same steps and connections. */
  const restoreMap = async (projectId: string, workflowId: string, content: string) => {
    await api.importWorkflowJson(projectId, content, workflowId);
    const { containers, connections } = JSON.parse(content) as { containers: { id: string }[]; connections: { id: string }[] };
    [...containers, ...connections].forEach(({ id }) => replacedIdsRef.current.delete(id));
    setMapUpdate(null);
    await refresh();
  };

  /** Changes the open map to an incoming version and lists what changed. Steps keep their place, and Undo brings the old map back. */
  const updateMap = async (incoming: FunctionMap, label: string, title: string) => {
    if (!appMap || !selectedProjectId) {
      return;
    }
    const projectId = selectedProjectId;
    const workflowId = selectedWorkflowId;
    const { json, changes, rearranged } = prepareUpdate(appMap, incoming, { type: typeName });
    const before = await api.exportWorkflowJson(workflowId);
    await api.importWorkflowJson(projectId, json, workflowId);
    if (changes.length > 0) {
      const after = await api.exportWorkflowJson(workflowId);
      pushHistoryCommand({
        label,
        undo: () => restoreMap(projectId, workflowId, before),
        redo: () => restoreMap(projectId, workflowId, after),
      });
    }
    if (changes.length > 0) {
      // Before the refresh, so a newly arranged map is fitted into the space next to the list.
      selectStep("");
      setMapUpdate({ title, changes });
    }
    if (rearranged) {
      fitWhenReadyRef.current = workflowId;
    }
    await refresh(undefined, { preferredProjectId: projectId, preferredWorkflowId: workflowId });
  };

  const applyAiAnswer = async (map: FunctionMap) => {
    try {
      setBusy(true);
      await updateMap(map, "Change with AI", "Changed with AI");
      setAiDialog(null);
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    if (!selectedProjectId || !importCheck?.ok) {
      return;
    }
    const projectId = selectedProjectId;
    const map = importCheck.map;
    const replaces = replaceOnImport && selectedWorkflow != null;
    const path = linkOnImport ? importPath : null;
    try {
      const other = path && linkedMapName(path, replaces ? selectedWorkflowId : null);
      if (other) {
        throw new Error(`This file is already linked to the map "${other}".`);
      }
      setBusy(true);
      let workflowId = selectedWorkflowId;
      if (replaces) {
        await updateMap(map, "Replace map", "Replaced map");
      } else {
        workflowId = (await api.importWorkflowJson(projectId, prepareNewMap(map), null)).workflow.id;
        setMapTrail([]);
      }
      if (path) {
        await api.setWorkflowFile(workflowId, path, canonicalMap(map));
      }
      fitWhenReadyRef.current = workflowId;
      closeImport();
      // Selecting it together with its data keeps a second START from being added.
      await refresh(
        `${replaces ? "Replaced the map with" : "Imported"} "${map.name}" (${map.containers.length} steps, ${map.connections.length} connections).`,
        { preferredProjectId: projectId, preferredWorkflowId: workflowId },
      );
      scheduleAutosaveStatus();
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const closeImport = () => {
    setTransferDialog(null);
    setImportText("");
    setImportPath(null);
    setLinkOnImport(false);
    setReplaceOnImport(false);
  };

  /** Lets the user pick a map file and reads it. Gives nothing when they cancel or it can't be read. */
  const openMapFile = async (): Promise<{ path: string; text: string } | null> => {
    try {
      const path = await api.chooseMapFile();
      const file = path ? await api.readMapFile(path) : null;
      return path && file ? { path, text: file.text } : null;
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
      return null;
    }
  };

  const fileNameForMap = () => `${(selectedWorkflow?.name ?? "map").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "map"}.flow.json`;
  const linkedMapName = (path: string, exceptId: string | null) => {
    const file = snapshot.workflowFiles.find((item) => item.workflowId !== exceptId && sameName(item.path, path));
    return file && snapshot.workflows.find((workflow) => workflow.id === file.workflowId)?.name;
  };

  const saveMapFile = async () => {
    try {
      const path = await api.chooseMapFile(fileNameForMap());
      if (path && appMap) {
        await api.writeMapFile(path, exportText);
        setTransferDialog(null);
        setNotice({ kind: "info", message: `Saved as ${fileNameOf(path)}.` });
      }
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    }
  };

  const rememberSynced = async (workflowId: string, path: string, synced: string) => {
    await api.setWorkflowFile(workflowId, path, synced);
    setSnapshot((old) => ({
      ...old,
      workflowFiles: [...old.workflowFiles.filter((file) => file.workflowId !== workflowId), { workflowId, path, synced }],
    }));
  };

  /** Links the open map to a file that exists. Asks which version counts when they differ. */
  const chooseLinkedFile = async (): Promise<LinkResult> => {
    const file = await openMapFile();
    if (!file || !appMap) {
      return { kind: "cancelled" };
    }
    const other = linkedMapName(file.path, selectedWorkflowId);
    if (other) {
      return { kind: "problems", problems: [`This file is already linked to the map "${other}".`] };
    }
    const result = parseFunctionMap(file.text);
    if (!result.ok) {
      return { kind: "problems", problems: result.problems };
    }
    const { changes } = prepareUpdate(appMap, result.map, { type: typeName });
    if (changes.length > 0) {
      return { kind: "different", path: file.path, map: result.map, changes };
    }
    await linkFile(file.path, result.map, "file");
    return { kind: "linked" };
  };

  const createLinkedFile = async (): Promise<LinkResult> => {
    try {
      const path = await api.chooseMapFile(fileNameForMap());
      if (!path || !appMap) {
        return { kind: "cancelled" };
      }
      const other = linkedMapName(path, selectedWorkflowId);
      if (other) {
        return { kind: "problems", problems: [`This file is already linked to the map "${other}".`] };
      }
      const map = toFunctionMap(appMap);
      await api.writeMapFile(path, writeFunctionMap(map));
      await rememberSynced(selectedWorkflowId, path, canonicalMap(map));
      return { kind: "linked" };
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
      return { kind: "cancelled" };
    }
  };

  const linkFile = async (path: string, map: FunctionMap, use: "file" | "map") => {
    try {
      setBusy(true);
      if (use === "file") {
        await updateMap(map, "Use linked file", `From ${fileNameOf(path)}`);
      }
      // Agreeing on the file's version makes a different map the newer one, so it is written to the file next.
      await rememberSynced(selectedWorkflowId, path, canonicalMap(map));
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const unlinkFile = async () => {
    try {
      await api.setWorkflowFile(selectedWorkflowId, null);
      await refresh("The map and the file are no longer linked. Both stay as they are.");
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    }
  };

  /** Looks once whether the linked file or the map has changed, and brings the other one up to date. */
  const syncLinkedFile = async () => {
    if (!linkedFile || !appMap || busyRef.current || historyBusyRef.current || nodeDragRef.current) {
      return;
    }
    const { path, synced, workflowId } = linkedFile;
    let started = false;
    try {
      const known = linkedFileRef.current;
      const fresh = await api.readMapFile(path, known?.stamp ?? null);
      const file = fresh ? { ...fresh, map: parseFunctionMap(fresh.text), seen: 0 } : known;
      if (!file) {
        return;
      }
      linkedFileRef.current = file;
      file.seen += 1;
      if (!file.map.ok) {
        // The first time it may only be half written.
        if (file.seen > 1) {
          setFileState({ kind: "problems", problems: file.map.problems });
        }
        return;
      }
      const fileMap = file.map.map;
      const fileText = canonicalMap(fileMap);
      const myMap = toFunctionMap(appMap);
      const myText = canonicalMap(myMap);
      const next = syncStep(fileText, myText, synced);
      if (next === "nothing") {
        setFileState((old) => (old.kind === "ok" ? old : { kind: "ok" }));
        return;
      }
      if (next === "remember") {
        await rememberSynced(workflowId, path, fileText);
        return;
      }
      if (next !== "write" && (stepIsDirty || connectionIsDirty)) {
        setFileState({ kind: "waiting" });
        return;
      }
      // The same difference twice in a row means the last try did not help, so stop instead of repeating it forever.
      const attempt = JSON.stringify([next, fileText, myText, synced]);
      if (attempt === lastSyncRef.current) {
        setFileState({ kind: "error", message: "The map and the file could not be brought together. Stop linking and link the file again." });
        return;
      }
      if (busyRef.current) {
        return;
      }
      started = true;
      setBusy(true);
      if (next === "write") {
        const text = writeFunctionMap(myMap, { previous: file.text });
        const written = parseFunctionMap(text);
        if (!written.ok) {
          setFileState({ kind: "problems", problems: written.problems });
          return;
        }
        const stamp = await api.writeMapFile(path, text, file.stamp);
        if (!stamp) {
          return; // Changed in the meantime: read it first.
        }
        lastSyncRef.current = attempt;
        linkedFileRef.current = { text, stamp, map: written, seen: 1 };
        await rememberSynced(workflowId, path, myText);
      } else {
        lastSyncRef.current = attempt;
        const incoming = next === "merge" ? mergeMaps(synced, myMap, fileMap) : fileMap;
        await updateMap(incoming, `Change from ${fileNameOf(path)}`, `Changed in ${fileNameOf(path)}`);
        await rememberSynced(workflowId, path, fileText);
      }
      setFileState({ kind: "ok" });
    } catch (error) {
      linkedFileRef.current = null;
      setFileState({ kind: "error", message: normalizeError(error) });
    } finally {
      if (started) {
        setBusy(false);
      }
    }
  };
  const syncLinkedFileRef = useRef(syncLinkedFile);
  syncLinkedFileRef.current = syncLinkedFile;
  useEffect(() => {
    setFileState({ kind: "ok" });
    linkedFileRef.current = null;
    lastSyncRef.current = "";
    if (!linkedFile || view !== "editor") {
      return;
    }
    let timer: number | undefined;
    let stopped = false;
    const look = async () => {
      await syncLinkedFileRef.current();
      if (!stopped) {
        timer = window.setTimeout(look, 1000);
      }
    };
    void look();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [linkedFile?.workflowId, linkedFile?.path, view]);

  const copyChangeRequest = async (request: string, withProblems: boolean) => {
    if (!appMap) {
      return;
    }
    try {
      await navigator.clipboard.writeText(
        buildChangeRequest({
          json: writeFunctionMap(toFunctionMap(appMap)),
          request,
          problems: withProblems ? findings.map((finding) => finding.message) : [],
          filePath: linkedFile?.path,
        }),
      );
      setNotice({ kind: "info", message: "Copied. Paste it into your AI." });
    } catch (error) {
      setNotice({ kind: "error", message: `Could not copy: ${normalizeError(error)}` });
    }
  };

  const changesOf = useCallback(
    (map: FunctionMap) => (appMap ? prepareUpdate(appMap, map, { type: typeName }).changes : []),
    [selectedWorkflow, containersInWorkflow, connectionsInWorkflow, mergeNodesInWorkflow],
  );

  const showFinding = (finding: Finding) => {
    setCheckOpen(true);
    setMapUpdate(null);
    void leaveStep(() => (finding.connectionId ? selectConnection(finding.connectionId) : selectStep(finding.stepId ?? "")));
  };

  const showChange = (change: MapChange) => {
    const connectionId = mapMarks.connections.get(change);
    const stepId = change.stepId && (mapMarks.idOf.get(change.stepId) ?? change.stepId);
    void leaveStep(() => (connectionId ? selectConnection(connectionId) : selectStep(stepId ?? "")));
  };

  /** Opens the map a step is linked to, or offers to create it. */
  const openLinkedMap = (containerId: string) => {
    const name = openedMapOf(containerById.get(containerId) ?? {});
    const target = workflowsInProject.find((workflow) => sameName(workflow.name, name) && workflow.id !== selectedWorkflowId);
    void leaveStep(() => {
      if (target) {
        selectStep("");
        setMapTrail((old) => [...old, selectedWorkflowId]);
        setSelectedWorkflowId(target.id);
      } else {
        setWorkflowCreateModal({ name, description: "", fromStep: true });
      }
    });
  };
  const previousMap = snapshot.workflows.find((workflow) => workflow.id === mapTrail[mapTrail.length - 1]) ?? null;

  const copyAiInstructions = async () => {
    try {
      await navigator.clipboard.writeText(AI_INSTRUCTIONS);
      setNotice({ kind: "info", message: "AI instructions copied. Paste them into your AI and add what you want mapped." });
    } catch (error) {
      setNotice({ kind: "error", message: `Could not copy: ${normalizeError(error)}` });
    }
  };

  const copyExport = async () => {
    try {
      await navigator.clipboard.writeText(exportText);
      setNotice({ kind: "info", message: "JSON copied." });
    } catch (error) {
      setNotice({ kind: "error", message: `Could not copy: ${normalizeError(error)}` });
    }
  };

  const runReuse = async () => {
    if (!selectedProjectId || !reuseSourceProjectId || !reuseSourceWorkflowId) {
      return;
    }
    try {
      setBusy(true);
      const workflow = await api.reuseWorkflow({
        sourceProjectId: reuseSourceProjectId,
        sourceWorkflowId: reuseSourceWorkflowId,
        targetProjectId: selectedProjectId,
        newWorkflowName: reuseName,
        notes: reuseNotes,
      });
      setSelectedWorkflowId(workflow.id);
      await refresh("Map imported from existing project.");
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const duplicateContainer = async (targetContainerId = selectedContainerId) => {
    const targetContainer = containersInWorkflow.find((container) => container.id === targetContainerId) ?? null;
    const isTargetStartContainer = Boolean(
      targetContainer &&
        ((targetContainer.metadata?.system as string | undefined) === "start" || targetContainer.title.toUpperCase() === "START"),
    );
    if (!selectedWorkflowId || !targetContainer) {
      setNotice({ kind: "error", message: "Select a step first." });
      return;
    }
    if (isTargetStartContainer) {
      setNotice({ kind: "error", message: "START is fixed and cannot be duplicated." });
      return;
    }
    try {
      setBusy(true);
      const siblingIndices = new Set(
        containersInWorkflow
          .filter((container) => container.parentContainerId === targetContainer.parentContainerId)
          .map((container) => container.positionIndex),
      );
      let nextPositionIndex = targetContainer.positionIndex + 1;
      while (siblingIndices.has(nextPositionIndex)) {
        nextPositionIndex += 1;
      }
      const { key: _key, ...metadata } = targetContainer.metadata ?? {};
      const createInput: ContainerInput = {
        workflowId: selectedWorkflowId,
        parentContainerId: targetContainer.parentContainerId,
        title: `${targetContainer.title} copy`,
        description: targetContainer.description,
        containerType: targetContainer.containerType,
        color: targetContainer.color,
        positionIndex: nextPositionIndex,
        metadata: { ...metadata, duplicatedFrom: targetContainer.id },
        ...findFreeSpot(),
      };
      const createdId = ((await api.createContainer(createInput)) as FlowContainer).id;
      pushHistoryCommand({
        label: "Duplicate step",
        undo: async () => {
          await api.deleteContainer(latestId(createdId));
          await refresh();
        },
        redo: async () => {
          const recreated = (await api.createContainer({
            ...createInput,
            parentContainerId: latestId(createInput.parentContainerId),
          })) as FlowContainer;
          replaceId(createdId, recreated.id);
          await refresh();
        },
      });
      await refresh();
      selectStep(createdId);
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => duplicateContainer(targetContainerId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const saveContainerTemplate = async () => {
    if (!selectedContainer || isStartContainerSelected) {
      setNotice({ kind: "error", message: "Choose a non-START first." });
      return;
    }
    const normalizedTemplateName = templateName.trim() || selectedContainer.title.trim();
    if (!normalizedTemplateName) {
      setNotice({ kind: "error", message: "Template name is required." });
      return;
    }
    try {
      setBusy(true);
      await api.saveContainerTemplate({
        name: normalizedTemplateName,
        title: selectedContainer.title,
        description: selectedContainer.description,
        containerType: selectedContainer.containerType,
        color: selectedContainer.color,
        metadata: selectedContainer.metadata,
      });
      setTemplateName("");
      await refresh("Template saved.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => saveContainerTemplate();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const insertContainerTemplate = async (templateId: string) => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a map first." });
      return;
    }
    const template = containerTemplates.find((item) => item.id === templateId);
    if (!template) {
      setNotice({ kind: "error", message: "Template no longer exists." });
      return;
    }
    try {
      setBusy(true);
      const createdId = (await api.insertContainerTemplate({
        workflowId: selectedWorkflowId,
        templateId,
        parentContainerId: null,
      })).id;
      pushHistoryCommand({
        label: "Insert step template",
        undo: async () => {
          await api.deleteContainer(latestId(createdId));
          await refresh();
        },
        redo: async () => {
          const recreated = (await api.insertContainerTemplate({
            workflowId: selectedWorkflowId,
            templateId,
            parentContainerId: null,
          })) as FlowContainer;
          replaceId(createdId, recreated.id);
          await refresh();
        },
      });
      await refresh(`Template inserted: ${template.name}.`);
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => insertContainerTemplate(templateId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const deleteContainerTemplate = async (templateId: string) => {
    try {
      setBusy(true);
      await api.deleteContainerTemplate(templateId);
      await refresh("Template deleted.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => deleteContainerTemplate(templateId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleNodeClick = (containerId: string) => {
    if (suppressNodeClickRef.current) {
      return;
    }
    if (connectFromId && connectFromId !== containerId) {
      void connectTo(connectFromId, containerId);
      return;
    }
    if (containerId !== selectedContainerId) {
      void leaveStep(() => selectStep(containerId));
    }
  };

  const startConnect = (containerId = selectedContainerId) => {
    if (!containerId) {
      setNotice({ kind: "info", message: "Click the step you want to connect from first." });
      return;
    }
    void leaveStep(() => setConnectFromId(containerId));
  };

  const connectTo = async (fromContainerId: string, toContainerId: string) => {
    const from = containerById.get(fromContainerId);
    const usedLabels = connectionsInWorkflow
      .filter((connection) => connection.fromContainerId === fromContainerId)
      .map((connection) => resolveOutputPortFromLabel(connection.label, from?.containerType));
    const label = from?.containerType === "if_else" ? (usedLabels.includes("true") ? "else" : "if") : "";
    if (!(await saveOpenForm())) {
      return;
    }
    const createdId = await createConnectionWithValidation(
      { fromContainerId, toContainerId, controlFlowType: usualConnectionType(from), label },
      "Steps connected.",
    );
    if (createdId) {
      setConnectFromId(null);
      selectConnection(createdId);
    }
  };

  /** Puts the new step next to the chosen one, or in the middle of what is on screen, where nothing is in the way. */
  const findFreeSpot = () => {
    const area = visibleCanvasArea();
    const scale = zoomPercent / 100;
    const selected = positionedNodeById.get(selectedContainerId);
    const spot = selected
      ? besideStep(selected, positionedNodes)
      : {
          x: Math.max(CANVAS_PADDING, (area.width / 2 - canvasPan.x) / scale - NODE_WIDTH / 2),
          y: Math.max(CANVAS_PADDING, (area.height / 2 - canvasPan.y) / scale - NODE_HEIGHT / 2),
        };
    const isTaken = () =>
      positionedNodes.find(
        (node) =>
          Math.abs(node.x - spot.x) < NODE_WIDTH + 16 &&
          spot.y < node.y + estimateNodeHeight(node.container) + 16 &&
          node.y < spot.y + NODE_HEIGHT + 16,
      );
    for (let blocker = isTaken(); blocker; blocker = isTaken()) {
      spot.y = blocker.y + estimateNodeHeight(blocker.container) + mapSizes.spacing.row;
    }
    return { x: Math.round(spot.x), y: Math.round(spot.y) };
  };

  const addStep = async (containerType: ContainerType) => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Create a map first." });
      return;
    }
    if (!(await saveOpenForm())) {
      return;
    }
    const createInput: ContainerInput = {
      workflowId: selectedWorkflowId,
      parentContainerId: null,
      title: `New ${FLOW_NODE_LABELS[containerType].toLowerCase()}`,
      containerType,
      color: COLOR_BY_TYPE[containerType],
      ...findFreeSpot(),
    };
    try {
      setBusy(true);
      const createdId = (await api.createContainer(createInput)).id;
      pushHistoryCommand({
        label: "Add step",
        undo: async () => {
          await api.deleteContainer(latestId(createdId));
          await refresh();
        },
        redo: async () => {
          replaceId(createdId, (await api.createContainer(createInput)).id);
          await refresh();
        },
      });
      await refresh();
      setNewStepId(createdId);
      selectStep(createdId);
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const moveSteps = async (positions: { id: string; x: number; y: number }[]) => {
    for (const position of positions) {
      await api.setContainerPosition(latestId(position.id), position.x, position.y);
    }
    await refresh();
  };

  const changeSettings = (next: Settings) => {
    if (next.uiScale !== settings.uiScale && view === "editor") {
      const fitAgain = () => {
        fitWhenReadyRef.current = selectedWorkflowId;
        setScaleChanges((old) => old + 1);
      };
      window.addEventListener("resize", fitAgain, { once: true });
    }
    void applySettings(next).catch((error) => setNotice({ kind: "error", message: normalizeError(error) }));
    setSettings(next);
  };

  const autoArrangeCanvas = async (quiet = false) => {
    if (!selectedWorkflowId) {
      return;
    }
    const containers = containersInWorkflow;
    if (containers.length === 0) {
      return;
    }
    const heightOnScreen = (container: FlowContainer) =>
      nodeRefs.current[container.id]?.querySelector<HTMLElement>(".node-card")?.offsetHeight ?? estimateNodeHeight(container);
    const arranged = layoutFlow(
      [...containers]
        .sort((a, b) => a.positionIndex - b.positionIndex)
        .map((container) => ({ id: container.id, height: heightOnScreen(container) })),
      connectionsInWorkflow.map(toLayoutEdge),
      startContainerId ?? undefined,
    );
    const positions = Array.from(arranged, ([id, position]) => ({ id, ...position }));
    const oldPositions = positions.flatMap(({ id }) => {
      const node = positionedNodeById.get(id);
      return node ? [{ id, x: Math.round(node.x), y: Math.round(node.y) }] : [];
    });
    try {
      setBusy(true);
      await moveSteps(positions);
      pushHistoryCommand({
        label: "Arrange steps",
        undo: () => moveSteps(oldPositions),
        redo: () => moveSteps(positions),
      });
      if (!quiet) {
        setNotice({ kind: "info", message: "Steps arranged." });
      }
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const startNodeDrag = (containerId: string, clientX: number, clientY: number) => {
    const node = positionedNodeById.get(containerId);
    if (!node) {
      return;
    }
    const origin = nodePositionOverrides[containerId] ?? { x: node.x, y: node.y };
    const zoomScale = Math.max(0.1, zoomPercent / 100);
    nodeDragRef.current = {
      id: containerId,
      startClientX: clientX,
      startClientY: clientY,
      originX: origin.x,
      originY: origin.y,
      currentX: origin.x,
      currentY: origin.y,
      moved: false,
    };

    const straightLineHeights = connectionsInWorkflow.flatMap((connection) => {
      const isSource = connection.fromContainerId === containerId;
      if (isSource === (connection.toContainerId === containerId)) {
        return []; // another step's line, or a loop to itself
      }
      const otherId = isSource ? connection.toContainerId : connection.fromContainerId;
      const outputPort = resolveOutputPortFromLabel(connection.label, containerById.get(connection.fromContainerId)?.containerType);
      const own = getNodeAnchorPosition(containerId, isSource ? "output" : "input", outputPort);
      const other = getNodeAnchorPosition(otherId, isSource ? "input" : "output", outputPort);
      return own && other ? [origin.y + other.y - own.y] : [];
    });

    const handleMove = (event: PointerEvent) => {
      const drag = nodeDragRef.current;
      if (!drag) {
        return;
      }
      if (!drag.moved && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < 4) {
        return;
      }
      drag.moved = true;
      const x = Math.max(0, drag.originX + (event.clientX - drag.startClientX) / zoomScale);
      const mouseY = drag.originY + (event.clientY - drag.startClientY) / zoomScale;
      const nearest = straightLineHeights.reduce(
        (best, height) => (Math.abs(height - mouseY) < Math.abs(best - mouseY) ? height : best),
        Number.POSITIVE_INFINITY,
      );
      const y = Math.max(0, Math.abs(nearest - mouseY) <= SNAP_DISTANCE / zoomScale ? nearest : mouseY);
      drag.currentX = x;
      drag.currentY = y;
      setNodePositionOverrides((prev) => ({ ...prev, [drag.id]: { x, y } }));
    };

    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      const drag = nodeDragRef.current;
      nodeDragRef.current = null;
      if (!drag || !drag.moved) {
        return;
      }
      suppressNodeClickRef.current = true;
      window.setTimeout(() => {
        suppressNodeClickRef.current = false;
      }, 0);
      void (async () => {
        try {
          const from = [{ id: drag.id, x: Math.round(drag.originX), y: Math.round(drag.originY) }];
          const to = [{ id: drag.id, x: Math.round(drag.currentX), y: Math.round(drag.currentY) }];
          await moveSteps(to);
          pushHistoryCommand({ label: "Move step", undo: () => moveSteps(from), redo: () => moveSteps(to) });
        } catch (error) {
          setNotice({ kind: "error", message: normalizeError(error) });
        } finally {
          setNodePositionOverrides((prev) => {
            const next = { ...prev };
            delete next[drag.id];
            return next;
          });
        }
      })();
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const startConnectionDrag = (
    fromContainerId: string,
    clientX: number,
    clientY: number,
    outputPort: OutputPort = "default",
  ) => {
    const anchor = getNodeAnchorPosition(fromContainerId, "output", outputPort);
    const pointer = getStageCoordinates(clientX, clientY);
    if (!pointer) {
      return;
    }
    setConnectionDragPreview({
      fromContainerId,
      outputPort,
      x1: anchor?.x ?? pointer.x,
      y1: anchor?.y ?? pointer.y,
      x2: pointer.x,
      y2: pointer.y,
      targetContainerId: null,
    });
  };

  /** Over a step the line snaps to its connection point; everywhere else it follows the mouse. */
  const updateConnectionDrag = (clientX: number, clientY: number, targetContainerId: string | null) => {
    const end = targetContainerId ? getNodeAnchorPosition(targetContainerId, "input") : getStageCoordinates(clientX, clientY);
    if (!end) {
      return;
    }
    setConnectionDragPreview((previous) => (previous ? { ...previous, x2: end.x, y2: end.y, targetContainerId } : null));
  };

  const completeConnectionDrag = async (targetContainerId: string | null) => {
    const current = connectionDragPreview;
    setConnectionDragPreview(null);
    if (!current || !targetContainerId || !(await saveOpenForm())) {
      return;
    }
    const createdId = await createConnectionWithValidation(
      {
        fromContainerId: current.fromContainerId,
        toContainerId: targetContainerId,
        controlFlowType: usualConnectionType(containerById.get(current.fromContainerId)),
        label: current.outputPort === "true" ? "if" : current.outputPort === "false" ? "else" : "",
      },
      "Steps connected.",
    );
    if (createdId) {
      selectConnection(createdId);
    }
  };

  const startCanvasPan = (clientX: number, clientY: number) => {
    canvasPanDragRef.current = {
      startX: clientX,
      startY: clientY,
      originX: canvasPan.x,
      originY: canvasPan.y,
    };
    const onMove = (event: PointerEvent) => {
      const drag = canvasPanDragRef.current;
      if (!drag) {
        return;
      }
      setCanvasPan({
        x: drag.originX + (event.clientX - drag.startX),
        y: drag.originY + (event.clientY - drag.startY),
      });
    };
    const onUp = (event: PointerEvent) => {
      canvasPanDragRef.current = null;
      if (Math.hypot(event.clientX - clientX, event.clientY - clientY) < 4) {
        setConnectFromId(null);
        void leaveStep(() => selectStep(""));
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const toggleCollapse = (containerId: string) => {
    setCollapsedContainerIds((previous) => {
      const next = new Set(previous);
      if (next.has(containerId)) {
        next.delete(containerId);
      } else {
        next.add(containerId);
      }
      return next;
    });
  };

  const confirmDelete = async (
    kind: "project" | "workflow",
    name: string,
    id: string,
    challenge: DeleteChallengeResponse,
  ) => {
    const impactLines: string[] = [];
    if (challenge.affectedWorkflowCount != null) {
      impactLines.push(`${challenge.affectedWorkflowCount} ${challenge.affectedWorkflowCount === 1 ? "map" : "maps"}`);
    }
    if (challenge.affectedContainerCount != null) {
      impactLines.push(`${challenge.affectedContainerCount} ${challenge.affectedContainerCount === 1 ? "step" : "steps"}`);
    }
    if (challenge.affectedConnectionCount != null) {
      impactLines.push(`${challenge.affectedConnectionCount} ${challenge.affectedConnectionCount === 1 ? "connection" : "connections"}`);
    }
    setDeleteDialog({
      kind,
      id,
      name,
      challenge,
      impactLines,
      inputCode: "",
      error: null,
    });
  };

  const panCanvasFromMiniMap = (x: number, y: number) => {
    const viewport = canvasViewportRef.current;
    if (!viewport) {
      return;
    }
    const zoomScale = Math.max(0.1, zoomPercent / 100);
    setCanvasPan({
      x: viewport.clientWidth / 2 - x * zoomScale,
      y: viewport.clientHeight / 2 - y * zoomScale,
    });
  };

  /** The part of the canvas that the step form and the tools do not cover. */
  const visibleCanvasArea = () => {
    const viewport = canvasViewportRef.current;
    const covered = bottomBarRef.current?.offsetHeight ?? 0;
    const width = viewport?.clientWidth ?? 0;
    // The side panel lies over the right side of the canvas. Matches .side-panel in style.css.
    const panel = sidePanelOpen && width > 900 ? 360 : 0;
    return { width: width - panel, height: Math.max(160, (viewport?.clientHeight ?? 0) - covered - 40) };
  };

  const fitCanvasToView = (minZoom = 40) => {
    const area = visibleCanvasArea();
    if (positionedNodes.length === 0) {
      setZoomPercent(100);
      setCanvasPan({ x: 0, y: 0 });
      return;
    }
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const node of positionedNodes) {
      const override = nodePositionOverrides[node.container.id];
      const x = override?.x ?? node.x;
      const y = override?.y ?? node.y;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + NODE_WIDTH);
      maxY = Math.max(maxY, y + estimateNodeHeight(node.container));
    }
    const padding = 24;
    const worldWidth = Math.max(1, maxX - minX + padding * 2);
    const worldHeight = Math.max(1, maxY - minY + padding * 2);
    const nextScale = Math.min(area.width / worldWidth, area.height / worldHeight);
    const zoom = Math.max(minZoom, Math.min(100, Math.floor(nextScale * 20) * 5));
    const zoomScale = zoom / 100;
    // When the map does not fit at the smallest zoom, show the beginning instead of the middle.
    const align = (size: number, min: number, max: number) =>
      (max - min + padding * 2) * zoomScale > size ? padding - min * zoomScale : size / 2 - ((min + max) / 2) * zoomScale;
    setZoomPercent(zoom);
    setCanvasPan({
      x: align(area.width, minX, maxX),
      y: align(area.height, minY, maxY),
    });
  };

  useLayoutEffect(() => {
    if (view === "editor" && fitWhenReadyRef.current && fitWhenReadyRef.current === selectedWorkflowId && positionedNodes.length > 0) {
      fitWhenReadyRef.current = null;
      fitCanvasToView(70);
    }
  }, [positionedNodes, scaleChanges, selectedWorkflowId, view]);

  // Moves the canvas when the chosen step or connection would be hidden behind its own form.
  const selectedEdge = canvasEdges.find((edge) => edge.id === selectedConnection?.id);
  useEffect(() => {
    const node = positionedNodeById.get(selectedContainerId);
    const box = node
      ? { x: node.x, y: node.y, width: NODE_WIDTH, height: estimateNodeHeight(node.container) }
      : selectedEdge
        ? { x: selectedEdge.labelX - 110, y: selectedEdge.labelY - 40, width: 220, height: 80 }
        : null;
    if (!box || view !== "editor") {
      return;
    }
    const area = visibleCanvasArea();
    const scale = zoomPercent / 100;
    const margin = 24;
    const shift = (start: number, length: number, size: number) =>
      start < margin ? margin - start : Math.min(0, size - margin - start - length);
    const dx = shift(box.x * scale + canvasPan.x, box.width * scale, area.width);
    const dy = shift(box.y * scale + canvasPan.y, box.height * scale, area.height);
    if (dx !== 0 || dy !== 0) {
      setCanvasPan((old) => ({ x: old.x + dx, y: old.y + dy }));
    }
  }, [selectedContainerId, positionedNodeById.has(selectedContainerId), selectedEdge?.id]);

  const selectAdjacentContainer = (step: -1 | 1) => {
    if (visibleContainerIds.length === 0) {
      return;
    }
    const index = visibleContainerIds.indexOf(selectedContainerId);
    if (index === -1) {
      void leaveStep(() => selectStep(visibleContainerIds[0]));
      return;
    }
    const nextIndex = Math.max(0, Math.min(index + step, visibleContainerIds.length - 1));
    void leaveStep(() => selectStep(visibleContainerIds[nextIndex]));
  };

  const undoLastCommand = async () => {
    if (historyBusyRef.current) {
      return;
    }
    const command = historyRef.current.undo[historyRef.current.undo.length - 1];
    if (!command) {
      return;
    }
    historyBusyRef.current = true;
    setBusy(true);
    try {
      await command.undo();
      historyRef.current.undo.pop();
      historyRef.current.redo.push(command);
      setLastActionLabel(`Undid ${command.label}`);
      syncHistoryCounts();
      scheduleAutosaveStatus();
      setNotice({ kind: "info", message: `Undid: ${command.label}` });
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
      setSaveState("error");
    } finally {
      historyBusyRef.current = false;
      setBusy(false);
    }
  };

  const redoLastCommand = async () => {
    if (historyBusyRef.current) {
      return;
    }
    const command = historyRef.current.redo[historyRef.current.redo.length - 1];
    if (!command) {
      return;
    }
    historyBusyRef.current = true;
    setBusy(true);
    try {
      await command.redo();
      historyRef.current.redo.pop();
      historyRef.current.undo.push(command);
      setLastActionLabel(`Redid ${command.label}`);
      syncHistoryCounts();
      scheduleAutosaveStatus();
      setNotice({ kind: "info", message: `Redid: ${command.label}` });
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
      setSaveState("error");
    } finally {
      historyBusyRef.current = false;
      setBusy(false);
    }
  };

  const retryAutosave = async () => {
    if (!autosaveRetryRef.current) {
      return;
    }
    try {
      setBusy(true);
      setSaveState("saving");
      await autosaveRetryRef.current();
      autosaveRetryRef.current = null;
      setSaveState("saved");
    } catch (error) {
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const openProjectById = (projectId: string) => {
    const projectWorkflows = snapshot.workflows.filter((workflow) => workflow.projectId === projectId);
    setSelectedProjectId(projectId);
    setSelectedWorkflowId(projectWorkflows[0]?.id ?? "");
    setView("editor");
  };

  const openProjectModal = (mode: ProjectModalState["mode"], project?: { id: string; name: string; description: string }) => {
    if (mode === "edit" && project) {
      setProjectName(project.name);
      setProjectDescription(project.description);
      setProjectTemplateId("blank");
      setProjectModal({ mode: "edit", projectId: project.id });
      return;
    }
    setProjectName("");
    setProjectDescription("");
    setProjectTemplateId("blank");
    setProjectModal({ mode: "create", templateId: "blank" });
  };

  const saveProjectModal = async () => {
    if (!projectModal) {
      return;
    }
    if (projectModal.mode === "create") {
      if (!projectName.trim()) {
        setNotice({ kind: "error", message: "Project name is required." });
        return;
      }
      try {
        setBusy(true);
        const project = await api.createProject(projectName, projectDescription);
        const starter = STARTER_TEMPLATES.find((template) => template.id === projectTemplateId) ?? STARTER_TEMPLATES[0];
        const workflow = await createStarterTemplateWorkflow(project.id, starter);
        setSelectedProjectId(project.id);
        setSelectedWorkflowId(workflow?.id ?? "");
        setProjectModal(null);
        setView(workflow ? "editor" : "projects");
        await refresh(starter.id === "blank" ? "Project created." : `Project created from ${starter.name}.`, {
          preferredProjectId: project.id,
          preferredWorkflowId: workflow?.id,
        });
      } catch (error) {
        setNotice({ kind: "error", message: normalizeError(error) });
      } finally {
        setBusy(false);
      }
      return;
    }
    const ok = await upsertProject(projectModal.mode === "edit" ? projectModal.projectId : undefined);
    if (ok) {
      setProjectModal(null);
    }
  };

  function connectionSummary(connectionId: string) {
    const connection = connectionsInWorkflow.find((item) => item.id === connectionId);
    if (!connection) {
      return "Unknown connection";
    }
    const from = containersInWorkflow.find((c) => c.id === connection.fromContainerId)?.title ?? "Unknown";
    const to = containersInWorkflow.find((c) => c.id === connection.toContainerId)?.title ?? "Unknown";
    return `${from} -> ${to}`;
  }

  const commentTargetSummary = (comment: FlowComment) => {
    if (comment.targetType === "container") {
      const container = containersInWorkflow.find((item) => item.id === comment.targetId);
      return container ? `Container: ${container.title}` : "Container: unknown";
    }
    return `Connection: ${connectionSummary(comment.targetId)}`;
  };

  const collectCommentSubtree = (rootCommentId: string, comments: FlowComment[]) => {
    const byParent = new Map<string, FlowComment[]>();
    for (const comment of comments) {
      if (!comment.parentCommentId) {
        continue;
      }
      const list = byParent.get(comment.parentCommentId) ?? [];
      list.push(comment);
      byParent.set(comment.parentCommentId, list);
    }
    const root = comments.find((comment) => comment.id === rootCommentId);
    if (!root) {
      return [];
    }
    const collected: FlowComment[] = [];
    const queue: FlowComment[] = [root];
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) {
        continue;
      }
      collected.push(current);
      for (const child of byParent.get(current.id) ?? []) {
        queue.push(child);
      }
    }
    return collected;
  };

  const restoreCommentsWithMaps = async (
    comments: FlowComment[],
    containerIdMap: Map<string, string> = new Map(),
    connectionIdMap: Map<string, string> = new Map(),
  ) => {
    if (comments.length === 0) {
      return new Map<string, string>();
    }
    const oldToNewCommentId = new Map<string, string>();
    const pending = [...comments].sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
    let stalledPasses = 0;
    while (pending.length > 0) {
      const current = pending.shift();
      if (!current) {
        continue;
      }
      if (current.parentCommentId && !oldToNewCommentId.has(current.parentCommentId)) {
        pending.push(current);
        stalledPasses += 1;
        if (stalledPasses > pending.length + 1) {
          throw new Error("Failed to restore comment thread hierarchy.");
        }
        continue;
      }
      stalledPasses = 0;
      const mappedTargetId =
        current.targetType === "container"
          ? containerIdMap.get(current.targetId) ?? current.targetId
          : connectionIdMap.get(current.targetId) ?? current.targetId;
      const created = await api.createComment({
        workflowId: current.workflowId,
        targetType: current.targetType,
        targetId: mappedTargetId,
        author: current.author,
        source: current.source,
        body: current.body,
        status: current.status,
        parentCommentId: current.parentCommentId ? oldToNewCommentId.get(current.parentCommentId) ?? null : null,
      });
      oldToNewCommentId.set(current.id, created.id);
    }
    return oldToNewCommentId;
  };

  const focusCommentTarget = (comment: FlowComment) => {
    if (comment.targetType === "container") {
      selectStep(comment.targetId);
      return;
    }
    setHoveredConnectionId(comment.targetId);
  };

  const mergeNodeSummary = (mergeNode: MergeNode) => {
    const target = containersInWorkflow.find((container) => container.id === mergeNode.targetContainerId)?.title ?? "Unknown";
    return `${mergeNode.mergeLogicType} merge into ${target}`;
  };

  const canvasScaleStyle: CSSProperties = {
    transform: `translate(${canvasPan.x}px, ${canvasPan.y}px) scale(${zoomPercent / 100})`,
    transformOrigin: "0 0",
  };

  const openWorkflowCreateModal = () => {
    setWorkflowCreateModal({
      name: "",
      description: "",
    });
  };

  const openWorkflowRenameModal = () => {
    if (selectedWorkflow) {
      setWorkflowCreateModal({
        id: selectedWorkflow.id,
        name: selectedWorkflow.name,
        description: selectedWorkflow.description ?? "",
      });
    }
  };

  const openExportDialog = () => void leaveStep(() => setTransferDialog("export"));
  const exportText = useMemo(
    () => (transferDialog === "export" && appMap ? writeFunctionMap(toFunctionMap(appMap), { positions: true }) : ""),
    [transferDialog, containersInWorkflow, connectionsInWorkflow, mergeNodesInWorkflow, selectedWorkflow],
  );

  const openMergeNodeCreateModal = () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a map first." });
      return;
    }
    setMergeNodeModal({
      id: null,
      targetContainerId: selectedContainerId || "",
      mergeLogicType: "AND",
      label: "",
    });
  };

  const openMergeNodeEditModal = (mergeNodeId: string) => {
    const mergeNode = mergeNodesInWorkflow.find((node) => node.id === mergeNodeId);
    if (!mergeNode) {
      setNotice({ kind: "error", message: "Merge node no longer exists." });
      return;
    }
    setMergeNodeModal({
      id: mergeNode.id,
      targetContainerId: mergeNode.targetContainerId,
      mergeLogicType: mergeNode.mergeLogicType,
      label: mergeNode.label ?? "",
    });
  };

  const openCommentCreateModal = (targetType: CommentTargetType, targetId: string, parentCommentId: string | null = null) => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a map first." });
      return;
    }
    if (!targetId) {
      setNotice({ kind: "error", message: "Select a valid comment target first." });
      return;
    }
    setCommentModal({
      id: null,
      targetType,
      targetId,
      author: "Local User",
      source: "manual",
      body: "",
      status: "open",
      parentCommentId,
    });
  };

  const openCommentEditModal = (commentId: string) => {
    const comment = commentsInWorkflow.find((item) => item.id === commentId);
    if (!comment) {
      setNotice({ kind: "error", message: "Comment no longer exists." });
      return;
    }
    setCommentModal({
      id: comment.id,
      targetType: comment.targetType,
      targetId: comment.targetId,
      author: comment.author,
      source: comment.source,
      body: comment.body,
      status: comment.status,
      parentCommentId: comment.parentCommentId,
    });
  };

  const submitMergeNodeModal = async () => {
    if (!mergeNodeModal) {
      return;
    }
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a map first." });
      return;
    }
    if (!mergeNodeModal.targetContainerId) {
      setNotice({ kind: "error", message: "Merge target step is required." });
      return;
    }
    try {
      setBusy(true);
      if (mergeNodeModal.id) {
        const beforeMergeNode = mergeNodesInWorkflow.find((node) => node.id === mergeNodeModal.id);
        if (!beforeMergeNode) {
          throw new Error("Merge node no longer exists.");
        }
        const afterMergeNode = await api.updateMergeNode({
          id: mergeNodeModal.id,
          targetContainerId: mergeNodeModal.targetContainerId,
          mergeLogicType: mergeNodeModal.mergeLogicType,
          label: mergeNodeModal.label,
        });
        pushHistoryCommand({
          label: "Update merge node",
          undo: async () => {
            await api.updateMergeNode({
              id: beforeMergeNode.id,
              targetContainerId: beforeMergeNode.targetContainerId,
              mergeLogicType: beforeMergeNode.mergeLogicType,
              label: beforeMergeNode.label ?? "",
            });
            await refresh();
          },
          redo: async () => {
            await api.updateMergeNode({
              id: afterMergeNode.id,
              targetContainerId: afterMergeNode.targetContainerId,
              mergeLogicType: afterMergeNode.mergeLogicType,
              label: afterMergeNode.label ?? "",
            });
            await refresh();
          },
        });
        await refresh("Merge node updated.");
      } else {
        const createInput = {
          workflowId: selectedWorkflowId,
          targetContainerId: mergeNodeModal.targetContainerId,
          mergeLogicType: mergeNodeModal.mergeLogicType,
          label: mergeNodeModal.label,
        };
        let currentMergeNodeId = (await api.createMergeNode(createInput)).id;
        pushHistoryCommand({
          label: "Create merge node",
          undo: async () => {
            await api.deleteMergeNode(currentMergeNodeId);
            await refresh();
          },
          redo: async () => {
            const recreated = await api.createMergeNode(createInput);
            currentMergeNodeId = recreated.id;
            await refresh();
          },
        });
        await refresh("Merge node created.");
      }
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      setMergeNodeModal(null);
    } catch (error) {
      autosaveRetryRef.current = () => submitMergeNodeModal();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const deleteMergeNode = async (mergeNodeId: string) => {
    try {
      setBusy(true);
      const beforeMergeNode = mergeNodesInWorkflow.find((node) => node.id === mergeNodeId);
      if (!beforeMergeNode) {
        throw new Error("Merge node no longer exists.");
      }
      let currentMergeNodeId = beforeMergeNode.id;
      await api.deleteMergeNode(currentMergeNodeId);
      pushHistoryCommand({
        label: "Delete merge node",
        undo: async () => {
          const recreated = await api.createMergeNode({
            workflowId: beforeMergeNode.workflowId,
            targetContainerId: beforeMergeNode.targetContainerId,
            mergeLogicType: beforeMergeNode.mergeLogicType,
            label: beforeMergeNode.label ?? "",
          });
          currentMergeNodeId = recreated.id;
          await refresh();
        },
        redo: async () => {
          await api.deleteMergeNode(currentMergeNodeId);
          await refresh();
        },
      });
      await refresh("Merge node removed. Use Undo to restore it.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => deleteMergeNode(mergeNodeId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const submitCommentModal = async () => {
    if (!commentModal) {
      return;
    }
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a map first." });
      return;
    }
    if (!commentModal.body.trim()) {
      setNotice({ kind: "error", message: "Comment text is required." });
      return;
    }
    try {
      setBusy(true);
      if (commentModal.id) {
        const beforeComment = commentsInWorkflow.find((comment) => comment.id === commentModal.id);
        if (!beforeComment) {
          throw new Error("Comment no longer exists.");
        }
        const afterComment = await api.updateComment({
          id: commentModal.id,
          author: commentModal.author,
          source: commentModal.source,
          body: commentModal.body,
          status: commentModal.status,
        });
        pushHistoryCommand({
          label: "Update comment",
          undo: async () => {
            await api.updateComment({
              id: beforeComment.id,
              author: beforeComment.author,
              source: beforeComment.source,
              body: beforeComment.body,
              status: beforeComment.status,
            });
            await refresh();
          },
          redo: async () => {
            await api.updateComment({
              id: afterComment.id,
              author: afterComment.author,
              source: afterComment.source,
              body: afterComment.body,
              status: afterComment.status,
            });
            await refresh();
          },
        });
        await refresh("Comment updated.");
      } else {
        const createInput = {
          workflowId: selectedWorkflowId,
          targetType: commentModal.targetType,
          targetId: commentModal.targetId,
          author: commentModal.author,
          source: commentModal.source,
          body: commentModal.body,
          status: commentModal.status,
          parentCommentId: commentModal.parentCommentId,
        };
        let createdCommentId = (await api.createComment(createInput)).id;
        pushHistoryCommand({
          label: "Create comment",
          undo: async () => {
            await api.deleteComment(createdCommentId);
            await refresh();
          },
          redo: async () => {
            const recreated = await api.createComment(createInput);
            createdCommentId = recreated.id;
            await refresh();
          },
        });
        await refresh("Comment added.");
      }
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      setCommentModal(null);
    } catch (error) {
      autosaveRetryRef.current = () => submitCommentModal();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const deleteComment = async (commentId: string) => {
    try {
      setBusy(true);
      const beforeComment = commentsInWorkflow.find((comment) => comment.id === commentId);
      if (!beforeComment) {
        throw new Error("Comment no longer exists.");
      }
      const deletedCommentThread = collectCommentSubtree(beforeComment.id, commentsInWorkflow);
      let currentCommentId = beforeComment.id;
      await api.deleteComment(currentCommentId);
      pushHistoryCommand({
        label: "Delete comment",
        undo: async () => {
          const recreatedIds = await restoreCommentsWithMaps(deletedCommentThread);
          currentCommentId = recreatedIds.get(beforeComment.id) ?? currentCommentId;
          await refresh();
        },
        redo: async () => {
          await api.deleteComment(currentCommentId);
          await refresh();
        },
      });
      await refresh("Comment removed. Use Undo to restore it.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => deleteComment(commentId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const closeDeleteDialog = () => {
    if (!busy) {
      setDeleteDialog(null);
    }
  };

  const submitWorkflowCreateModal = async () => {
    if (!workflowCreateModal) {
      return;
    }
    if (!selectedProjectId) {
      setNotice({ kind: "error", message: "Choose a project first." });
      return;
    }
    if (!workflowCreateModal.name.trim()) {
      setNotice({ kind: "error", message: "Map name is required." });
      return;
    }
    try {
      setBusy(true);
      if (workflowCreateModal.id) {
        await api.updateWorkflow(workflowCreateModal.id, workflowCreateModal.name, workflowCreateModal.description);
        setWorkflowCreateModal(null);
        await refresh();
        return;
      }
      const workflow = await api.createWorkflow(selectedProjectId, workflowCreateModal.name, workflowCreateModal.description);
      startProvisionedWorkflowIds.current.add(workflow.id);
      await api.createContainer({
        workflowId: workflow.id,
        parentContainerId: null,
        title: "START",
        description: "Entry point for this map",
        containerType: "step",
        color: "green",
        positionIndex: 0,
        metadata: { system: "start", fixed: true },
      });
      setWorkflowCreateModal(null);
      selectStep("");
      setMapTrail((old) => (workflowCreateModal.fromStep ? [...old, selectedWorkflowId] : []));
      await refresh(undefined, { preferredProjectId: selectedProjectId, preferredWorkflowId: workflow.id });
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteDialog = async () => {
    if (!deleteDialog) {
      return;
    }
    try {
      setBusy(true);
      if (deleteDialog.kind === "project") {
        await api.deleteProject(deleteDialog.id, deleteDialog.challenge.token, deleteDialog.inputCode.trim());
        setSelectedProjectId("");
        setSelectedWorkflowId("");
        setView("projects");
        await refresh("Project deleted.");
      } else {
        await api.deleteWorkflow(deleteDialog.id, deleteDialog.challenge.token, deleteDialog.inputCode.trim());
        setSelectedWorkflowId("");
        resetContainerDraft();
        await refresh("Map deleted.");
      }
      setDeleteDialog(null);
    } catch (error) {
      setDeleteDialog((old) => (old ? { ...old, error: normalizeError(error), inputCode: "" } : null));
    } finally {
      setBusy(false);
    }
  };

  const runCommand = (command: CommandPaletteItem) => {
    if (command.disabled) {
      return;
    }
    setCommandPaletteOpen(false);
    setCommandQuery("");
    command.run();
  };

  const closeContextMenu = (restoreFocus = true) => {
    if (!contextMenu) {
      return;
    }
    const opener = contextMenuOpenerRef.current;
    contextMenuOpenerRef.current = null;
    setContextMenu(null);
    if (!restoreFocus) {
      return;
    }
    window.requestAnimationFrame(() => {
      opener?.focus();
    });
  };

  const handleContextMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      closeContextMenu();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    event.preventDefault();
    const buttons = Array.from(contextMenuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    if (buttons.length === 0) {
      return;
    }
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const direction = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex = currentIndex === -1 ? 0 : (currentIndex + direction + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
  };

  const commandItems: CommandPaletteItem[] = [
    {
      id: "create-workflow",
      label: "New map",
      hint: "Start a new map in the selected project",
      disabled: !selectedProjectId,
      run: openWorkflowCreateModal,
    },
    {
      id: "create-container",
      label: "Add step",
      hint: "Add a new step, decision, input, or output",
      disabled: !selectedWorkflowId,
      run: () => void addStep("step"),
    },
    {
      id: "create-connection",
      label: "Connect the chosen step",
      hint: "Then click the step that comes after it",
      disabled: !selectedContainerId,
      run: () => startConnect(),
    },
    {
      id: "duplicate-container",
      label: "Duplicate the chosen step",
      hint: "Copy the selected non-START",
      disabled: !selectedContainerId || isStartContainerSelected,
      run: () => void duplicateContainer(),
    },
    {
      id: "fit-view",
      label: "Fit map to screen",
      hint: "Zoom and pan so the map fits",
      disabled: !selectedWorkflowId,
      run: () => fitCanvasToView(),
    },
    {
      id: "check",
      label: "Check this map",
      hint: "List steps and paths that make no sense",
      disabled: !selectedWorkflowId,
      run: () => {
        setMapUpdate(null);
        setCheckOpen(true);
      },
    },
    {
      id: "change-with-ai",
      label: "Change this map with AI",
      hint: "Copy a request, paste the answer, see what changed",
      disabled: !selectedWorkflowId,
      run: () => setAiDialog({ fixProblems: false }),
    },
    {
      id: "link-file",
      label: linkedFile ? "Linked file" : "Link this map to a file",
      hint: "The map follows the file when an AI tool changes it",
      disabled: !selectedWorkflowId,
      run: () => setFileDialogOpen(true),
    },
    {
      id: "import-export",
      label: "Import a map",
      hint: "Open a JSON file or paste JSON",
      disabled: false,
      run: () => setTransferDialog("import"),
    },
    {
      id: "export",
      label: "Export this map",
      hint: "Get the map as JSON",
      disabled: !selectedWorkflowId,
      run: openExportDialog,
    },
    {
      id: "settings",
      label: "Settings",
      hint: "Text size, UI scale and space between steps",
      disabled: false,
      run: () => setSettingsOpen(true),
    },
  ];

  const filteredCommands = commandItems.filter((command) => {
    const query = commandQuery.trim().toLowerCase();
    if (!query) {
      return true;
    }
    return `${command.label} ${command.hint}`.toLowerCase().includes(query);
  });
  const contextMenuContainer = contextMenu?.kind === "container"
    ? containersInWorkflow.find((container) => container.id === contextMenu.targetId)
    : null;
  const contextMenuContainerIsStart = Boolean(contextMenuContainer?.metadata?.system === "start");

  const openContainerContextMenu = (containerId: string, x: number, y: number) => {
    contextMenuOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    selectStep(containerId);
    setContextMenu({ kind: "container", targetId: containerId, x, y });
  };

  const openConnectionContextMenu = (connectionId: string, x: number, y: number) => {
    contextMenuOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setHoveredConnectionId(connectionId);
    setContextMenu({ kind: "connection", targetId: connectionId, x, y });
  };

  // Parked advanced-feature UI entry points / derived state (chrome removed; logic retained for re-enable).
  void ({
    setReuseSourceProjectId,
    setReuseSourceWorkflowId,
    setReuseName,
    setReuseNotes,
    setCommentFilter,
    setCommentSearch,
    commentCountByContainer,
    commentCountByConnection,
    filteredComments,
    sourceWorkflows,
    runReuse,
    commentTargetSummary,
    focusCommentTarget,
    mergeNodeSummary,
    openMergeNodeCreateModal,
    openMergeNodeEditModal,
    openCommentCreateModal,
    openCommentEditModal,
  });

  const contextMenuStyle: CSSProperties | undefined = contextMenu
    ? {
        left: `${Math.max(8, Math.min(contextMenu.x, window.innerWidth - 228))}px`,
        top: `${Math.max(8, Math.min(contextMenu.y, window.innerHeight - (contextMenu.kind === "container" ? 250 : 170)))}px`,
      }
    : undefined;

  return (
    <div className="app-shell">
      {aiDialog && appMap ? (
        <AiChangeDialog
          mapName={appMap.workflow.name}
          problemCount={findings.length}
          fixProblems={aiDialog.fixProblems}
          fileName={linkedFile ? fileNameOf(linkedFile.path) : null}
          changesOf={changesOf}
          onCopy={(request, withProblems) => void copyChangeRequest(request, withProblems)}
          onOpenFile={async () => (await openMapFile())?.text ?? null}
          onApply={(map) => void applyAiAnswer(map)}
          onClose={() => setAiDialog(null)}
        />
      ) : null}
      {fileDialogOpen && selectedWorkflow ? (
        <FileLinkDialog
          mapName={selectedWorkflow.name}
          path={linkedFile?.path ?? null}
          state={fileState}
          onChoose={chooseLinkedFile}
          onCreate={createLinkedFile}
          onLink={linkFile}
          onUnlink={() => void unlinkFile()}
          onClose={() => setFileDialogOpen(false)}
        />
      ) : null}
      {transferDialog === "import" ? (
        <Dialog title="Import a map" className="dialog-wide" onClose={closeImport}>
          <p className="hint">
            Let an AI write the map: copy the instructions, add what you want mapped (such as "save a bill"), then open the
            JSON it gives you.
          </p>
          <div className="actions">
            <Button
              onClick={async () => {
                const file = await openMapFile();
                if (file) {
                  setImportText(file.text);
                  setImportPath(file.path);
                }
              }}
            >
              Open JSON file
            </Button>
            <Button onClick={() => void copyAiInstructions()}>Copy AI instructions</Button>
            <Button
              onClick={() => {
                setImportText(JSON.stringify(EXAMPLE_FUNCTION_MAP, null, 2));
                setImportPath(null);
              }}
            >
              Load example
            </Button>
          </div>
          <label>
            Map as JSON
            <textarea
              className="code-field"
              spellCheck={false}
              value={importText}
              onChange={(event) => setImportText(event.target.value)}
              placeholder="Open a file or paste the JSON here"
            />
          </label>
          {importCheck?.ok ? (
            <p role="status">
              Ready: "{importCheck.map.name}" with {importCheck.map.containers.length} steps and{" "}
              {importCheck.map.connections.length} connections.
            </p>
          ) : null}
          {importCheck && !importCheck.ok ? <ProblemList problems={importCheck.problems} action="importing" /> : null}
          {importPath ? (
            <label className="check-field">
              <input type="checkbox" checked={linkOnImport} onChange={(event) => setLinkOnImport(event.target.checked)} />
              {`Keep linked to ${fileNameOf(importPath)}: a change in the file or in the map shows up in the other`}
            </label>
          ) : null}
          {selectedWorkflow ? (
            <label className="check-field">
              <input type="checkbox" checked={replaceOnImport} onChange={(event) => setReplaceOnImport(event.target.checked)} />
              Replace "{selectedWorkflow.name}" instead of adding a new map (you can undo this)
            </label>
          ) : null}
          <div className="actions actions-end">
            <Button onClick={closeImport}>Cancel</Button>
            <Button variant="primary" onClick={() => void runImport()} disabled={!selectedProjectId || !importCheck?.ok}>
              {replaceOnImport && selectedWorkflow ? "Replace map" : "Import map"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {transferDialog === "export" ? (
        <Dialog title={`Export "${selectedWorkflow?.name ?? ""}"`} className="dialog-wide" onClose={() => setTransferDialog(null)}>
          <label>
            Map as JSON
            <textarea className="code-field" value={exportText} readOnly />
          </label>
          <div className="actions actions-end">
            <Button onClick={() => setTransferDialog(null)}>Close</Button>
            <Button onClick={() => void saveMapFile()} disabled={!exportText}>
              Save as file
            </Button>
            <Button variant="primary" onClick={() => void copyExport()} disabled={!exportText}>
              Copy JSON
            </Button>
          </div>
        </Dialog>
      ) : null}

      {notice ? (
        <div className="toast-stack" role="region" aria-label="Notifications">
          <div className={`toast ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"} aria-live={notice.kind === "error" ? "assertive" : "polite"}>
            <span>{notice.message}</span>
            <Button variant="quiet" icon="close" aria-label="Close message" onClick={() => setNotice(null)} />
          </div>
        </div>
      ) : null}
      {contextMenu ? (
        <div
          ref={contextMenuRef}
          className="menu menu-fixed"
          style={contextMenuStyle}
          role="menu"
          aria-label={contextMenu.kind === "container" ? "Step actions" : "Connection actions"}
          onKeyDown={handleContextMenuKeyDown}
        >
          {contextMenu.kind === "container" ? (
            <>
              <MenuItem
                onClick={() => {
                  closeContextMenu(false);
                  startConnect(contextMenu.targetId);
                }}
              >
                Connect
              </MenuItem>
              <MenuItem
                onClick={() => {
                  closeContextMenu(false);
                  void duplicateContainer(contextMenu.targetId);
                }}
                disabled={contextMenuContainerIsStart}
              >
                Duplicate
              </MenuItem>
              <MenuItem
                danger
                onClick={() => {
                  closeContextMenu(false);
                  void removeContainer(contextMenu.targetId);
                }}
                disabled={contextMenuContainerIsStart}
              >
                Delete
              </MenuItem>
            </>
          ) : (
            <>
              <MenuItem
                onClick={() => {
                  closeContextMenu(false);
                  void leaveStep(() => selectConnection(contextMenu.targetId));
                }}
              >
                Edit
              </MenuItem>
              <MenuItem
                danger
                onClick={() => {
                  closeContextMenu(false);
                  void deleteConnection(contextMenu.targetId);
                }}
              >
                Delete
              </MenuItem>
            </>
          )}
        </div>
      ) : null}
      {view === "projects" ? (
        <ProjectHubView
          projects={snapshot.projects}
          workflows={snapshot.workflows}
          containers={snapshot.containers}
          onCreateProject={() => openProjectModal("create")}
          onOpenProject={openProjectById}
          onEditProject={(project) => {
            setSelectedProjectId(project.id);
            openProjectModal("edit", project);
          }}
          onDeleteProject={(project) => void beginDeleteProject(project.id, project.name)}
          onSettings={() => setSettingsOpen(true)}
        />
      ) : (
        <>
          <EditorHeader
            projectName={selectedProject?.name ?? ""}
            selectedWorkflow={selectedWorkflow}
            workflows={workflowsInProject}
            saveState={saveState}
            canRetrySave={Boolean(autosaveRetryRef.current)}
            previousMapName={previousMap?.name ?? null}
            filePath={linkedFile?.path ?? null}
            fileState={fileState}
            findings={findings}
            checkOpen={checkOpen && !mapUpdate}
            onBackToMap={() =>
              void leaveStep(() => {
                selectStep("");
                setMapTrail((old) => old.slice(0, -1));
                setSelectedWorkflowId(previousMap?.id ?? selectedWorkflowId);
              })
            }
            onFileLink={() => void leaveStep(() => setFileDialogOpen(true))}
            onToggleCheck={() => {
              setCheckOpen(!checkOpen || mapUpdate != null);
              setMapUpdate(null);
            }}
            onChangeWithAi={() => void leaveStep(() => setAiDialog({ fixProblems: false }))}
            onSettings={() => setSettingsOpen(true)}
            onBack={() =>
              void leaveStep(() => {
                selectStep("");
                setMapTrail([]);
                setView("projects");
              })
            }
            onSelectWorkflow={(workflowId) =>
              void leaveStep(() => {
                selectStep("");
                setMapTrail([]);
                setSelectedWorkflowId(workflowId);
              })
            }
            onCreateWorkflow={() => void leaveStep(openWorkflowCreateModal)}
            onRenameWorkflow={openWorkflowRenameModal}
            onDeleteWorkflow={() => void removeWorkflow()}
            onRetrySave={() => void retryAutosave()}
            onExport={openExportDialog}
            onImport={() => void leaveStep(() => setTransferDialog("import"))}
          />
          <WorkflowEditorView
            selectedWorkflow={selectedWorkflow}
            selectedStep={selectedContainer}
            isStartSelected={isStartContainerSelected}
            newStepId={newStepId}
            stepIsDirty={stepIsDirty}
            containersInWorkflow={containersInWorkflow}
            containerDraft={containerDraft}
            setContainerDraft={setContainerDraft}
            positionedNodes={positionedNodes}
            nodePositionOverrides={nodePositionOverrides}
            canvasStageSize={canvasStageSize}
            childMap={childMap}
            collapsedContainerIds={collapsedContainerIds}
            canvasScaleStyle={canvasScaleStyle}
            canvasViewportRef={canvasViewportRef}
            stageRef={stageRef}
            bottomBarRef={bottomBarRef}
            nodeRefs={nodeRefs}
            canvasEdges={canvasEdges}
            canvasMergeJunctions={canvasMergeJunctions}
            miniMapNodes={miniMapNodes}
            miniMapViewport={miniMapViewport}
            miniMapVisible={miniMapVisible}
            connectionDragPreview={connectionDragPreview}
            hoveredConnectionId={hoveredConnectionId}
            selectedConnection={selectedConnection}
            connectionIsDirty={connectionIsDirty}
            connectionDraft={connectionDraft}
            setConnectionDraft={setConnectionDraft}
            connectionTypes={CONTROL_FLOW_TYPES}
            connectionTypeLabels={CONNECTION_TYPE_LABELS}
            isConnectionTypeAllowed={(type) =>
              selectedConnection != null &&
              getConnectionValidationError(
                selectedConnection.fromContainerId,
                selectedConnection.toContainerId,
                type,
                selectedConnection.id,
              ) == null
            }
            connectFrom={connectFromId ? containerById.get(connectFromId) ?? null : null}
            flowControlTypes={FLOW_CONTROL_TYPES}
            stepContainerTypes={STEP_CONTAINER_TYPES}
            flowNodeLabels={FLOW_NODE_LABELS}
            colorForType={COLOR_BY_TYPE}
            containerColors={CONTAINER_COLORS}
            colorMeanings={COLOR_MEANINGS}
            otherMaps={workflowsInProject.filter((workflow) => workflow.id !== selectedWorkflowId).map((workflow) => workflow.name)}
            findingByStep={findingByStep}
            changedSteps={mapMarks.steps}
            changedConnections={mapMarks.connectionIds}
            onOpenMap={openLinkedMap}
            onShowFinding={showFinding}
            sidePanel={
              !selectedWorkflow ? null : mapUpdate ? (
                <ChangesPanel
                  title={mapUpdate.title}
                  changes={mapUpdate.changes}
                  canUndo={undoCount > 0}
                  onShow={showChange}
                  onUndo={() => void undoLastCommand()}
                  onClose={() => setMapUpdate(null)}
                />
              ) : checkOpen ? (
                <CheckPanel
                  findings={findings}
                  onShow={showFinding}
                  onFixWithAi={() => void leaveStep(() => setAiDialog({ fixProblems: true }))}
                  onClose={() => setCheckOpen(false)}
                />
              ) : null
            }
            onCreateWorkflow={openWorkflowCreateModal}
            onImport={() => setTransferDialog("import")}
            onAddStep={(type) => void addStep(type)}
            onSaveStep={() => void saveStep()}
            onDeleteStep={() => void removeContainer()}
            onDuplicateStep={() => void leaveStep(() => void duplicateContainer())}
            onCloseStep={() => void leaveStep(() => selectStep(""))}
            onStartConnect={() => startConnect()}
            onCancelConnect={() => setConnectFromId(null)}
            onSelectConnection={(connectionId) => {
              setConnectFromId(null);
              void leaveStep(() => selectConnection(connectionId));
            }}
            onSaveConnection={() => void saveConnection()}
            onDeleteConnection={(connectionId) => void deleteConnection(connectionId)}
            onConnectionHoverChange={setHoveredConnectionId}
            onToggleCollapse={toggleCollapse}
            onOpenContainerContextMenu={openContainerContextMenu}
            onOpenConnectionContextMenu={openConnectionContextMenu}
            onStartConnectionDrag={startConnectionDrag}
            onStartNodeDrag={startNodeDrag}
            onNodeClick={handleNodeClick}
            onAutoArrange={() => void autoArrangeCanvas()}
            onUpdateConnectionDrag={updateConnectionDrag}
            onCompleteConnectionDrag={(targetContainerId) => void completeConnectionDrag(targetContainerId)}
            isConnectionTargetValid={isConnectionTargetValid}
            onToggleMiniMap={() => setMiniMapVisible((old) => !old)}
            onMiniMapPan={panCanvasFromMiniMap}
            onStartCanvasPan={startCanvasPan}
            canUndo={undoCount > 0}
            canRedo={redoCount > 0}
            onUndo={() => void undoLastCommand()}
            onRedo={() => void redoLastCommand()}
            onFitToView={() => fitCanvasToView()}
            zoomPercent={zoomPercent}
            onZoomIn={() => setZoomPercent((prev) => Math.min(200, prev + 10))}
            onZoomOut={() => setZoomPercent((prev) => Math.max(40, prev - 10))}
          />
        </>
      )}
      {commandPaletteOpen ? (
        <Dialog title="Find an action" onClose={() => setCommandPaletteOpen(false)}>
          <label>
            Search
            <input
              autoFocus
              value={commandQuery}
              placeholder="Add step, import, fit"
              onChange={(event) => setCommandQuery(event.target.value)}
            />
          </label>
          <ul className="command-list">
            {filteredCommands.map((command) => (
              <li key={command.id}>
                <Button
                  variant="quiet"
                  className="command-item"
                  disabled={command.disabled}
                  onClick={() => runCommand(command)}
                >
                  <span>{command.label}</span>
                  <small>{command.hint}</small>
                </Button>
              </li>
            ))}
          </ul>
          {filteredCommands.length === 0 ? <p className="hint">No matching commands.</p> : null}
        </Dialog>
      ) : null}
      {projectModal ? (
        <Dialog title={projectModal.mode === "create" ? "New project" : "Edit project"} onClose={() => setProjectModal(null)}>
          <label>
            Name
            <input value={projectName} onChange={(event) => setProjectName(event.target.value)} />
          </label>
          <label>
            Description
            <textarea value={projectDescription} onChange={(event) => setProjectDescription(event.target.value)} />
          </label>
          {projectModal.mode === "create" ? (
            <label>
              Start with
              <select
                value={projectTemplateId}
                onChange={(event) => setProjectTemplateId(event.target.value as StarterTemplateId)}
              >
                {STARTER_TEMPLATES.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="actions actions-end">
            <Button onClick={() => setProjectModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void saveProjectModal()}>
              {projectModal.mode === "create" ? "Create" : "Save"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {workflowCreateModal ? (
        <Dialog title={workflowCreateModal.id ? "Rename map" : "New map"} onClose={() => setWorkflowCreateModal(null)}>
          <label>
            Name
            <input
              value={workflowCreateModal.name}
              onChange={(event) =>
                setWorkflowCreateModal((old) => (old ? { ...old, name: event.target.value } : null))
              }
            />
          </label>
          <label>
            Description
            <textarea
              value={workflowCreateModal.description}
              onChange={(event) =>
                setWorkflowCreateModal((old) => (old ? { ...old, description: event.target.value } : null))
              }
            />
          </label>
          <div className="actions actions-end">
            <Button onClick={() => setWorkflowCreateModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitWorkflowCreateModal()}>
              {workflowCreateModal.id ? "Save" : "Create"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {mergeNodeModal ? (
        <Dialog
          title={mergeNodeModal.id ? "Edit Merge Node" : "Create Merge Node"}
          className="dialog-wide"
          onClose={() => setMergeNodeModal(null)}
        >
          <label>
            Target Container
            <select
              value={mergeNodeModal.targetContainerId}
              onChange={(event) =>
                setMergeNodeModal((old) => (old ? { ...old, targetContainerId: event.target.value } : null))
              }
            >
              <option value="">Choose target</option>
              {containersInWorkflow.map((container) => (
                <option key={container.id} value={container.id}>
                  {container.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Merge Logic
            <select
              value={mergeNodeModal.mergeLogicType}
              onChange={(event) =>
                setMergeNodeModal((old) => (old ? { ...old, mergeLogicType: event.target.value as MergeLogicType } : null))
              }
            >
              {MERGE_LOGIC_TYPES.map((logic) => (
                <option key={logic} value={logic}>
                  {logic}
                </option>
              ))}
            </select>
          </label>
          <label>
            Label (optional)
            <input
              value={mergeNodeModal.label}
              onChange={(event) => setMergeNodeModal((old) => (old ? { ...old, label: event.target.value } : null))}
            />
          </label>
          <div className="actions actions-end">
            <Button onClick={() => setMergeNodeModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitMergeNodeModal()}>
              {mergeNodeModal.id ? "Save Merge Node" : "Create Merge Node"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {commentModal ? (
        <Dialog
          title={commentModal.id ? "Edit Comment" : "Add Comment"}
          className="dialog-wide"
          onClose={() => setCommentModal(null)}
        >
          <label>
            Author
            <input
              value={commentModal.author}
              onChange={(event) => setCommentModal((old) => (old ? { ...old, author: event.target.value } : null))}
            />
          </label>
          <label>
            Source
            <input
              value={commentModal.source}
              onChange={(event) => setCommentModal((old) => (old ? { ...old, source: event.target.value } : null))}
            />
          </label>
          <label>
            Status
            <select
              value={commentModal.status}
              onChange={(event) =>
                setCommentModal((old) =>
                  old ? { ...old, status: event.target.value as CommentStatus } : null,
                )
              }
            >
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
          <label>
            Comment
            <textarea
              value={commentModal.body}
              onChange={(event) => setCommentModal((old) => (old ? { ...old, body: event.target.value } : null))}
            />
          </label>
          <div className="actions actions-end">
            <Button onClick={() => setCommentModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitCommentModal()}>
              {commentModal.id ? "Save Comment" : "Add Comment"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {settingsOpen ? (
        <SettingsDialog settings={settings} onChange={changeSettings} onClose={() => setSettingsOpen(false)} />
      ) : null}
      {showShortcutHelp ? (
        <Dialog title="Keyboard shortcuts" onClose={() => setShowShortcutHelp(false)}>
          <ul className="shortcuts-list">
            <li><span>Ctrl+Z</span><span>Undo</span></li>
            <li><span>Ctrl+Shift+Z / Ctrl+Y</span><span>Redo</span></li>
            <li><span>Ctrl+K</span><span>Find an action</span></li>
            <li><span>Ctrl+S</span><span>Reload from the database</span></li>
            <li><span>N</span><span>Add step</span></li>
            <li><span>C</span><span>Connect the chosen step</span></li>
            <li><span>W</span><span>New map</span></li>
            <li><span>M</span><span>Show or hide the overview</span></li>
            <li><span>Arrow keys</span><span>Go to the next or previous step</span></li>
            <li><span>Delete</span><span>Delete the chosen step or connection</span></li>
            <li><span>Right-click</span><span>Actions for a step or connection</span></li>
            <li><span>Ctrl+mouse wheel</span><span>Zoom</span></li>
            <li><span>Escape</span><span>Close the details</span></li>
            <li><span>Ctrl+,</span><span>Settings</span></li>
            <li><span>Shift+/</span><span>Show this list</span></li>
          </ul>
          <div className="actions actions-end">
            <Button onClick={() => setShowShortcutHelp(false)}>
              Close
            </Button>
          </div>
        </Dialog>
      ) : null}
      {deleteDialog ? (
        <Dialog title={`Delete "${deleteDialog.name}"`} onClose={closeDeleteDialog}>
          <p>
            {`This deletes the ${deleteDialog.kind === "workflow" ? "map" : "project"}`}
            {deleteDialog.impactLines.length > 0 ? ` with ${deleteDialog.impactLines.join(", ")}` : ""} for good. You can't undo it.
          </p>
          <label>
            {`Type ${deleteDialog.challenge.challengeCode} to confirm (valid for ${deleteDialog.challenge.expiresInSeconds} seconds)`}
            <input
              value={deleteDialog.inputCode}
              onChange={(event) =>
                setDeleteDialog((old) => (old ? { ...old, inputCode: event.target.value, error: null } : null))
              }
            />
          </label>
          {deleteDialog.error ? <p className="error-text" role="alert">{deleteDialog.error}</p> : null}
          <div className="actions actions-end">
            <Button onClick={closeDeleteDialog}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deleteDialog.inputCode.trim() !== deleteDialog.challenge.challengeCode}
              onClick={() => void confirmDeleteDialog()}
            >
              Delete
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
