import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ProjectHubView } from "./components/ProjectHubView";
import { TopBar } from "./components/TopBar";
import { Dialog } from "./components/Dialog";
import { Button } from "./components/Button";
import { WorkflowEditorView } from "./components/WorkflowEditorView";
import { api } from "./lib/tauri";
import { evaluateExpression } from "./lib/expressions";
import { runWorkflowTestScenario, type ScenarioRunResult } from "./lib/scenarioRunner";
import { buildDefaultVariableContext, getParameterMappingsForTarget, listVisibleVariableNames } from "./lib/variables";
import { buildVariableValidationFindings } from "./lib/variableValidation";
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
  ParameterMapping,
  SimulationDecisionPolicy,
  SimulationEvent,
  SubflowCall,
  TestScenarioAssertion,
  ValidationSeverity,
  VariableScope,
  VariableType,
  WorkflowContract,
  WorkflowVariable,
  WorkflowValidationFinding,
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
  workflowContracts: [],
  subflowCalls: [],
  workflowVariables: [],
  parameterMappings: [],
  testScenarios: [],
};

const CONTAINER_TYPES: ContainerType[] = [
  "step", "decision", "group", "input", "output", "external",
  "split", "combine", "if_else", "multi_split", "end",
];
const FLOW_CONTROL_TYPES: ContainerType[] = ["split", "combine", "if_else", "multi_split", "end"];
const STEP_CONTAINER_TYPES: ContainerType[] = ["step", "decision", "group", "input", "output", "external"];
const CONTAINER_COLORS: ContainerColor[] = ["blue", "green", "yellow", "purple", "red", "orange", "gray"];
const CONTROL_FLOW_TYPES: ControlFlowType[] = ["THEN", "AND", "OR", "XOR", "LOOP", "ERROR"];
const MERGE_LOGIC_TYPES: MergeLogicType[] = ["AND", "OR", "XOR"];
const COLOR_MEANINGS: Record<ContainerColor, string> = {
  blue: "Normal process step",
  green: "START or input entry",
  yellow: "Decision / condition",
  purple: "AI-related step",
  red: "Error handling path",
  orange: "External system / API",
  gray: "Optional helper logic",
};

const FLOW_NODE_LABELS: Record<ContainerType, string> = {
  step: "Step",
  decision: "Decision",
  group: "Group",
  input: "Input",
  output: "Output",
  external: "External",
  split: "Split",
  combine: "Combine",
  if_else: "If / Else",
  multi_split: "Multi Split",
  end: "End",
};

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
    description: "Start with an empty project and create the first workflow yourself.",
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
    ],
    connections: [
      { fromIndex: 0, toIndex: 1, controlFlowType: "THEN" },
      { fromIndex: 1, toIndex: 2, controlFlowType: "THEN" },
      { fromIndex: 2, toIndex: 3, controlFlowType: "XOR", label: "approved" },
      { fromIndex: 2, toIndex: 4, controlFlowType: "XOR", label: "needs_changes" },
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
      { title: "Escalate", description: "Send urgent cases to a specialist.", containerType: "external", color: "red" },
      { title: "Send Outcome", description: "Confirm next steps to the customer.", containerType: "output", color: "purple" },
    ],
    connections: [
      { fromIndex: 0, toIndex: 1, controlFlowType: "THEN" },
      { fromIndex: 1, toIndex: 2, controlFlowType: "XOR", label: "standard" },
      { fromIndex: 1, toIndex: 3, controlFlowType: "XOR", label: "urgent" },
      { fromIndex: 2, toIndex: 4, controlFlowType: "THEN" },
      { fromIndex: 3, toIndex: 4, controlFlowType: "THEN" },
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
  const normalized = (label ?? "").trim().toUpperCase();
  if (normalized === "ELSE" || normalized === "FALSE" || normalized === "F") {
    return "false";
  }
  return "true";
}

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

type PanelSection = "container" | "danger";
type MobileEditorPanel = "left" | "canvas" | "right";

interface PositionedNode {
  container: FlowContainer;
  x: number;
  y: number;
  seeded: boolean;
}

const NODE_WIDTH = 260;
const NODE_HEIGHT = 132;
const CANVAS_COL_GAP = 150;
const CANVAS_ROW_GAP = 48;
const CANVAS_PADDING = 56;

interface CanvasEdge {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  controlFlowType: string;
  label: string | null;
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

interface OnboardingStep {
  label: string;
  done: boolean;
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
  name: string;
  description: string;
}

interface PanelCreateModalState {
  title: string;
  description: string;
  containerType: ContainerType;
  color: ContainerColor;
  parentContainerId: string | null;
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

interface SubflowCallModalState {
  id: string | null;
  sourceContainerId: string;
  targetWorkflowId: string;
  providedInputsText: string;
  expectedOutputsText: string;
  label: string;
}

interface SimulationCallFrame {
  callerContainerId: string;
  expectedOutputs: string[];
}

interface VariableModalState {
  id: string | null;
  scope: VariableScope;
  name: string;
  variableType: VariableType;
  defaultValue: string;
  containerId: string;
  subflowCallId: string;
}

interface ParameterMappingModalState {
  id: string | null;
  targetType: "container" | "subflow_call";
  targetId: string;
  mapKey: string;
  mapValue: string;
}

interface TestScenarioModalState {
  id: string | null;
  name: string;
  description: string;
  inputPayloadText: string;
  decisionPolicy: SimulationDecisionPolicy;
  maxSteps: number;
  assertionsText: string;
}

const buildWorkflowValidationFindings = (
  workflowId: string,
  projectId: string,
  workflows: { id: string; name: string; projectId: string }[],
  containers: FlowContainer[],
  connections: FlowConnection[],
  mergeNodes: MergeNode[],
  workflowContracts: WorkflowContract[],
  subflowCalls: SubflowCall[],
  workflowVariables: WorkflowVariable[],
  parameterMappings: ParameterMapping[],
): WorkflowValidationFinding[] => {
  if (!workflowId) {
    return [];
  }
  const findings: WorkflowValidationFinding[] = [];
  const containerById = new Map(containers.map((container) => [container.id, container]));
  const workflowById = new Map(workflows.map((workflow) => [workflow.id, workflow]));
  const contractByWorkflowId = new Map(workflowContracts.map((contract) => [contract.workflowId, contract]));
  const incomingMap = new Map<string, FlowConnection[]>();
  const outgoingMap = new Map<string, FlowConnection[]>();
  const startContainer = containers.find(
    (container) =>
      (container.metadata?.system as string | undefined) === "start" || container.title.toUpperCase() === "START",
  );

  const pushFinding = (
    code: string,
    severity: ValidationSeverity,
    message: string,
    targetType: WorkflowValidationFinding["targetType"],
    targetId?: string,
  ) => {
    findings.push({
      id: `${workflowId}:${code}:${targetType}:${targetId ?? "workflow"}`,
      code,
      severity,
      message,
      targetType,
      targetId,
    });
  };

  for (const connection of connections) {
    const fromExists = containerById.has(connection.fromContainerId);
    const toExists = containerById.has(connection.toContainerId);
    if (!fromExists || !toExists) {
      pushFinding(
        "BROKEN_REFERENCE",
        "error",
        "Connection references a container that no longer exists.",
        "connection",
        connection.id,
      );
      continue;
    }
    const outgoing = outgoingMap.get(connection.fromContainerId) ?? [];
    outgoing.push(connection);
    outgoingMap.set(connection.fromContainerId, outgoing);
    const incoming = incomingMap.get(connection.toContainerId) ?? [];
    incoming.push(connection);
    incomingMap.set(connection.toContainerId, incoming);

    if (connection.controlFlowType === "ERROR" && !(connection.label ?? "").trim()) {
      pushFinding("ERROR_FLOW_WITHOUT_LABEL", "warning", "ERROR flow should include a descriptive label.", "connection", connection.id);
    }
    if (connection.controlFlowType === "LOOP" && startContainer && connection.fromContainerId === startContainer.id) {
      pushFinding("LOOP_FROM_START", "error", "START container cannot originate LOOP connections.", "connection", connection.id);
    }
  }

  const duplicateIndex = new Map<string, FlowConnection[]>();
  for (const connection of connections) {
    const key = `${connection.fromContainerId}:${connection.toContainerId}:${connection.controlFlowType}`;
    const list = duplicateIndex.get(key) ?? [];
    list.push(connection);
    duplicateIndex.set(key, list);
  }
  for (const duplicates of duplicateIndex.values()) {
    if (duplicates.length > 1) {
      for (const connection of duplicates) {
        pushFinding("DUPLICATE_CONNECTION", "error", "Duplicate connection with same flow type detected.", "connection", connection.id);
      }
    }
  }

  const pairFlowTypes = new Map<string, Set<string>>();
  for (const connection of connections) {
    const key = `${connection.fromContainerId}:${connection.toContainerId}`;
    const flows = pairFlowTypes.get(key) ?? new Set<string>();
    flows.add(connection.controlFlowType);
    pairFlowTypes.set(key, flows);
  }
  for (const [pairKey, flows] of pairFlowTypes.entries()) {
    if (flows.size > 1) {
      const [fromId, toId] = pairKey.split(":");
      const pairConnections = connections.filter(
        (connection) => connection.fromContainerId === fromId && connection.toContainerId === toId,
      );
      for (const connection of pairConnections) {
        pushFinding(
          "CONFLICTING_CONNECTION_TYPES",
          "warning",
          "Multiple flow types between the same source and target can be ambiguous.",
          "connection",
          connection.id,
        );
      }
    }
  }

  const reachableFromStart = new Set<string>();
  if (startContainer) {
    const queue: string[] = [startContainer.id];
    reachableFromStart.add(startContainer.id);
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) {
        continue;
      }
      for (const edge of outgoingMap.get(current) ?? []) {
        if (!reachableFromStart.has(edge.toContainerId)) {
          reachableFromStart.add(edge.toContainerId);
          queue.push(edge.toContainerId);
        }
      }
    }
  }

  for (const container of containers) {
    const incoming = incomingMap.get(container.id) ?? [];
    const outgoing = outgoingMap.get(container.id) ?? [];
    const isStart = startContainer?.id === container.id;
    const isTerminalType = container.containerType === "output" || container.containerType === "external";
    if (!isStart && incoming.length === 0 && outgoing.length === 0) {
      pushFinding("ORPHAN_CONTAINER", "warning", "Container is isolated with no incoming or outgoing connections.", "container", container.id);
    }
    if (!isStart && startContainer && !reachableFromStart.has(container.id)) {
      pushFinding("UNREACHABLE_CONTAINER", "error", "Container is unreachable from START.", "container", container.id);
    }
    if (!isStart && outgoing.length === 0 && !isTerminalType) {
      pushFinding("DEAD_END_CONTAINER", "warning", "Container has no outgoing path and may dead-end the workflow.", "container", container.id);
    }
    if (container.containerType === "decision") {
      const decisionOut = outgoing.filter((edge) => edge.controlFlowType !== "ERROR");
      if (decisionOut.length < 2) {
        pushFinding("DECISION_NOT_BRANCHING", "warning", "Decision container should branch to at least two outcomes.", "container", container.id);
      }
    }
    const outgoingTypes = new Set(outgoing.map((edge) => edge.controlFlowType));
    const branchTypes = new Set(Array.from(outgoingTypes).filter((flowType) => flowType === "AND" || flowType === "OR" || flowType === "XOR"));
    if (branchTypes.size > 1) {
      pushFinding(
        "MIXED_BRANCH_TYPES",
        "warning",
        "Container mixes AND/OR/XOR branch types; consider using a single branching semantic.",
        "container",
        container.id,
      );
    }
    if (branchTypes.size === 1) {
      const branchFlow = Array.from(branchTypes)[0];
      const branchCount = outgoing.filter((edge) => edge.controlFlowType === branchFlow).length;
      if (branchCount < 2) {
        pushFinding("BRANCH_WITH_SINGLE_PATH", "warning", `${branchFlow} branch requires at least two outgoing connections.`, "container", container.id);
      }
    }
  }

  const mergeByTarget = new Map(mergeNodes.map((mergeNode) => [mergeNode.targetContainerId, mergeNode]));
  for (const mergeNode of mergeNodes) {
    if (!containerById.has(mergeNode.targetContainerId)) {
      pushFinding("MERGE_TARGET_MISSING", "error", "Merge node target container does not exist.", "mergeNode", mergeNode.id);
      continue;
    }
    const incoming = incomingMap.get(mergeNode.targetContainerId) ?? [];
    if (incoming.length < 2) {
      pushFinding("MERGE_WITHOUT_ENOUGH_INPUTS", "warning", "Merge node target needs at least two incoming connections.", "mergeNode", mergeNode.id);
    }
    const incomingBranchTypes = incoming
      .map((edge) => edge.controlFlowType)
      .filter((flowType) => flowType === "AND" || flowType === "OR" || flowType === "XOR");
    if (incomingBranchTypes.length > 0 && incomingBranchTypes.some((flowType) => flowType !== mergeNode.mergeLogicType)) {
      pushFinding(
        "MERGE_LOGIC_MISMATCH",
        "warning",
        `Merge logic ${mergeNode.mergeLogicType} does not match incoming branch flow types.`,
        "mergeNode",
        mergeNode.id,
      );
    }
  }

  for (const container of containers) {
    const incoming = incomingMap.get(container.id) ?? [];
    if (incoming.length > 1 && !mergeByTarget.has(container.id)) {
      pushFinding("MISSING_MERGE_NODE", "info", "Container has multiple incoming paths without an explicit merge node.", "container", container.id);
    }
  }

  const localSubflowCalls = subflowCalls.filter((call) => call.workflowId === workflowId);
  for (const subflowCall of localSubflowCalls) {
    if (!containerById.has(subflowCall.sourceContainerId)) {
      pushFinding(
        "SUBFLOW_SOURCE_MISSING",
        "error",
        "Subflow call source container no longer exists in this workflow.",
        "subflowCall",
        subflowCall.id,
      );
      continue;
    }
    if (subflowCall.targetWorkflowId === workflowId) {
      pushFinding(
        "SUBFLOW_SELF_REFERENCE",
        "error",
        "Subflow call cannot target the same workflow.",
        "subflowCall",
        subflowCall.id,
      );
      continue;
    }
    const targetWorkflow = workflowById.get(subflowCall.targetWorkflowId);
    if (!targetWorkflow) {
      pushFinding("SUBFLOW_TARGET_MISSING", "error", "Subflow call target workflow does not exist.", "subflowCall", subflowCall.id);
      continue;
    }
    const targetContract = contractByWorkflowId.get(subflowCall.targetWorkflowId);
    if (!targetContract) {
      pushFinding(
        "SUBFLOW_TARGET_CONTRACT_MISSING",
        "warning",
        `Subflow target "${targetWorkflow.name}" has no declared interface contract.`,
        "subflowCall",
        subflowCall.id,
      );
      continue;
    }
    const providedInputs = new Set(subflowCall.providedInputs.map((token) => token.toLowerCase()));
    const expectedOutputs = new Set(subflowCall.expectedOutputs.map((token) => token.toLowerCase()));
    const requiredInputs = targetContract.inputs.map((token) => token.toLowerCase());
    const declaredOutputs = new Set(targetContract.outputs.map((token) => token.toLowerCase()));
    const missingInputs = requiredInputs.filter((token) => !providedInputs.has(token));
    if (missingInputs.length > 0) {
      pushFinding(
        "SUBFLOW_INPUT_MISMATCH",
        "error",
        `Subflow call is missing required target inputs: ${missingInputs.join(", ")}.`,
        "subflowCall",
        subflowCall.id,
      );
    }
    const unsupportedOutputs = Array.from(expectedOutputs).filter((token) => !declaredOutputs.has(token));
    if (unsupportedOutputs.length > 0) {
      pushFinding(
        "SUBFLOW_OUTPUT_MISMATCH",
        "warning",
        `Subflow call expects undeclared target outputs: ${unsupportedOutputs.join(", ")}.`,
        "subflowCall",
        subflowCall.id,
      );
    }
  }

  const callGraph = new Map<string, Set<string>>();
  for (const subflowCall of subflowCalls) {
    const targets = callGraph.get(subflowCall.workflowId) ?? new Set<string>();
    targets.add(subflowCall.targetWorkflowId);
    callGraph.set(subflowCall.workflowId, targets);
  }
  const recursionVisited = new Set<string>();
  const recursionPath = new Set<string>();
  let recursionDetected = false;
  const detectRecursion = (currentWorkflowId: string) => {
    if (recursionPath.has(currentWorkflowId)) {
      recursionDetected = true;
      return;
    }
    if (recursionVisited.has(currentWorkflowId)) {
      return;
    }
    recursionVisited.add(currentWorkflowId);
    recursionPath.add(currentWorkflowId);
    for (const targetWorkflowId of callGraph.get(currentWorkflowId) ?? []) {
      detectRecursion(targetWorkflowId);
    }
    recursionPath.delete(currentWorkflowId);
  };
  detectRecursion(workflowId);
  if (recursionDetected) {
    pushFinding(
      "SUBFLOW_RECURSION_DETECTED",
      "error",
      "Subflow recursion detected. Composition chains must remain acyclic.",
      "workflow",
      workflowId,
    );
  }

  findings.push(
    ...buildVariableValidationFindings(
      workflowId,
      projectId,
      workflowVariables,
      parameterMappings,
      connections,
      subflowCalls,
    ),
  );

  findings.sort((a, b) => {
    const severityRank: Record<ValidationSeverity, number> = { error: 0, warning: 1, info: 2 };
    const rankDiff = severityRank[a.severity] - severityRank[b.severity];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return a.message.localeCompare(b.message);
  });

  return findings;
};

const normalizeError = (error: unknown) => (error instanceof Error ? error.message : String(error));
const parseContractTokens = (value: string) =>
  Array.from(
    new Set(
      value
        .split(",")
        .map((token) => token.trim().toLowerCase())
        .filter((token) => token.length > 0),
    ),
  );

const DEFAULT_SCENARIO_ASSERTIONS: TestScenarioAssertion[] = [
  {
    id: "assert-1",
    assertionType: "no_validation_errors",
    message: "Workflow should have no validation errors before scenario run.",
  },
];

const formatScenarioAssertions = (assertions: TestScenarioAssertion[]) =>
  JSON.stringify(assertions.length > 0 ? assertions : DEFAULT_SCENARIO_ASSERTIONS, null, 2);

const validateScenarioAssertions = (assertions: TestScenarioAssertion[]) => {
  for (const assertion of assertions) {
    if (!assertion.id?.trim()) {
      throw new Error("Every assertion requires an id.");
    }
    if (assertion.assertionType === "context_equals") {
      if (!assertion.contextKey?.trim()) {
        throw new Error("context_equals assertions require contextKey.");
      }
      if (!Object.prototype.hasOwnProperty.call(assertion, "expectedValue")) {
        throw new Error("context_equals assertions require expectedValue. Use null explicitly when null is expected.");
      }
    }
    if (
      (assertion.assertionType === "visited_container" ||
        assertion.assertionType === "visited_connection" ||
        assertion.assertionType === "terminal_container") &&
      !assertion.targetId?.trim()
    ) {
      throw new Error(`${assertion.assertionType} assertions require targetId.`);
    }
  }
};

export default function App() {
  const [view, setView] = useState<AppView>("projects");
  const [snapshot, setSnapshot] = useState<AppStateSnapshot>(DEFAULT_SNAPSHOT);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>("");
  const [selectedContainerId, setSelectedContainerId] = useState<string>("");
  const [collapsedContainerIds, setCollapsedContainerIds] = useState<Set<string>>(new Set());
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [canvasPan, setCanvasPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [nodePositionOverrides, setNodePositionOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(() => localStorage.getItem("leftCollapsed") === "1");
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(() => localStorage.getItem("rightCollapsed") === "1");
  const [mobilePanel, setMobilePanel] = useState<MobileEditorPanel>("canvas");
  const [openSections, setOpenSections] = useState<Record<PanelSection, boolean>>({
    container: true,
    danger: false,
  });

  const [projectName, setProjectName] = useState<string>("");
  const [projectDescription, setProjectDescription] = useState<string>("");
  const [workflowName, setWorkflowName] = useState<string>("");
  const [workflowDescription, setWorkflowDescription] = useState<string>("");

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
  const [exportText, setExportText] = useState<string>("");
  const [importExportModalOpen, setImportExportModalOpen] = useState<boolean>(false);

  const [reuseSourceProjectId, setReuseSourceProjectId] = useState<string>("");
  const [reuseSourceWorkflowId, setReuseSourceWorkflowId] = useState<string>("");
  const [reuseName, setReuseName] = useState<string>("");
  const [reuseNotes, setReuseNotes] = useState<string>("");
  const [templateName, setTemplateName] = useState<string>("");
  const [projectTemplateId, setProjectTemplateId] = useState<StarterTemplateId>("blank");
  const [onboardingSkipped, setOnboardingSkipped] = useState<boolean>(() => localStorage.getItem("onboardingSkipped") === "1");
  // Core declutter: keep strict gate disabled so hidden validation does not block editing.
  const strictValidationEnabled = false;
  const [canvasEdges, setCanvasEdges] = useState<CanvasEdge[]>([]);
  const [canvasMergeJunctions, setCanvasMergeJunctions] = useState<CanvasMergeJunction[]>([]);
  const [miniMapNodes, setMiniMapNodes] = useState<MiniMapNode[]>([]);
  const [miniMapViewport, setMiniMapViewport] = useState<MiniMapViewport | null>(null);
  const [miniMapVisible, setMiniMapVisible] = useState<boolean>(true);
  const [connectionDragPreview, setConnectionDragPreview] = useState<ConnectionDragPreview | null>(null);
  const [hoveredConnectionId, setHoveredConnectionId] = useState<string | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<DeleteDialogState | null>(null);
  const [projectModal, setProjectModal] = useState<ProjectModalState | null>(null);
  const [workflowCreateModal, setWorkflowCreateModal] = useState<WorkflowCreateModalState | null>(null);
  const [panelCreateModal, setPanelCreateModal] = useState<PanelCreateModalState | null>(null);
  const [mergeNodeModal, setMergeNodeModal] = useState<MergeNodeModalState | null>(null);
  const [commentModal, setCommentModal] = useState<CommentModalState | null>(null);
  const [subflowCallModal, setSubflowCallModal] = useState<SubflowCallModalState | null>(null);
  const [variableModal, setVariableModal] = useState<VariableModalState | null>(null);
  const [mappingModal, setMappingModal] = useState<ParameterMappingModalState | null>(null);
  const [testScenarioModal, setTestScenarioModal] = useState<TestScenarioModalState | null>(null);
  const [scenarioRunResults, setScenarioRunResults] = useState<Record<string, ScenarioRunResult>>({});
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [commandQuery, setCommandQuery] = useState<string>("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [workflowContractInputsText, setWorkflowContractInputsText] = useState<string>("");
  const [workflowContractOutputsText, setWorkflowContractOutputsText] = useState<string>("");
  const [commentFilter, setCommentFilter] = useState<"all" | "open" | "resolved">("open");
  const [commentSearch, setCommentSearch] = useState<string>("");
  const [simulationDecisionPolicy, setSimulationDecisionPolicy] = useState<SimulationDecisionPolicy>("first");
  const [simulationMaxSteps, setSimulationMaxSteps] = useState<number>(200);
  const [simulationSpeedMs, setSimulationSpeedMs] = useState<number>(700);
  const [simulationContextText, setSimulationContextText] = useState<string>('{\n  "default": true\n}');
  const [simulationRunning, setSimulationRunning] = useState<boolean>(false);
  const [simulationActiveContainerIds, setSimulationActiveContainerIds] = useState<string[]>([]);
  const [simulationActiveConnectionIds, setSimulationActiveConnectionIds] = useState<string[]>([]);
  const [simulationTimeline, setSimulationTimeline] = useState<SimulationEvent[]>([]);
  const [simulationStepCount, setSimulationStepCount] = useState<number>(0);
  const [saveState, setSaveState] = useState<"saving" | "saved" | "error">("saved");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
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
  const simulationTimerRef = useRef<number | null>(null);
  const simulationContextRef = useRef<Record<string, unknown>>({});
  const simulationVariablesRef = useRef<WorkflowVariable[]>([]);
  const simulationMappingsRef = useRef<ParameterMapping[]>([]);
  const simulationCallStackRef = useRef<SimulationCallFrame[]>([]);
  const simulationRunCounterRef = useRef<number>(0);
  const historyRef = useRef<{ undo: HistoryCommand[]; redo: HistoryCommand[] }>({ undo: [], redo: [] });
  const historyBusyRef = useRef<boolean>(false);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const contextMenuOpenerRef = useRef<HTMLElement | null>(null);
  const [showShortcutHelp, setShowShortcutHelp] = useState<boolean>(false);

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
  const workflowContractsByWorkflowId = useMemo(() => {
    const map = new Map<string, WorkflowContract>();
    for (const contract of snapshot.workflowContracts) {
      map.set(contract.workflowId, contract);
    }
    return map;
  }, [snapshot.workflowContracts]);
  const subflowCallsInWorkflow = useMemo(
    () => snapshot.subflowCalls.filter((call) => call.workflowId === selectedWorkflowId),
    [snapshot.subflowCalls, selectedWorkflowId],
  );
  const workflowVariablesInWorkflow = useMemo(() => {
    const subflowIds = new Set(subflowCallsInWorkflow.map((call) => call.id));
    return snapshot.workflowVariables.filter((variable) => {
      if (variable.scope === "global" && variable.projectId === selectedProjectId) {
        return true;
      }
      if (variable.scope === "workflow" && variable.workflowId === selectedWorkflowId) {
        return true;
      }
      if (variable.scope === "step" && variable.workflowId === selectedWorkflowId) {
        return true;
      }
      if (variable.scope === "subflow-call" && variable.subflowCallId && subflowIds.has(variable.subflowCallId)) {
        return true;
      }
      return false;
    });
  }, [snapshot.workflowVariables, selectedProjectId, selectedWorkflowId, subflowCallsInWorkflow]);
  const parameterMappingsInWorkflow = useMemo(
    () => snapshot.parameterMappings.filter((mapping) => mapping.workflowId === selectedWorkflowId),
    [snapshot.parameterMappings, selectedWorkflowId],
  );
  const testScenariosInWorkflow = useMemo(
    () => snapshot.testScenarios.filter((scenario) => scenario.workflowId === selectedWorkflowId),
    [snapshot.testScenarios, selectedWorkflowId],
  );
  const visibleVariableNames = useMemo(() => {
    const subflowCallId =
      subflowCallsInWorkflow.find((call) => call.sourceContainerId === selectedContainerId)?.id ?? null;
    return listVisibleVariableNames(
      snapshot.workflowVariables,
      selectedProjectId,
      selectedWorkflowId,
      selectedContainerId,
      subflowCallId,
    );
  }, [
    snapshot.workflowVariables,
    selectedProjectId,
    selectedWorkflowId,
    selectedContainerId,
    subflowCallsInWorkflow,
  ]);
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
  const onboardingSteps: OnboardingStep[] = [
    { label: "Create or open a project", done: Boolean(selectedProjectId) },
    { label: "Create a workflow", done: Boolean(selectedWorkflowId) },
    {
      label: "Add your first container",
      done: containersInWorkflow.some(
        (container) => (container.metadata?.system as string | undefined) !== "start" && container.title.toUpperCase() !== "START",
      ),
    },
    { label: "Add your first connection", done: connectionsInWorkflow.length > 0 },
  ];
  const sourceWorkflows = snapshot.workflows.filter((workflow) => workflow.projectId === reuseSourceProjectId);
  const containerTemplates = snapshot.containerTemplates;
  const totalProjectCount = snapshot.projects.length;
  const totalWorkflowCount = snapshot.workflows.length;
  const totalContainerCount = snapshot.containers.length;
  const selectedWorkflowContract = selectedWorkflowId ? workflowContractsByWorkflowId.get(selectedWorkflowId) ?? null : null;

  useEffect(() => {
    if (!selectedWorkflowId) {
      setWorkflowContractInputsText("");
      setWorkflowContractOutputsText("");
      return;
    }
    setWorkflowContractInputsText((selectedWorkflowContract?.inputs ?? []).join(", "));
    setWorkflowContractOutputsText((selectedWorkflowContract?.outputs ?? []).join(", "));
  }, [selectedWorkflowId, selectedWorkflowContract?.inputs, selectedWorkflowContract?.outputs]);
  const containerById = useMemo(() => {
    const map = new Map<string, FlowContainer>();
    for (const container of containersInWorkflow) {
      map.set(container.id, container);
    }
    return map;
  }, [containersInWorkflow]);
  const simulationContainerById = useMemo(() => {
    const map = new Map<string, FlowContainer>();
    for (const container of snapshot.containers) {
      map.set(container.id, container);
    }
    return map;
  }, [snapshot.containers]);
  const simulationOutgoingConnectionsByContainer = useMemo(() => {
    const map = new Map<string, FlowConnection[]>();
    for (const connection of snapshot.connections) {
      const list = map.get(connection.fromContainerId) ?? [];
      list.push(connection);
      map.set(connection.fromContainerId, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => a.id.localeCompare(b.id));
    }
    return map;
  }, [snapshot.connections]);
  const simulationMergeNodeByTargetContainer = useMemo(() => {
    const map = new Map<string, MergeNode>();
    for (const mergeNode of snapshot.mergeNodes) {
      map.set(mergeNode.targetContainerId, mergeNode);
    }
    return map;
  }, [snapshot.mergeNodes]);
  const simulationSubflowCallBySourceContainerId = useMemo(() => {
    const map = new Map<string, SubflowCall>();
    for (const subflowCall of snapshot.subflowCalls) {
      if (!map.has(subflowCall.sourceContainerId)) {
        map.set(subflowCall.sourceContainerId, subflowCall);
      }
    }
    return map;
  }, [snapshot.subflowCalls]);
  const simulationStartContainerByWorkflowId = useMemo(() => {
    const map = new Map<string, string>();
    for (const container of snapshot.containers) {
      const isStart =
        (container.metadata?.system as string | undefined) === "start" || container.title.toUpperCase() === "START";
      if (isStart && !map.has(container.workflowId)) {
        map.set(container.workflowId, container.id);
      }
    }
    return map;
  }, [snapshot.containers]);
  const simulationWorkflowById = useMemo(() => {
    const map = new Map<string, (typeof snapshot.workflows)[number]>();
    for (const workflow of snapshot.workflows) {
      map.set(workflow.id, workflow);
    }
    return map;
  }, [snapshot.workflows]);
  const subflowCallById = useMemo(() => {
    const map = new Map<string, SubflowCall>();
    for (const subflowCall of snapshot.subflowCalls) {
      map.set(subflowCall.id, subflowCall);
    }
    return map;
  }, [snapshot.subflowCalls]);

  useEffect(() => {
    simulationVariablesRef.current = snapshot.workflowVariables;
    simulationMappingsRef.current = parameterMappingsInWorkflow;
  }, [snapshot.workflowVariables, parameterMappingsInWorkflow]);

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

    const outgoing = new Map<string, string[]>();
    const incoming = new Map<string, number>();
    for (const connection of connectionsInWorkflow) {
      const list = outgoing.get(connection.fromContainerId) ?? [];
      list.push(connection.toContainerId);
      outgoing.set(connection.fromContainerId, list);
      incoming.set(connection.toContainerId, (incoming.get(connection.toContainerId) ?? 0) + 1);
      if (!incoming.has(connection.fromContainerId)) {
        incoming.set(connection.fromContainerId, incoming.get(connection.fromContainerId) ?? 0);
      }
    }

    const levelMap = new Map<string, number>();
    const queue: string[] = [];
    if (startContainerId && !hiddenByCollapse.has(startContainerId)) {
      levelMap.set(startContainerId, 0);
      queue.push(startContainerId);
    } else {
      for (const container of containersInWorkflow) {
        if ((incoming.get(container.id) ?? 0) === 0 && !hiddenByCollapse.has(container.id)) {
          if (!levelMap.has(container.id)) {
            levelMap.set(container.id, 0);
            queue.push(container.id);
          }
        }
      }
    }

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) {
        continue;
      }
      const currentLevel = levelMap.get(current) ?? 0;
      for (const nextId of outgoing.get(current) ?? []) {
        if (hiddenByCollapse.has(nextId)) {
          continue;
        }
        const nextLevel = currentLevel + 1;
        const existing = levelMap.get(nextId);
        if (existing == null || nextLevel < existing) {
          levelMap.set(nextId, nextLevel);
          queue.push(nextId);
        }
      }
    }

    let fallbackLevel = Math.max(...Array.from(levelMap.values()), -1) + 1;
    for (const container of containersInWorkflow) {
      if (hiddenByCollapse.has(container.id)) {
        continue;
      }
      if (!levelMap.has(container.id)) {
        levelMap.set(container.id, fallbackLevel);
        fallbackLevel += 1;
      }
    }

    const rowMap = new Map<number, FlowContainer[]>();
    for (const container of containersInWorkflow) {
      if (hiddenByCollapse.has(container.id)) {
        continue;
      }
      const level = levelMap.get(container.id);
      if (level == null) {
        continue;
      }
      const row = rowMap.get(level) ?? [];
      row.push(container);
      rowMap.set(level, row);
    }

    // Build free-form positioned nodes. Stored x/y wins; otherwise we seed a
    // left-to-right layered layout (level -> column, index -> row) so existing
    // workflows and brand-new nodes still appear sensibly arranged.
    const nodes: PositionedNode[] = [];
    let maxX = 0;
    let maxY = 0;
    const sortedLevels = Array.from(rowMap.entries()).sort((a, b) => a[0] - b[0]);
    for (const [level, containers] of sortedLevels) {
      const ordered = containers.slice().sort((a, b) => a.positionIndex - b.positionIndex);
      ordered.forEach((container, indexInLevel) => {
        const seededX = CANVAS_PADDING + level * (NODE_WIDTH + CANVAS_COL_GAP);
        const seededY = CANVAS_PADDING + indexInLevel * (NODE_HEIGHT + CANVAS_ROW_GAP);
        const hasStored = container.x != null && container.y != null;
        const x = hasStored ? (container.x as number) : seededX;
        const y = hasStored ? (container.y as number) : seededY;
        nodes.push({ container, x, y, seeded: !hasStored });
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      });
    }
    const width = Math.max(640, maxX + NODE_WIDTH + CANVAS_PADDING);
    const height = Math.max(480, maxY + NODE_HEIGHT + CANVAS_PADDING);
    return { nodes, width, height };
  }, [childMap, collapsedContainerIds, connectionsInWorkflow, containersInWorkflow, startContainerId]);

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

  const visibleContainerCount = positionedNodes.length;

  const visibleContainerIds = useMemo(
    () => positionedNodes.map((node) => node.container.id),
    [positionedNodes],
  );

  const validationFindings = useMemo<WorkflowValidationFinding[]>(
    () =>
      buildWorkflowValidationFindings(
        selectedWorkflowId,
        selectedProjectId,
        snapshot.workflows,
        containersInWorkflow,
        connectionsInWorkflow,
        mergeNodesInWorkflow,
        snapshot.workflowContracts,
        snapshot.subflowCalls,
        snapshot.workflowVariables,
        snapshot.parameterMappings,
      ),
    [
      selectedWorkflowId,
      selectedProjectId,
      snapshot.workflows,
      containersInWorkflow,
      connectionsInWorkflow,
      mergeNodesInWorkflow,
      snapshot.workflowContracts,
      snapshot.subflowCalls,
      snapshot.workflowVariables,
      snapshot.parameterMappings,
    ],
  );

  const projectValidationErrorCount = useMemo(() => {
    if (!selectedProjectId) {
      return 0;
    }
    const workflows = snapshot.workflows.filter((workflow) => workflow.projectId === selectedProjectId);
    let errorCount = 0;
    for (const workflow of workflows) {
      const workflowContainers = snapshot.containers.filter((container) => container.workflowId === workflow.id);
      const workflowConnections = snapshot.connections.filter((connection) => connection.workflowId === workflow.id);
      const workflowMergeNodes = snapshot.mergeNodes.filter((mergeNode) => mergeNode.workflowId === workflow.id);
      const findings = buildWorkflowValidationFindings(
        workflow.id,
        workflow.projectId,
        snapshot.workflows,
        workflowContainers,
        workflowConnections,
        workflowMergeNodes,
        snapshot.workflowContracts,
        snapshot.subflowCalls,
        snapshot.workflowVariables,
        snapshot.parameterMappings,
      );
      errorCount += findings.filter((finding) => finding.severity === "error").length;
    }
    return errorCount;
  }, [
    selectedProjectId,
    snapshot.workflows,
    snapshot.containers,
    snapshot.connections,
    snapshot.mergeNodes,
    snapshot.workflowContracts,
    snapshot.subflowCalls,
    snapshot.workflowVariables,
    snapshot.parameterMappings,
  ]);

  const validationCounts = useMemo<Record<ValidationSeverity, number>>(
    () => ({
      error: validationFindings.filter((finding) => finding.severity === "error").length,
      warning: validationFindings.filter((finding) => finding.severity === "warning").length,
      info: validationFindings.filter((finding) => finding.severity === "info").length,
    }),
    [validationFindings],
  );

  const containerValidationSeverityById = useMemo<Record<string, ValidationSeverity | undefined>>(() => {
    const map: Record<string, ValidationSeverity | undefined> = {};
    const severityRank: Record<ValidationSeverity, number> = { info: 0, warning: 1, error: 2 };
    const applySeverity = (containerId: string, severity: ValidationSeverity) => {
      const current = map[containerId];
      if (!current || severityRank[severity] > severityRank[current]) {
        map[containerId] = severity;
      }
    };
    for (const finding of validationFindings) {
      if (finding.targetType === "container" && finding.targetId) {
        applySeverity(finding.targetId, finding.severity);
        continue;
      }
      if (finding.targetType === "subflowCall" && finding.targetId) {
        const sourceContainerId = subflowCallById.get(finding.targetId)?.sourceContainerId;
        if (sourceContainerId) {
          applySeverity(sourceContainerId, finding.severity);
        }
        continue;
      }
      if (finding.targetType === "parameterMapping" && finding.targetId) {
        const mapping = parameterMappingsInWorkflow.find((item) => item.id === finding.targetId);
        if (mapping?.targetType === "container") {
          applySeverity(mapping.targetId, finding.severity);
        } else if (mapping?.targetType === "subflow_call") {
          const sourceContainerId = subflowCallById.get(mapping.targetId)?.sourceContainerId;
          if (sourceContainerId) {
            applySeverity(sourceContainerId, finding.severity);
          }
        }
      }
    }
    return map;
  }, [validationFindings, subflowCallById, parameterMappingsInWorkflow]);

  const connectionValidationSeverityById = useMemo<Record<string, ValidationSeverity | undefined>>(() => {
    const map: Record<string, ValidationSeverity | undefined> = {};
    const severityRank: Record<ValidationSeverity, number> = { info: 0, warning: 1, error: 2 };
    for (const finding of validationFindings) {
      if (finding.targetType !== "connection" || !finding.targetId) {
        continue;
      }
      const current = map[finding.targetId];
      if (!current || severityRank[finding.severity] > severityRank[current]) {
        map[finding.targetId] = finding.severity;
      }
    }
    return map;
  }, [validationFindings]);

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
        setLastSavedAt(Date.now());
      } catch {
        setSaveState("error");
      }
    }, 550);
  };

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

      const hasCurrentContainer = data.containers.some((container) => container.id === selectedContainerId);
      setSelectedContainerId(hasCurrentContainer ? selectedContainerId : "");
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
    localStorage.setItem("leftCollapsed", leftCollapsed ? "1" : "0");
  }, [leftCollapsed]);

  useEffect(() => {
    localStorage.setItem("rightCollapsed", rightCollapsed ? "1" : "0");
  }, [rightCollapsed]);

  useEffect(() => {
    setProjectName(selectedProject?.name ?? "");
    setProjectDescription(selectedProject?.description ?? "");
  }, [selectedProject?.id]);

  useEffect(() => {
    setWorkflowName(selectedWorkflow?.name ?? "");
    setWorkflowDescription(selectedWorkflow?.description ?? "");
    setContainerDraft((old) => ({ ...old, workflowId: selectedWorkflowId }));
    setConnectionDragPreview(null);
    setHoveredConnectionId(null);
    closeContextMenu(false);
  }, [selectedWorkflowId]);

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
  }, [selectedContainer?.id]);

  useEffect(() => {
    setCanvasPan({ x: 0, y: 0 });
  }, [selectedWorkflowId]);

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
          description: "Entry point for this workflow",
          containerType: "step",
          color: "green",
          positionIndex: 0,
          metadata: { system: "start", fixed: true },
        });
        startProvisionedWorkflowIds.current.add(selectedWorkflowId);
        await refresh("START container added to workflow.");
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
    const edges: CanvasEdge[] = [];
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
      const toRect = toEl.getBoundingClientRect();
      edges.push({
        id: connection.id,
        x1: (fromRect.right - stageRect.left) / zoomScale,
        y1: outputAnchorY(fromRect, stageRect.top, zoomScale, fromContainerType, outputPort),
        x2: (toRect.left - stageRect.left) / zoomScale,
        y2: (toRect.top + toRect.height / 2 - stageRect.top) / zoomScale,
        controlFlowType: connection.controlFlowType,
        label: connection.label,
      });
    }
    setCanvasEdges(edges);
  }, [connectionsInWorkflow, containersInWorkflow, zoomPercent]);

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
      const label = labelBase && labelBase.length > 0 ? labelBase : mergeLogicType;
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
        return "Choose a workflow first.";
      }
      const fromContainer = containersInWorkflow.find((container) => container.id === fromContainerId);
      const toContainer = containersInWorkflow.find((container) => container.id === toContainerId);
      if (!fromContainer || !toContainer) {
        return "Connection endpoints must be containers in the selected workflow.";
      }
      if (fromContainerId === toContainerId && controlFlowType !== "LOOP") {
        return "Self-connection is only allowed for LOOP control flow.";
      }
      if (toContainerId === startContainerId) {
        return "START container cannot be a connection target.";
      }
      const duplicate = connectionsInWorkflow.some(
        (connection) =>
          connection.id !== excludedConnectionId &&
          connection.fromContainerId === fromContainerId &&
          connection.toContainerId === toContainerId &&
          connection.controlFlowType === controlFlowType,
      );
      if (duplicate) {
        return "Same connection already exists.";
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

  const createConnectionWithValidation = useCallback(
    async (
      input: { fromContainerId: string; toContainerId: string; controlFlowType: ControlFlowType; label?: string },
      successMessage: string,
    ) => {
      const validationError = getConnectionValidationError(input.fromContainerId, input.toContainerId, input.controlFlowType);
      if (validationError) {
        setNotice({ kind: "error", message: validationError });
        return false;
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
        let currentConnectionId = ((await api.createConnection(createInput)) as FlowConnection).id;
        pushHistoryCommand({
          label: "Create connection",
          undo: async () => {
            await api.deleteConnection(currentConnectionId);
            await refresh();
          },
          redo: async () => {
            const recreated = (await api.createConnection(createInput)) as FlowConnection;
            currentConnectionId = recreated.id;
            await refresh();
          },
        });
        await refresh(successMessage);
        autosaveRetryRef.current = null;
        scheduleAutosaveStatus();
        return true;
      } catch (error) {
        setSaveState("error");
        setNotice({ kind: "error", message: normalizeError(error) });
        return false;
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
    leftCollapsed,
    rightCollapsed,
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
          panelCreateModal ||
          mergeNodeModal ||
          commentModal ||
          subflowCallModal ||
          variableModal ||
          mappingModal ||
          testScenarioModal ||
          commandPaletteOpen ||
          contextMenu ||
          deleteDialog ||
          showShortcutHelp ||
          importExportModalOpen,
      );
      const isEditorShortcutContext = view === "editor" && !isTyping && !hasOpenDialog;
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
      }
      if (event.key.toLowerCase() === "s" && event.ctrlKey) {
        if (!isEditorShortcutContext) {
          return;
        }
        event.preventDefault();
        void refresh("State synced from local database.");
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
        openPanelCreateModal();
      } else if (event.key.toLowerCase() === "c") {
        event.preventDefault();
        openConnectionCreateModal();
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
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    view,
    selectedContainerId,
    selectedWorkflowId,
    projectModal,
    workflowCreateModal,
    panelCreateModal,
    mergeNodeModal,
    commentModal,
    subflowCallModal,
    variableModal,
    mappingModal,
    testScenarioModal,
    commandPaletteOpen,
    contextMenu,
    deleteDialog,
    showShortcutHelp,
    importExportModalOpen,
  ]);

  const resetContainerDraft = () => {
    setSelectedContainerId("");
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
      description: "Entry point for this workflow",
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

  const upsertWorkflow = async () => {
    if (!selectedProjectId) {
      setNotice({ kind: "error", message: "Choose a project first." });
      return;
    }
    if (!workflowName.trim()) {
      setNotice({ kind: "error", message: "Workflow name is required." });
      return;
    }
    try {
      setBusy(true);
      if (selectedWorkflowId) {
        await api.updateWorkflow(selectedWorkflowId, workflowName, workflowDescription);
        await refresh("Workflow updated.");
      } else {
        const workflow = await api.createWorkflow(selectedProjectId, workflowName, workflowDescription);
        startProvisionedWorkflowIds.current.add(workflow.id);
        await api.createContainer({
          workflowId: workflow.id,
          parentContainerId: null,
          title: "START",
          description: "Entry point for this workflow",
          containerType: "step",
          color: "green",
          positionIndex: 0,
          metadata: { system: "start", fixed: true },
        });
        setSelectedWorkflowId(workflow.id);
        await refresh("Workflow created.");
      }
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

  const upsertContainer = async () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    if (!containerDraft.title.trim()) {
      setNotice({ kind: "error", message: "Container title is required." });
      return;
    }
    try {
      setBusy(true);
      if (selectedContainerId) {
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
          metadata: containerDraft.metadata,
        })) as FlowContainer;
        pushHistoryCommand({
          label: "Update container",
          undo: async () => {
            await api.updateContainer({
              id: afterContainer.id,
              parentContainerId: beforeContainer.parentContainerId,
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
              id: beforeContainer.id,
              parentContainerId: afterContainer.parentContainerId,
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
        await refresh("Container updated.");
      } else {
        const createInput: ContainerInput = {
          workflowId: selectedWorkflowId,
          parentContainerId: containerDraft.parentContainerId,
          title: containerDraft.title,
          description: containerDraft.description,
          containerType: containerDraft.containerType,
          color: containerDraft.color,
          metadata: containerDraft.metadata,
        };
        let currentContainerId = ((await api.createContainer(createInput)) as FlowContainer).id;
        pushHistoryCommand({
          label: "Create container",
          undo: async () => {
            await api.deleteContainer(currentContainerId);
            await refresh();
          },
          redo: async () => {
            const recreated = (await api.createContainer(createInput)) as FlowContainer;
            currentContainerId = recreated.id;
            await refresh();
          },
        });
        await refresh("Container created.");
      }
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      resetContainerDraft();
    } catch (error) {
      autosaveRetryRef.current = () => upsertContainer();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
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
      setNotice({ kind: "error", message: "START container is fixed and cannot be deleted." });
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
      let currentContainerId = containerBeforeDelete.id;
      await api.deleteContainer(currentContainerId);
      pushHistoryCommand({
        label: "Delete container",
        undo: async () => {
          const restored = (await api.createContainer({
            workflowId: containerBeforeDelete.workflowId,
            parentContainerId: containerBeforeDelete.parentContainerId,
            title: containerBeforeDelete.title,
            description: containerBeforeDelete.description,
            containerType: containerBeforeDelete.containerType,
            color: containerBeforeDelete.color,
            positionIndex: containerBeforeDelete.positionIndex,
            metadata: containerBeforeDelete.metadata,
          })) as FlowContainer;
          currentContainerId = restored.id;
          const containerIdMap = new Map<string, string>([[containerBeforeDelete.id, restored.id]]);
          const connectionIdMap = new Map<string, string>();
          for (const connection of relatedConnections) {
            const recreated = await api.createConnection({
              workflowId: connection.workflowId,
              fromContainerId:
                connection.fromContainerId === containerBeforeDelete.id ? restored.id : connection.fromContainerId,
              toContainerId: connection.toContainerId === containerBeforeDelete.id ? restored.id : connection.toContainerId,
              controlFlowType: connection.controlFlowType,
              label: connection.label ?? "",
            });
            connectionIdMap.set(connection.id, recreated.id);
          }
          if (relatedComments.length > 0) {
            await restoreCommentsWithMaps(relatedComments, containerIdMap, connectionIdMap);
          }
          await refresh();
        },
        redo: async () => {
          await api.deleteContainer(currentContainerId);
          await refresh();
        },
      });
      await refresh("Container deleted. Use Undo to restore it.");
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
      let currentConnectionId = connectionBeforeDelete.id;
      await api.deleteConnection(currentConnectionId);
      pushHistoryCommand({
        label: "Delete connection",
        undo: async () => {
          const recreated = (await api.createConnection({
            workflowId: connectionBeforeDelete.workflowId,
            fromContainerId: connectionBeforeDelete.fromContainerId,
            toContainerId: connectionBeforeDelete.toContainerId,
            controlFlowType: connectionBeforeDelete.controlFlowType,
            label: connectionBeforeDelete.label ?? "",
          })) as FlowConnection;
          currentConnectionId = recreated.id;
          if (relatedComments.length > 0) {
            await restoreCommentsWithMaps(relatedComments, new Map(), new Map([[connectionBeforeDelete.id, recreated.id]]));
          }
          await refresh();
        },
        redo: async () => {
          await api.deleteConnection(currentConnectionId);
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

  const runWorkflowExport = async () => {
    if (!selectedWorkflowId) {
      return;
    }
    if (!enforceStrictValidationGate("workflow export", "workflow")) {
      return;
    }
    try {
      setBusy(true);
      const json = await api.exportWorkflowJson(selectedWorkflowId);
      setExportText(json);
      setNotice({ kind: "info", message: "Workflow JSON export ready." });
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    if (!selectedProjectId || !importText.trim()) {
      return;
    }
    if (!enforceStrictValidationGate("workflow import", "project")) {
      return;
    }
    try {
      JSON.parse(importText);
    } catch (error) {
      setNotice({ kind: "error", message: `Invalid JSON: ${normalizeError(error)}` });
      return;
    }
    try {
      setBusy(true);
      const result = await api.importWorkflowJson(selectedProjectId, importText);
      setSelectedWorkflowId(result.workflow.id);
      await refresh(`Imported workflow (${result.importedContainerCount} containers, ${result.importedConnectionCount} connections).`);
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const runReuse = async () => {
    if (!selectedProjectId || !reuseSourceProjectId || !reuseSourceWorkflowId) {
      return;
    }
    if (!enforceStrictValidationGate("workflow reuse", "project")) {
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
      await refresh("Workflow imported from existing project.");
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
      setNotice({ kind: "error", message: "Select a container first." });
      return;
    }
    if (isTargetStartContainer) {
      setNotice({ kind: "error", message: "START container is fixed and cannot be duplicated." });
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
      const createInput: ContainerInput = {
        workflowId: selectedWorkflowId,
        parentContainerId: targetContainer.parentContainerId,
        title: `${targetContainer.title} Copy`,
        description: targetContainer.description,
        containerType: targetContainer.containerType,
        color: targetContainer.color,
        positionIndex: nextPositionIndex,
        metadata: { ...(targetContainer.metadata ?? {}), duplicatedFrom: targetContainer.id },
      };
      let currentContainerId = ((await api.createContainer(createInput)) as FlowContainer).id;
      pushHistoryCommand({
        label: "Duplicate container",
        undo: async () => {
          await api.deleteContainer(currentContainerId);
          await refresh();
        },
        redo: async () => {
          const recreated = (await api.createContainer(createInput)) as FlowContainer;
          currentContainerId = recreated.id;
          await refresh();
        },
      });
      await refresh("Container duplicated.");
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
      setNotice({ kind: "error", message: "Choose a non-START container first." });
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
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    const template = containerTemplates.find((item) => item.id === templateId);
    if (!template) {
      setNotice({ kind: "error", message: "Template no longer exists." });
      return;
    }
    try {
      setBusy(true);
      let currentContainerId = (await api.insertContainerTemplate({
        workflowId: selectedWorkflowId,
        templateId,
        parentContainerId: null,
      })).id;
      pushHistoryCommand({
        label: "Insert container template",
        undo: async () => {
          await api.deleteContainer(currentContainerId);
          await refresh();
        },
        redo: async () => {
          const recreated = (await api.insertContainerTemplate({
            workflowId: selectedWorkflowId,
            templateId,
            parentContainerId: null,
          })) as FlowContainer;
          currentContainerId = recreated.id;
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
    setSelectedContainerId(containerId);
  };

  const PALETTE_COLOR_BY_TYPE: Record<ContainerType, ContainerColor> = {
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
  };

  const createNodeAtPosition = async (containerType: ContainerType, clientX: number, clientY: number) => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    const coords = getStageCoordinates(clientX, clientY);
    const x = coords ? Math.max(0, Math.round(coords.x - NODE_WIDTH / 2)) : CANVAS_PADDING;
    const y = coords ? Math.max(0, Math.round(coords.y - NODE_HEIGHT / 2)) : CANVAS_PADDING;
    try {
      setBusy(true);
      const created = await api.createContainer({
        workflowId: selectedWorkflowId,
        parentContainerId: null,
        title: `New ${FLOW_NODE_LABELS[containerType]}`,
        containerType,
        color: PALETTE_COLOR_BY_TYPE[containerType],
        x,
        y,
      });
      setSelectedContainerId(created.id);
      await refresh("Container added.");
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const autoArrangeCanvas = async () => {
    if (!selectedWorkflowId) {
      return;
    }
    const containers = containersInWorkflow;
    if (containers.length === 0) {
      return;
    }
    const outgoing = new Map<string, string[]>();
    const incoming = new Map<string, number>();
    for (const connection of connectionsInWorkflow) {
      const list = outgoing.get(connection.fromContainerId) ?? [];
      list.push(connection.toContainerId);
      outgoing.set(connection.fromContainerId, list);
      incoming.set(connection.toContainerId, (incoming.get(connection.toContainerId) ?? 0) + 1);
    }
    const levelMap = new Map<string, number>();
    const queue: string[] = [];
    if (startContainerId) {
      levelMap.set(startContainerId, 0);
      queue.push(startContainerId);
    }
    for (const container of containers) {
      if ((incoming.get(container.id) ?? 0) === 0 && !levelMap.has(container.id)) {
        levelMap.set(container.id, 0);
        queue.push(container.id);
      }
    }
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) {
        continue;
      }
      const currentLevel = levelMap.get(current) ?? 0;
      for (const nextId of outgoing.get(current) ?? []) {
        const nextLevel = currentLevel + 1;
        const existing = levelMap.get(nextId);
        if (existing == null || nextLevel < existing) {
          levelMap.set(nextId, nextLevel);
          queue.push(nextId);
        }
      }
    }
    let fallbackLevel = Math.max(...Array.from(levelMap.values()), -1) + 1;
    for (const container of containers) {
      if (!levelMap.has(container.id)) {
        levelMap.set(container.id, fallbackLevel);
        fallbackLevel += 1;
      }
    }
    const indexByLevel = new Map<number, number>();
    const positions: { id: string; x: number; y: number }[] = [];
    for (const container of [...containers].sort((a, b) => a.positionIndex - b.positionIndex)) {
      const level = levelMap.get(container.id) ?? 0;
      const indexInLevel = indexByLevel.get(level) ?? 0;
      indexByLevel.set(level, indexInLevel + 1);
      positions.push({
        id: container.id,
        x: CANVAS_PADDING + level * (NODE_WIDTH + CANVAS_COL_GAP),
        y: CANVAS_PADDING + indexInLevel * (NODE_HEIGHT + CANVAS_ROW_GAP),
      });
    }
    try {
      setBusy(true);
      for (const position of positions) {
        await api.setContainerPosition(position.id, position.x, position.y);
      }
      await refresh("Canvas auto-arranged.");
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
      const y = Math.max(0, drag.originY + (event.clientY - drag.startClientY) / zoomScale);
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
          await api.setContainerPosition(drag.id, Math.round(drag.currentX), Math.round(drag.currentY));
          await refresh();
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

  const updateConnectionDrag = (clientX: number, clientY: number, targetContainerId: string | null) => {
    const pointer = getStageCoordinates(clientX, clientY);
    if (!pointer) {
      return;
    }
    setConnectionDragPreview((previous) =>
      previous
        ? {
            ...previous,
            x2: pointer.x,
            y2: pointer.y,
            targetContainerId,
          }
        : null,
    );
  };

  const completeConnectionDrag = async (targetContainerId: string | null) => {
    const current = connectionDragPreview;
    setConnectionDragPreview(null);
    if (!current || !targetContainerId || !selectedWorkflowId) {
      return;
    }
    await createConnectionWithValidation(
      {
        fromContainerId: current.fromContainerId,
        toContainerId: targetContainerId,
        controlFlowType: "THEN",
        label:
          current.outputPort === "true" ? "IF" : current.outputPort === "false" ? "ELSE" : "",
      },
      "Connection created.",
    );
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
    const onUp = () => {
      canvasPanDragRef.current = null;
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
      impactLines.push(`Workflows: ${challenge.affectedWorkflowCount}`);
    }
    if (challenge.affectedContainerCount != null) {
      impactLines.push(`Containers: ${challenge.affectedContainerCount}`);
    }
    if (challenge.affectedConnectionCount != null) {
      impactLines.push(`Connections: ${challenge.affectedConnectionCount}`);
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

  const toggleSection = (section: PanelSection) => {
    setOpenSections((old) => ({ ...old, [section]: !old[section] }));
  };

  const jumpToValidationTarget = (finding: WorkflowValidationFinding) => {
    if (!finding.targetId) {
      return;
    }
    if (finding.targetType === "container") {
      setOpenSections((old) => ({ ...old, container: true }));
      setSelectedContainerId(finding.targetId);
      return;
    }
    if (finding.targetType === "connection") {
      setHoveredConnectionId(finding.targetId);
      return;
    }
    if (finding.targetType === "mergeNode") {
      const mergeNode = mergeNodesInWorkflow.find((node) => node.id === finding.targetId);
      if (mergeNode) {
        setSelectedContainerId(mergeNode.targetContainerId);
      }
      return;
    }
    if (finding.targetType === "subflowCall") {
      const subflowCall = subflowCallsInWorkflow.find((call) => call.id === finding.targetId);
      if (subflowCall) {
        setSelectedContainerId(subflowCall.sourceContainerId);
      }
      return;
    }
    if (finding.targetType === "parameterMapping") {
      const mapping = parameterMappingsInWorkflow.find((item) => item.id === finding.targetId);
      if (!mapping) {
        return;
      }
      if (mapping.targetType === "container") {
        setOpenSections((old) => ({ ...old, container: true }));
        setSelectedContainerId(mapping.targetId);
        return;
      }
      const subflowCall = subflowCallsInWorkflow.find((call) => call.id === mapping.targetId);
      if (subflowCall) {
        setSelectedContainerId(subflowCall.sourceContainerId);
      }
    }
  };

  const jumpToSimulationTarget = (event: SimulationEvent) => {
    setMobilePanel("canvas");
    if (event.containerId) {
      setSelectedContainerId(event.containerId);
    }
    if (event.connectionId) {
      setHoveredConnectionId(event.connectionId);
    }
  };

  const enforceStrictValidationGate = (_entryPoint: string, _scope: "workflow" | "project") => {
    void _entryPoint;
    void _scope;
    void strictValidationEnabled;
    return true;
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

  const fitCanvasToView = () => {
    const viewport = canvasViewportRef.current;
    if (!viewport) {
      return;
    }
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
      maxY = Math.max(maxY, y + NODE_HEIGHT);
    }
    const padding = 48;
    const worldWidth = Math.max(1, maxX - minX + padding * 2);
    const worldHeight = Math.max(1, maxY - minY + padding * 2);
    const nextScale = Math.min(viewport.clientWidth / worldWidth, viewport.clientHeight / worldHeight);
    const zoom = Math.max(40, Math.min(200, Math.round((nextScale * 100) / 10) * 10));
    const zoomScale = zoom / 100;
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    setZoomPercent(zoom);
    setCanvasPan({
      x: viewport.clientWidth / 2 - centerX * zoomScale,
      y: viewport.clientHeight / 2 - centerY * zoomScale,
    });
  };

  const selectAdjacentContainer = (step: -1 | 1) => {
    if (visibleContainerIds.length === 0) {
      return;
    }
    if (!selectedContainerId) {
      setSelectedContainerId(visibleContainerIds[0]);
      return;
    }
    const index = visibleContainerIds.indexOf(selectedContainerId);
    if (index === -1) {
      setSelectedContainerId(visibleContainerIds[0]);
      return;
    }
    const nextIndex = Math.max(0, Math.min(index + step, visibleContainerIds.length - 1));
    setSelectedContainerId(visibleContainerIds[nextIndex]);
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
      setLastSavedAt(Date.now());
    } catch (error) {
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const appendSimulationEvent = (event: Omit<SimulationEvent, "id" | "timestamp">) => {
    setSimulationTimeline((old) => [
      ...old,
      {
        ...event,
        id: `${event.step}-${old.length}-${simulationRunCounterRef.current}`,
        timestamp: Date.now().toString(),
      },
    ]);
  };

  const evaluateBranchCondition = (label: string | null, context: Record<string, unknown>) => {
    const result = evaluateExpression(label ?? "", context);
    return { passed: result.passed, reason: result.reason };
  };

  const applySimulationParameterMappings = (
    targetType: ParameterMapping["targetType"],
    targetId: string,
    context: Record<string, unknown>,
  ) => {
    const mappings = getParameterMappingsForTarget(simulationMappingsRef.current, targetType, targetId);
    for (const mapping of mappings) {
      const evaluated = evaluateExpression(mapping.mapValue, context);
      context[mapping.mapKey] = evaluated.value ?? evaluated.passed;
    }
  };

  const mergeStepVariableDefaults = (
    containerId: string,
    context: Record<string, unknown>,
    projectId: string,
    workflowId: string,
  ) => {
    const stepDefaults = buildDefaultVariableContext(
      simulationVariablesRef.current,
      projectId,
      workflowId,
      containerId,
    );
    for (const [key, value] of Object.entries(stepDefaults)) {
      if (context[key] === undefined) {
        context[key] = value;
      }
    }
  };

  const mergeSubflowCallVariableDefaults = (
    subflowCallId: string,
    context: Record<string, unknown>,
    projectId: string,
    workflowId: string,
  ) => {
    const subflowDefaults = buildDefaultVariableContext(
      simulationVariablesRef.current,
      projectId,
      workflowId,
      null,
      subflowCallId,
    );
    for (const [key, value] of Object.entries(subflowDefaults)) {
      if (context[key] === undefined) {
        context[key] = value;
      }
    }
  };

  const resetSimulationRunner = () => {
    if (simulationTimerRef.current != null) {
      window.clearInterval(simulationTimerRef.current);
      simulationTimerRef.current = null;
    }
    setSimulationRunning(false);
    setSimulationActiveContainerIds([]);
    setSimulationActiveConnectionIds([]);
    setSimulationTimeline([]);
    setSimulationStepCount(0);
    simulationContextRef.current = {};
    simulationCallStackRef.current = [];
    simulationRunCounterRef.current += 1;
  };

  const simulationStepOnce = useCallback(() => {
    setSimulationActiveConnectionIds([]);
    let shouldHalt = false;
    setSimulationActiveContainerIds((activeContainers) => {
      if (activeContainers.length === 0) {
        appendSimulationEvent({
          step: simulationStepCount,
          kind: "halt",
          message: "Simulation halted: no active containers.",
          reason: "execution complete",
        });
        shouldHalt = true;
        return [];
      }
      if (simulationStepCount >= simulationMaxSteps) {
        appendSimulationEvent({
          step: simulationStepCount,
          kind: "halt",
          message: "Simulation halted at max steps.",
          reason: `limit ${simulationMaxSteps}`,
        });
        shouldHalt = true;
        return [];
      }

      const currentStep = simulationStepCount + 1;
      const nextContainerIds: string[] = [];
      const chosenConnectionIds: string[] = [];
      const mergeCounts = new Map<string, number>();

      const resolveSimulationBranches = (containerId: string) => {
        const branchContainer = simulationContainerById.get(containerId);
        if (!branchContainer) {
          return { nextIds: [] as string[], connectionIds: [] as string[] };
        }
        const outgoing = simulationOutgoingConnectionsByContainer.get(containerId) ?? [];
        if (outgoing.length === 0) {
          return { nextIds: [], connectionIds: [] };
        }
        const selectByPolicy = (connections: FlowConnection[]) =>
          simulationDecisionPolicy === "last" ? connections[connections.length - 1] : connections[0];
        const byType = (type: ControlFlowType) => outgoing.filter((connection) => connection.controlFlowType === type);
        const thenLinks = byType("THEN");
        const xorLinks = byType("XOR");
        const orLinks = byType("OR");
        const andLinks = byType("AND");
        const loopLinks = byType("LOOP");
        const fallbackLinks = outgoing.filter(
          (connection) => !["THEN", "XOR", "OR", "AND", "LOOP"].includes(connection.controlFlowType),
        );
        let selected: FlowConnection[] = [];
        let reason = "";
        let requirePassingCondition = true;
        if (branchContainer.containerType === "decision" && xorLinks.length > 0) {
          const passing = xorLinks.filter((connection) =>
            evaluateBranchCondition(connection.label, simulationContextRef.current).passed,
          );
          if (passing.length > 0) {
            selected = [selectByPolicy(passing)];
            reason = "decision XOR condition match";
          } else {
            selected = xorLinks.length > 0 ? [selectByPolicy(xorLinks)] : [];
            reason = "decision XOR fallback";
            requirePassingCondition = false;
          }
        } else if (andLinks.length > 0) {
          const passing = andLinks.filter((connection) =>
            evaluateBranchCondition(connection.label, simulationContextRef.current).passed,
          );
          if (passing.length > 0) {
            selected = passing;
            reason = "AND fan-out";
          } else {
            selected = andLinks;
            reason = "AND fan-out (no explicit condition match)";
            requirePassingCondition = false;
          }
        } else if (orLinks.length > 0) {
          const passing = orLinks.filter((connection) =>
            evaluateBranchCondition(connection.label, simulationContextRef.current).passed,
          );
          if (passing.length > 0) {
            selected = passing;
            reason = "OR branch set";
          } else {
            selected = [selectByPolicy(orLinks)];
            reason = "OR fallback by policy";
            requirePassingCondition = false;
          }
        } else if (xorLinks.length > 0) {
          selected = [selectByPolicy(xorLinks)];
          reason = "XOR by policy";
          requirePassingCondition = false;
        } else if (thenLinks.length > 0) {
          selected = [selectByPolicy(thenLinks)];
          reason = "THEN path";
          requirePassingCondition = false;
        } else if (loopLinks.length > 0) {
          selected = [selectByPolicy(loopLinks)];
          reason = "LOOP path";
          requirePassingCondition = false;
        } else if (fallbackLinks.length > 0) {
          selected = [selectByPolicy(fallbackLinks)];
          reason = "fallback control flow";
          requirePassingCondition = false;
        }
        const resolvedNextIds: string[] = [];
        const resolvedConnectionIds: string[] = [];
        for (const connection of selected) {
          const condition = evaluateBranchCondition(connection.label, simulationContextRef.current);
          if (requirePassingCondition && !condition.passed) {
            continue;
          }
          resolvedConnectionIds.push(connection.id);
          resolvedNextIds.push(connection.toContainerId);
          appendSimulationEvent({
            step: currentStep,
            kind: "branch",
            containerId,
            connectionId: connection.id,
            message: `Branch ${connection.controlFlowType}: ${connectionSummary(connection.id)}`,
            reason: requirePassingCondition
              ? `${reason}; ${condition.reason}`
              : `${reason}; ${condition.passed ? condition.reason : "selected without condition gate"}`,
          });
        }
        return { nextIds: resolvedNextIds, connectionIds: resolvedConnectionIds };
      };

      const orderedActive = [...activeContainers].sort((a, b) => {
        const pa = simulationContainerById.get(a)?.positionIndex ?? 0;
        const pb = simulationContainerById.get(b)?.positionIndex ?? 0;
        if (pa !== pb) {
          return pa - pb;
        }
        return a.localeCompare(b);
      });

      for (const containerId of orderedActive) {
        const container = simulationContainerById.get(containerId);
        if (!container) {
          continue;
        }
        mergeStepVariableDefaults(
          containerId,
          simulationContextRef.current,
          selectedProjectId,
          selectedWorkflowId,
        );
        applySimulationParameterMappings("container", containerId, simulationContextRef.current);
        appendSimulationEvent({
          step: currentStep,
          kind: "step",
          containerId,
          message: `Execute container: ${container.title}`,
        });
        const subflowCall = simulationSubflowCallBySourceContainerId.get(containerId);
        if (subflowCall) {
          applySimulationParameterMappings("subflow_call", subflowCall.id, simulationContextRef.current);
          mergeSubflowCallVariableDefaults(
            subflowCall.id,
            simulationContextRef.current,
            selectedProjectId,
            selectedWorkflowId,
          );
          const subflowStartContainerId = simulationStartContainerByWorkflowId.get(subflowCall.targetWorkflowId);
          if (!subflowStartContainerId) {
            appendSimulationEvent({
              step: currentStep,
              kind: "halt",
              containerId,
              message: `Subflow target has no START container: ${
                simulationWorkflowById.get(subflowCall.targetWorkflowId)?.name ?? subflowCall.targetWorkflowId
              }`,
              reason: "composition entry missing",
            });
            shouldHalt = true;
            continue;
          }
          simulationCallStackRef.current.push({
            callerContainerId: containerId,
            expectedOutputs: subflowCall.expectedOutputs,
          });
          for (const token of subflowCall.providedInputs) {
            if (simulationContextRef.current[token] === undefined) {
              simulationContextRef.current[token] = true;
            }
          }
          nextContainerIds.push(subflowStartContainerId);
          appendSimulationEvent({
            step: currentStep,
            kind: "branch",
            containerId,
            message: `Enter subflow: ${simulationWorkflowById.get(subflowCall.targetWorkflowId)?.name ?? subflowCall.targetWorkflowId}`,
            reason: subflowCall.label ?? "composition call",
          });
          continue;
        }

        const outgoing = simulationOutgoingConnectionsByContainer.get(containerId) ?? [];
        if (outgoing.length === 0) {
          continue;
        }

        const selectByPolicy = (connections: FlowConnection[]) =>
          simulationDecisionPolicy === "last" ? connections[connections.length - 1] : connections[0];

        const byType = (type: ControlFlowType) => outgoing.filter((connection) => connection.controlFlowType === type);
        const thenLinks = byType("THEN");
        const xorLinks = byType("XOR");
        const orLinks = byType("OR");
        const andLinks = byType("AND");
        const loopLinks = byType("LOOP");
        const fallbackLinks = outgoing.filter((connection) => !["THEN", "XOR", "OR", "AND", "LOOP"].includes(connection.controlFlowType));

        let selected: FlowConnection[] = [];
        let reason = "";
        let requirePassingCondition = true;

        if (container.containerType === "decision" && xorLinks.length > 0) {
          const passing = xorLinks.filter((connection) => evaluateBranchCondition(connection.label, simulationContextRef.current).passed);
          if (passing.length > 0) {
            selected = [selectByPolicy(passing)];
            reason = "decision XOR condition match";
          } else {
            selected = xorLinks.length > 0 ? [selectByPolicy(xorLinks)] : [];
            reason = "decision XOR fallback";
            requirePassingCondition = false;
          }
        } else if (andLinks.length > 0) {
          const passing = andLinks.filter((connection) => evaluateBranchCondition(connection.label, simulationContextRef.current).passed);
          if (passing.length > 0) {
            selected = passing;
            reason = "AND fan-out";
          } else {
            selected = andLinks;
            reason = "AND fan-out (no explicit condition match)";
            requirePassingCondition = false;
          }
        } else if (orLinks.length > 0) {
          const passing = orLinks.filter((connection) => evaluateBranchCondition(connection.label, simulationContextRef.current).passed);
          if (passing.length > 0) {
            selected = passing;
            reason = "OR branch set";
          } else {
            selected = [selectByPolicy(orLinks)];
            reason = "OR fallback by policy";
            requirePassingCondition = false;
          }
        } else if (xorLinks.length > 0) {
          selected = [selectByPolicy(xorLinks)];
          reason = "XOR by policy";
          requirePassingCondition = false;
        } else if (thenLinks.length > 0) {
          selected = [selectByPolicy(thenLinks)];
          reason = "THEN path";
          requirePassingCondition = false;
        } else if (loopLinks.length > 0) {
          selected = [selectByPolicy(loopLinks)];
          reason = "LOOP path";
          requirePassingCondition = false;
        } else if (fallbackLinks.length > 0) {
          selected = [selectByPolicy(fallbackLinks)];
          reason = "fallback control flow";
          requirePassingCondition = false;
        }

        for (const connection of selected) {
          const condition = evaluateBranchCondition(connection.label, simulationContextRef.current);
          if (requirePassingCondition && !condition.passed) {
            continue;
          }
          chosenConnectionIds.push(connection.id);
          nextContainerIds.push(connection.toContainerId);
          mergeCounts.set(connection.toContainerId, (mergeCounts.get(connection.toContainerId) ?? 0) + 1);
          const branchReason = requirePassingCondition
            ? `${reason}; ${condition.reason}`
            : `${reason}; ${condition.passed ? condition.reason : "selected without condition gate"}`;
          appendSimulationEvent({
            step: currentStep,
            kind: "branch",
            containerId,
            connectionId: connection.id,
            message: `Branch ${connection.controlFlowType}: ${connectionSummary(connection.id)}`,
            reason: branchReason,
          });
        }
      }

      let dedupedNext = Array.from(new Set(nextContainerIds));
      for (const [targetId, count] of mergeCounts.entries()) {
        if (count < 2) {
          continue;
        }
        const mergeNode = simulationMergeNodeByTargetContainer.get(targetId);
        appendSimulationEvent({
          step: currentStep,
          kind: "merge",
          containerId: targetId,
          message: `Merge into ${simulationContainerById.get(targetId)?.title ?? "target"}`,
          reason: mergeNode ? `explicit ${mergeNode.mergeLogicType}` : "implicit merge",
        });
      }

      while (dedupedNext.length === 0 && simulationCallStackRef.current.length > 0) {
        const frame = simulationCallStackRef.current.pop()!;
        for (const token of frame.expectedOutputs) {
          simulationContextRef.current[token] = true;
        }
        appendSimulationEvent({
          step: currentStep,
          kind: "branch",
          containerId: frame.callerContainerId,
          message: `Return from subflow to ${simulationContainerById.get(frame.callerContainerId)?.title ?? "caller"}`,
          reason: "composition return",
        });
        const resumed = resolveSimulationBranches(frame.callerContainerId);
        dedupedNext = Array.from(new Set(resumed.nextIds));
        chosenConnectionIds.push(...resumed.connectionIds);
      }

      setSimulationActiveConnectionIds(chosenConnectionIds);
      setSimulationStepCount(currentStep);

      if (dedupedNext.length === 0) {
        appendSimulationEvent({
          step: currentStep,
          kind: "halt",
          message: "Simulation halted: no next step available.",
          reason: simulationCallStackRef.current.length > 0 ? "subflow return had no continuation" : "terminal path reached",
        });
        shouldHalt = true;
      }
      return dedupedNext;
    });

    if (shouldHalt) {
      setSimulationRunning(false);
      if (simulationTimerRef.current != null) {
        window.clearInterval(simulationTimerRef.current);
        simulationTimerRef.current = null;
      }
    }
  }, [
    simulationContainerById,
    connectionSummary,
    simulationMergeNodeByTargetContainer,
    simulationOutgoingConnectionsByContainer,
    simulationSubflowCallBySourceContainerId,
    simulationStartContainerByWorkflowId,
    simulationWorkflowById,
    simulationDecisionPolicy,
    simulationMaxSteps,
    simulationStepCount,
    selectedProjectId,
    selectedWorkflowId,
  ]);

  const parseSimulationContext = () => {
    const trimmed = simulationContextText.trim();
    let jsonContext: Record<string, unknown> = {};
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        jsonContext = typeof parsed === "object" && parsed != null ? parsed : {};
      } catch {
        setNotice({ kind: "error", message: "Simulation context must be valid JSON object." });
        return false;
      }
    }
    const defaultContext = buildDefaultVariableContext(
      simulationVariablesRef.current,
      selectedProjectId,
      selectedWorkflowId,
    );
    simulationContextRef.current = { ...defaultContext, ...jsonContext };
    return true;
  };

  const startSimulation = () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    if (!enforceStrictValidationGate("simulation start", "workflow")) {
      return;
    }
    if (!parseSimulationContext()) {
      return;
    }
    const initialContainerId = startContainerId ?? containersInWorkflow[0]?.id;
    if (!initialContainerId) {
      setNotice({ kind: "error", message: "No containers to simulate." });
      return;
    }
    if (simulationTimerRef.current != null) {
      window.clearInterval(simulationTimerRef.current);
      simulationTimerRef.current = null;
    }
    simulationCallStackRef.current = [];
    setSimulationActiveContainerIds([initialContainerId]);
    setSimulationActiveConnectionIds([]);
    setSimulationTimeline([]);
    setSimulationStepCount(0);
    appendSimulationEvent({
      step: 0,
      kind: "step",
      containerId: initialContainerId,
      message: `Simulation started at ${containerById.get(initialContainerId)?.title ?? "start"}`,
    });
    setSimulationRunning(true);
    simulationRunCounterRef.current += 1;
  };

  const pauseSimulation = () => {
    setSimulationRunning(false);
    if (simulationTimerRef.current != null) {
      window.clearInterval(simulationTimerRef.current);
      simulationTimerRef.current = null;
    }
  };

  const stepSimulation = () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    if (simulationRunning) {
      return;
    }
    if (!parseSimulationContext()) {
      return;
    }
    if (simulationActiveContainerIds.length === 0) {
      const initialContainerId = startContainerId ?? containersInWorkflow[0]?.id;
      if (!initialContainerId) {
        setNotice({ kind: "error", message: "No containers to simulate." });
        return;
      }
      setSimulationActiveContainerIds([initialContainerId]);
      setSimulationActiveConnectionIds([]);
      setSimulationTimeline([]);
      setSimulationStepCount(0);
      appendSimulationEvent({
        step: 0,
        kind: "step",
        containerId: initialContainerId,
        message: `Simulation prepared at ${containerById.get(initialContainerId)?.title ?? "start"}`,
      });
      return;
    }
    simulationStepOnce();
  };

  useEffect(() => {
    if (!simulationRunning) {
      if (simulationTimerRef.current != null) {
        window.clearInterval(simulationTimerRef.current);
        simulationTimerRef.current = null;
      }
      return;
    }
    simulationTimerRef.current = window.setInterval(() => {
      simulationStepOnce();
    }, Math.max(120, simulationSpeedMs));
    return () => {
      if (simulationTimerRef.current != null) {
        window.clearInterval(simulationTimerRef.current);
        simulationTimerRef.current = null;
      }
    };
  }, [simulationRunning, simulationSpeedMs, simulationStepOnce]);

  useEffect(() => {
    resetSimulationRunner();
  }, [selectedWorkflowId]);

  const openProjectById = (projectId: string) => {
    const projectWorkflows = snapshot.workflows.filter((workflow) => workflow.projectId === projectId);
    setSelectedProjectId(projectId);
    setSelectedWorkflowId(projectWorkflows[0]?.id ?? "");
    setView("editor");
    setMobilePanel("canvas");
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
      setSelectedContainerId(comment.targetId);
      setMobilePanel("canvas");
      return;
    }
    setHoveredConnectionId(comment.targetId);
    setMobilePanel("canvas");
  };

  const mergeNodeSummary = (mergeNode: MergeNode) => {
    const target = containersInWorkflow.find((container) => container.id === mergeNode.targetContainerId)?.title ?? "Unknown";
    return `${mergeNode.mergeLogicType} merge into ${target}`;
  };

  const renderEdgePath = (edge: CanvasEdge) => {
    if (edge.controlFlowType === "LOOP") {
      const offset = 60;
      return `M ${edge.x1} ${edge.y1} C ${edge.x1 + offset} ${edge.y1 - offset}, ${edge.x2 - offset} ${edge.y2 - offset}, ${edge.x2} ${edge.y2}`;
    }
    // Horizontal (n8n-style) bezier: control points extend along the X axis.
    const dx = Math.max(40, Math.abs(edge.x2 - edge.x1) / 2);
    return `M ${edge.x1} ${edge.y1} C ${edge.x1 + dx} ${edge.y1}, ${edge.x2 - dx} ${edge.y2}, ${edge.x2} ${edge.y2}`;
  };

  const layoutClass = ["main-layout", leftCollapsed ? "left-collapsed" : "", rightCollapsed ? "right-collapsed" : ""]
    .filter(Boolean)
    .join(" ");

  const canvasScaleStyle: CSSProperties = {
    transform: `translate(${canvasPan.x}px, ${canvasPan.y}px) scale(${zoomPercent / 100})`,
    transformOrigin: "0 0",
  };

  const simulationStatus: "idle" | "running" | "paused" | "halted" = simulationRunning
    ? "running"
    : simulationStepCount === 0
      ? "idle"
      : simulationActiveContainerIds.length === 0
        ? "halted"
        : "paused";

  const openWorkflowCreateModal = () => {
    setWorkflowCreateModal({
      name: "",
      description: "",
    });
  };

  const openPanelCreateModal = () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    setPanelCreateModal({
      title: "",
      description: "",
      containerType: "step",
      color: "blue",
      parentContainerId: null,
    });
  };

  const openConnectionCreateModal = () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    setNotice({ kind: "info", message: "Drag from a node's output port (+) to another node's input port to connect." });
  };

  const openEditConnectionModal = (connectionId: string) => {
    setHoveredConnectionId(connectionId);
    setOpenSections((old) => ({ ...old, container: true }));
  };

  const openMergeNodeCreateModal = () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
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
      setNotice({ kind: "error", message: "Choose a workflow first." });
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

  const openCreateSubflowCallModal = () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    setSubflowCallModal({
      id: null,
      sourceContainerId: selectedContainerId || "",
      targetWorkflowId: "",
      providedInputsText: "",
      expectedOutputsText: "",
      label: "",
    });
  };

  const openEditSubflowCallModal = (subflowCallId: string) => {
    const subflowCall = subflowCallsInWorkflow.find((item) => item.id === subflowCallId);
    if (!subflowCall) {
      setNotice({ kind: "error", message: "Subflow call no longer exists." });
      return;
    }
    setSubflowCallModal({
      id: subflowCall.id,
      sourceContainerId: subflowCall.sourceContainerId,
      targetWorkflowId: subflowCall.targetWorkflowId,
      providedInputsText: subflowCall.providedInputs.join(", "),
      expectedOutputsText: subflowCall.expectedOutputs.join(", "),
      label: subflowCall.label ?? "",
    });
  };

  const submitSubflowCallModal = async () => {
    if (!subflowCallModal || !selectedWorkflowId) {
      return;
    }
    if (!subflowCallModal.sourceContainerId || !subflowCallModal.targetWorkflowId) {
      setNotice({ kind: "error", message: "Source container and target workflow are required." });
      return;
    }
    if (subflowCallModal.targetWorkflowId === selectedWorkflowId) {
      setNotice({ kind: "error", message: "Subflow cannot target the same workflow." });
      return;
    }
    const duplicateSource = subflowCallsInWorkflow.find(
      (call) =>
        call.sourceContainerId === subflowCallModal.sourceContainerId && call.id !== subflowCallModal.id,
    );
    if (duplicateSource) {
      setNotice({ kind: "error", message: "This container already has a subflow call." });
      return;
    }
    try {
      setBusy(true);
      const payload = {
        sourceContainerId: subflowCallModal.sourceContainerId,
        targetWorkflowId: subflowCallModal.targetWorkflowId,
        providedInputs: parseContractTokens(subflowCallModal.providedInputsText),
        expectedOutputs: parseContractTokens(subflowCallModal.expectedOutputsText),
        label: subflowCallModal.label.trim(),
      };
      if (subflowCallModal.id) {
        await api.updateSubflowCall({
          id: subflowCallModal.id,
          ...payload,
        });
        await refresh("Subflow call updated.");
      } else {
        await api.createSubflowCall({
          workflowId: selectedWorkflowId,
          ...payload,
        });
        await refresh("Subflow call created.");
      }
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      setSubflowCallModal(null);
    } catch (error) {
      autosaveRetryRef.current = () => submitSubflowCallModal();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const deleteSubflowCall = async (subflowCallId: string) => {
    try {
      setBusy(true);
      await api.deleteSubflowCall(subflowCallId);
      await refresh("Subflow call removed.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => deleteSubflowCall(subflowCallId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const openCreateVariableModal = () => {
    if (!selectedWorkflowId || !selectedProjectId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    setVariableModal({
      id: null,
      scope: "workflow",
      name: "",
      variableType: "string",
      defaultValue: "",
      containerId: selectedContainerId || "",
      subflowCallId: "",
    });
  };

  const openEditVariableModal = (variableId: string) => {
    const variable = workflowVariablesInWorkflow.find((item) => item.id === variableId);
    if (!variable) {
      setNotice({ kind: "error", message: "Variable no longer exists." });
      return;
    }
    setVariableModal({
      id: variable.id,
      scope: variable.scope,
      name: variable.name,
      variableType: variable.variableType,
      defaultValue: variable.defaultValue,
      containerId: variable.containerId ?? "",
      subflowCallId: variable.subflowCallId ?? "",
    });
  };

  const submitVariableModal = async () => {
    if (!variableModal || !selectedWorkflowId || !selectedProjectId) {
      return;
    }
    const name = variableModal.name.trim();
    if (!name) {
      setNotice({ kind: "error", message: "Variable name is required." });
      return;
    }
    if (variableModal.scope === "step" && !variableModal.containerId) {
      setNotice({ kind: "error", message: "Choose a step container for step-scoped variables." });
      return;
    }
    if (variableModal.scope === "subflow-call" && !variableModal.subflowCallId) {
      setNotice({ kind: "error", message: "Choose a subflow call for subflow-scoped variables." });
      return;
    }
    try {
      setBusy(true);
      if (variableModal.id) {
        const beforeVariable = workflowVariablesInWorkflow.find((item) => item.id === variableModal.id);
        if (!beforeVariable) {
          throw new Error("Variable no longer exists.");
        }
        const afterVariable = await api.updateWorkflowVariable({
          id: variableModal.id,
          name,
          variableType: variableModal.variableType,
          defaultValue: variableModal.defaultValue,
        });
        pushHistoryCommand({
          label: "Update variable",
          undo: async () => {
            await api.updateWorkflowVariable({
              id: beforeVariable.id,
              name: beforeVariable.name,
              variableType: beforeVariable.variableType,
              defaultValue: beforeVariable.defaultValue,
            });
            await refresh();
          },
          redo: async () => {
            await api.updateWorkflowVariable({
              id: afterVariable.id,
              name: afterVariable.name,
              variableType: afterVariable.variableType,
              defaultValue: afterVariable.defaultValue,
            });
            await refresh();
          },
        });
        await refresh("Variable updated.");
      } else {
        const createInput = {
          scope: variableModal.scope,
          name,
          variableType: variableModal.variableType,
          defaultValue: variableModal.defaultValue,
          projectId: variableModal.scope === "global" ? selectedProjectId : null,
          workflowId:
            variableModal.scope === "workflow" || variableModal.scope === "step" ? selectedWorkflowId : null,
          containerId: variableModal.scope === "step" ? variableModal.containerId : null,
          subflowCallId: variableModal.scope === "subflow-call" ? variableModal.subflowCallId : null,
        };
        let createdVariableId = (await api.createWorkflowVariable(createInput)).id;
        pushHistoryCommand({
          label: "Create variable",
          undo: async () => {
            await api.deleteWorkflowVariable(createdVariableId);
            await refresh();
          },
          redo: async () => {
            const recreated = await api.createWorkflowVariable(createInput);
            createdVariableId = recreated.id;
            await refresh();
          },
        });
        await refresh("Variable created.");
      }
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      setVariableModal(null);
    } catch (error) {
      autosaveRetryRef.current = () => submitVariableModal();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const deleteWorkflowVariable = async (variableId: string) => {
    try {
      setBusy(true);
      const beforeVariable = workflowVariablesInWorkflow.find((item) => item.id === variableId);
      if (!beforeVariable) {
        throw new Error("Variable no longer exists.");
      }
      const recreateInput = {
        scope: beforeVariable.scope,
        name: beforeVariable.name,
        variableType: beforeVariable.variableType,
        defaultValue: beforeVariable.defaultValue,
        projectId: beforeVariable.projectId,
        workflowId: beforeVariable.workflowId,
        containerId: beforeVariable.containerId,
        subflowCallId: beforeVariable.subflowCallId,
      };
      let currentVariableId = beforeVariable.id;
      await api.deleteWorkflowVariable(currentVariableId);
      pushHistoryCommand({
        label: "Delete variable",
        undo: async () => {
          const recreated = await api.createWorkflowVariable(recreateInput);
          currentVariableId = recreated.id;
          await refresh();
        },
        redo: async () => {
          await api.deleteWorkflowVariable(currentVariableId);
          await refresh();
        },
      });
      await refresh("Variable removed. Use Undo to restore it.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => deleteWorkflowVariable(variableId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const openCreateMappingModal = (targetType: ParameterMapping["targetType"], targetId: string) => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    if (!targetId) {
      setNotice({ kind: "error", message: "Select a valid mapping target first." });
      return;
    }
    setMappingModal({
      id: null,
      targetType,
      targetId,
      mapKey: "",
      mapValue: "",
    });
  };

  const openEditMappingModal = (mappingId: string) => {
    const mapping = parameterMappingsInWorkflow.find((item) => item.id === mappingId);
    if (!mapping) {
      setNotice({ kind: "error", message: "Parameter mapping no longer exists." });
      return;
    }
    setMappingModal({
      id: mapping.id,
      targetType: mapping.targetType,
      targetId: mapping.targetId,
      mapKey: mapping.mapKey,
      mapValue: mapping.mapValue,
    });
  };

  const submitMappingModal = async () => {
    if (!mappingModal || !selectedWorkflowId) {
      return;
    }
    const mapKey = mappingModal.mapKey.trim();
    const mapValue = mappingModal.mapValue.trim();
    if (!mapKey || !mapValue) {
      setNotice({ kind: "error", message: "Mapping key and expression are required." });
      return;
    }
    try {
      setBusy(true);
      if (mappingModal.id) {
        const beforeMapping = parameterMappingsInWorkflow.find((item) => item.id === mappingModal.id);
        if (!beforeMapping) {
          throw new Error("Parameter mapping no longer exists.");
        }
        const afterMapping = await api.updateParameterMapping({
          id: mappingModal.id,
          mapKey,
          mapValue,
        });
        pushHistoryCommand({
          label: "Update parameter mapping",
          undo: async () => {
            await api.updateParameterMapping({
              id: beforeMapping.id,
              mapKey: beforeMapping.mapKey,
              mapValue: beforeMapping.mapValue,
            });
            await refresh();
          },
          redo: async () => {
            await api.updateParameterMapping({
              id: afterMapping.id,
              mapKey: afterMapping.mapKey,
              mapValue: afterMapping.mapValue,
            });
            await refresh();
          },
        });
        await refresh("Parameter mapping updated.");
      } else {
        const createInput = {
          workflowId: selectedWorkflowId,
          targetType: mappingModal.targetType,
          targetId: mappingModal.targetId,
          mapKey,
          mapValue,
        };
        let createdMappingId = (await api.createParameterMapping(createInput)).id;
        pushHistoryCommand({
          label: "Create parameter mapping",
          undo: async () => {
            await api.deleteParameterMapping(createdMappingId);
            await refresh();
          },
          redo: async () => {
            const recreated = await api.createParameterMapping(createInput);
            createdMappingId = recreated.id;
            await refresh();
          },
        });
        await refresh("Parameter mapping created.");
      }
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      setMappingModal(null);
    } catch (error) {
      autosaveRetryRef.current = () => submitMappingModal();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const deleteParameterMapping = async (mappingId: string) => {
    try {
      setBusy(true);
      const beforeMapping = parameterMappingsInWorkflow.find((item) => item.id === mappingId);
      if (!beforeMapping) {
        throw new Error("Parameter mapping no longer exists.");
      }
      const recreateInput = {
        workflowId: beforeMapping.workflowId,
        targetType: beforeMapping.targetType,
        targetId: beforeMapping.targetId,
        mapKey: beforeMapping.mapKey,
        mapValue: beforeMapping.mapValue,
      };
      let currentMappingId = beforeMapping.id;
      await api.deleteParameterMapping(currentMappingId);
      pushHistoryCommand({
        label: "Delete parameter mapping",
        undo: async () => {
          const recreated = await api.createParameterMapping(recreateInput);
          currentMappingId = recreated.id;
          await refresh();
        },
        redo: async () => {
          await api.deleteParameterMapping(currentMappingId);
          await refresh();
        },
      });
      await refresh("Parameter mapping removed. Use Undo to restore it.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => deleteParameterMapping(mappingId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const openCreateTestScenarioModal = () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    setTestScenarioModal({
      id: null,
      name: "",
      description: "",
      inputPayloadText: "{\n  \"default\": true\n}",
      decisionPolicy: simulationDecisionPolicy,
      maxSteps: simulationMaxSteps,
      assertionsText: formatScenarioAssertions(DEFAULT_SCENARIO_ASSERTIONS),
    });
  };

  const openEditTestScenarioModal = (scenarioId: string) => {
    const scenario = testScenariosInWorkflow.find((item) => item.id === scenarioId);
    if (!scenario) {
      setNotice({ kind: "error", message: "Test scenario no longer exists." });
      return;
    }
    setTestScenarioModal({
      id: scenario.id,
      name: scenario.name,
      description: scenario.description,
      inputPayloadText: JSON.stringify(scenario.inputPayload, null, 2),
      decisionPolicy: scenario.decisionPolicy,
      maxSteps: scenario.maxSteps,
      assertionsText: formatScenarioAssertions(scenario.assertions),
    });
  };

  const parseScenarioModalPayload = () => {
    if (!testScenarioModal) {
      return null;
    }
    let inputPayload: Record<string, unknown>;
    let assertions: TestScenarioAssertion[];
    try {
      const parsedPayload = JSON.parse(testScenarioModal.inputPayloadText || "{}") as unknown;
      if (!parsedPayload || typeof parsedPayload !== "object" || Array.isArray(parsedPayload)) {
        throw new Error("Input payload must be a JSON object.");
      }
      inputPayload = parsedPayload as Record<string, unknown>;
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
      return null;
    }
    try {
      const parsedAssertions = JSON.parse(testScenarioModal.assertionsText || "[]") as unknown;
      if (!Array.isArray(parsedAssertions)) {
        throw new Error("Assertions must be a JSON array.");
      }
      assertions = parsedAssertions as TestScenarioAssertion[];
      validateScenarioAssertions(assertions);
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
      return null;
    }
    return {
      name: testScenarioModal.name.trim(),
      description: testScenarioModal.description,
      inputPayload,
      decisionPolicy: testScenarioModal.decisionPolicy,
      maxSteps: Math.max(1, Math.min(5000, testScenarioModal.maxSteps || 1)),
      assertions,
    };
  };

  const submitTestScenarioModal = async () => {
    if (!testScenarioModal || !selectedWorkflowId) {
      return;
    }
    const payload = parseScenarioModalPayload();
    if (!payload) {
      return;
    }
    if (!payload.name) {
      setNotice({ kind: "error", message: "Scenario name is required." });
      return;
    }
    try {
      setBusy(true);
      if (testScenarioModal.id) {
        const beforeScenario = testScenariosInWorkflow.find((item) => item.id === testScenarioModal.id);
        if (!beforeScenario) {
          throw new Error("Test scenario no longer exists.");
        }
        const afterScenario = await api.updateTestScenario({
          id: testScenarioModal.id,
          ...payload,
        });
        pushHistoryCommand({
          label: "Update test scenario",
          undo: async () => {
            await api.updateTestScenario({
              id: beforeScenario.id,
              name: beforeScenario.name,
              description: beforeScenario.description,
              inputPayload: beforeScenario.inputPayload,
              decisionPolicy: beforeScenario.decisionPolicy,
              maxSteps: beforeScenario.maxSteps,
              assertions: beforeScenario.assertions,
            });
            await refresh();
          },
          redo: async () => {
            await api.updateTestScenario({
              id: afterScenario.id,
              name: afterScenario.name,
              description: afterScenario.description,
              inputPayload: afterScenario.inputPayload,
              decisionPolicy: afterScenario.decisionPolicy,
              maxSteps: afterScenario.maxSteps,
              assertions: afterScenario.assertions,
            });
            await refresh();
          },
        });
        await refresh("Test scenario updated.");
      } else {
        const createInput = { workflowId: selectedWorkflowId, ...payload };
        let createdScenarioId = (await api.createTestScenario(createInput)).id;
        pushHistoryCommand({
          label: "Create test scenario",
          undo: async () => {
            await api.deleteTestScenario(createdScenarioId);
            await refresh();
          },
          redo: async () => {
            const recreated = await api.createTestScenario(createInput);
            createdScenarioId = recreated.id;
            await refresh();
          },
        });
        await refresh("Test scenario created.");
      }
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
      setTestScenarioModal(null);
    } catch (error) {
      autosaveRetryRef.current = () => submitTestScenarioModal();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const deleteTestScenario = async (scenarioId: string) => {
    try {
      setBusy(true);
      const beforeScenario = testScenariosInWorkflow.find((item) => item.id === scenarioId);
      if (!beforeScenario) {
        throw new Error("Test scenario no longer exists.");
      }
      const recreateInput = {
        workflowId: beforeScenario.workflowId,
        name: beforeScenario.name,
        description: beforeScenario.description,
        inputPayload: beforeScenario.inputPayload,
        decisionPolicy: beforeScenario.decisionPolicy,
        maxSteps: beforeScenario.maxSteps,
        assertions: beforeScenario.assertions,
      };
      let currentScenarioId = beforeScenario.id;
      await api.deleteTestScenario(currentScenarioId);
      pushHistoryCommand({
        label: "Delete test scenario",
        undo: async () => {
          const recreated = await api.createTestScenario(recreateInput);
          currentScenarioId = recreated.id;
          await refresh();
        },
        redo: async () => {
          await api.deleteTestScenario(currentScenarioId);
          await refresh();
        },
      });
      setScenarioRunResults((old) => {
        const next = { ...old };
        delete next[scenarioId];
        return next;
      });
      await refresh("Test scenario removed. Use Undo to restore it.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => deleteTestScenario(scenarioId);
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const runTestScenario = (scenarioId: string) => {
    const scenario = testScenariosInWorkflow.find((item) => item.id === scenarioId);
    if (!scenario) {
      setNotice({ kind: "error", message: "Test scenario no longer exists." });
      return;
    }
    const result = runWorkflowTestScenario(snapshot, scenario, validationFindings);
    setScenarioRunResults((old) => ({ ...old, [scenario.id]: result }));
    setNotice({
      kind: result.passed ? "info" : "error",
      message: `${scenario.name}: ${result.passed ? "passed" : "failed"}`,
    });
  };

  const runAllTestScenarios = () => {
    if (testScenariosInWorkflow.length === 0) {
      setNotice({ kind: "error", message: "No test scenarios to run." });
      return;
    }
    const nextResults: Record<string, ScenarioRunResult> = {};
    for (const scenario of testScenariosInWorkflow) {
      nextResults[scenario.id] = runWorkflowTestScenario(snapshot, scenario, validationFindings);
    }
    setScenarioRunResults((old) => ({ ...old, ...nextResults }));
    const failedCount = Object.values(nextResults).filter((result) => !result.passed).length;
    setNotice({
      kind: failedCount === 0 ? "info" : "error",
      message: `${testScenariosInWorkflow.length - failedCount}/${testScenariosInWorkflow.length} scenarios passed.`,
    });
  };

  const jumpToScenarioFailure = (result: ScenarioRunResult) => {
    const failedAssertion = result.assertionResults.find((item) => !item.passed);
    const targetId = failedAssertion?.targetId ?? result.events.find((event) => event.containerId)?.containerId;
    if (!targetId) {
      return;
    }
    if (containerById.has(targetId)) {
      setSelectedContainerId(targetId);
      setMobilePanel("canvas");
      return;
    }
    if (connectionsInWorkflow.some((connection) => connection.id === targetId)) {
      setHoveredConnectionId(targetId);
    }
  };

  const saveWorkflowContract = async () => {
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    try {
      setBusy(true);
      await api.upsertWorkflowContract({
        workflowId: selectedWorkflowId,
        inputs: parseContractTokens(workflowContractInputsText),
        outputs: parseContractTokens(workflowContractOutputsText),
      });
      await refresh("Workflow interface contract saved.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => saveWorkflowContract();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const clearWorkflowContract = async () => {
    if (!selectedWorkflowId) {
      return;
    }
    try {
      setBusy(true);
      await api.deleteWorkflowContract(selectedWorkflowId);
      await refresh("Workflow interface contract cleared.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => clearWorkflowContract();
      setSaveState("error");
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const submitMergeNodeModal = async () => {
    if (!mergeNodeModal) {
      return;
    }
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    if (!mergeNodeModal.targetContainerId) {
      setNotice({ kind: "error", message: "Merge target container is required." });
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
      setNotice({ kind: "error", message: "Choose a workflow first." });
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
      setNotice({ kind: "error", message: "Workflow name is required." });
      return;
    }
    try {
      setBusy(true);
      const workflow = await api.createWorkflow(selectedProjectId, workflowCreateModal.name, workflowCreateModal.description);
      startProvisionedWorkflowIds.current.add(workflow.id);
      await api.createContainer({
        workflowId: workflow.id,
        parentContainerId: null,
        title: "START",
        description: "Entry point for this workflow",
        containerType: "step",
        color: "green",
        positionIndex: 0,
        metadata: { system: "start", fixed: true },
      });
      setSelectedWorkflowId(workflow.id);
      setWorkflowCreateModal(null);
      await refresh("Workflow created.");
    } catch (error) {
      setNotice({ kind: "error", message: normalizeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const submitPanelCreateModal = async () => {
    if (!panelCreateModal) {
      return;
    }
    if (!selectedWorkflowId) {
      setNotice({ kind: "error", message: "Choose a workflow first." });
      return;
    }
    if (!panelCreateModal.title.trim()) {
      setNotice({ kind: "error", message: "Container title is required." });
      return;
    }
    try {
      setBusy(true);
      const createInput: ContainerInput = {
        workflowId: selectedWorkflowId,
        parentContainerId: panelCreateModal.parentContainerId,
        title: panelCreateModal.title,
        description: panelCreateModal.description,
        containerType: panelCreateModal.containerType,
        color: panelCreateModal.color,
      };
      let currentContainerId = ((await api.createContainer(createInput)) as FlowContainer).id;
      pushHistoryCommand({
        label: "Create container",
        undo: async () => {
          await api.deleteContainer(currentContainerId);
          await refresh();
        },
        redo: async () => {
          const recreated = (await api.createContainer(createInput)) as FlowContainer;
          currentContainerId = recreated.id;
          await refresh();
        },
      });
      setPanelCreateModal(null);
      await refresh("Container created.");
      autosaveRetryRef.current = null;
      scheduleAutosaveStatus();
    } catch (error) {
      autosaveRetryRef.current = () => submitPanelCreateModal();
      setSaveState("error");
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
        await refresh("Workflow deleted.");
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
      label: "Create Workflow",
      hint: "Start a new workflow in the selected project",
      disabled: !selectedProjectId,
      run: openWorkflowCreateModal,
    },
    {
      id: "create-container",
      label: "Create Container",
      hint: "Add a new step, decision, input, or output",
      disabled: !selectedWorkflowId,
      run: openPanelCreateModal,
    },
    {
      id: "create-connection",
      label: "Create Connection",
      hint: "Connect two containers",
      disabled: !selectedWorkflowId,
      run: openConnectionCreateModal,
    },
    {
      id: "duplicate-container",
      label: "Duplicate Selected Container",
      hint: "Copy the selected non-START container",
      disabled: !selectedContainerId || isStartContainerSelected,
      run: () => void duplicateContainer(),
    },
    {
      id: "fit-view",
      label: "Fit Canvas to View",
      hint: "Zoom and pan so the workflow fits",
      disabled: !selectedWorkflowId,
      run: fitCanvasToView,
    },
    {
      id: "import-export",
      label: "Import / Export",
      hint: "Open the import and export dialog",
      disabled: false,
      run: () => setImportExportModalOpen(true),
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
    setSelectedContainerId(containerId);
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
    scenarioRunResults,
    setCommentFilter,
    setCommentSearch,
    setSimulationDecisionPolicy,
    setSimulationMaxSteps,
    setSimulationSpeedMs,
    setSimulationContextText,
    simulationActiveConnectionIds,
    simulationTimeline,
    commentCountByContainer,
    commentCountByConnection,
    filteredComments,
    sourceWorkflows,
    projectValidationErrorCount,
    validationCounts,
    containerValidationSeverityById,
    connectionValidationSeverityById,
    runReuse,
    jumpToValidationTarget,
    jumpToSimulationTarget,
    startSimulation,
    pauseSimulation,
    stepSimulation,
    commentTargetSummary,
    focusCommentTarget,
    mergeNodeSummary,
    simulationStatus,
    openMergeNodeCreateModal,
    openMergeNodeEditModal,
    openCommentCreateModal,
    openCommentEditModal,
    openCreateSubflowCallModal,
    openEditSubflowCallModal,
    openCreateVariableModal,
    openEditVariableModal,
    openCreateMappingModal,
    openEditMappingModal,
    openCreateTestScenarioModal,
    openEditTestScenarioModal,
    runTestScenario,
    runAllTestScenarios,
    jumpToScenarioFailure,
  });

  const contextMenuStyle: CSSProperties | undefined = contextMenu
    ? {
        left: `${Math.max(8, Math.min(contextMenu.x, window.innerWidth - 228))}px`,
        top: `${Math.max(8, Math.min(contextMenu.y, window.innerHeight - (contextMenu.kind === "container" ? 250 : 170)))}px`,
      }
    : undefined;

  return (
    <div className="app-shell">
      <TopBar
        view={view}
        selectedProjectName={selectedProject?.name ?? ""}
        selectedWorkflowName={selectedWorkflow?.name ?? ""}
        busy={busy}
        saveState={saveState}
        canRetrySave={Boolean(autosaveRetryRef.current)}
        lastSavedAt={lastSavedAt}
        onBackToProjects={() => setView("projects")}
        onSync={() => void refresh("State synced from local database.")}
        onRetryAutosave={() => void retryAutosave()}
        onOpenImportExport={() => setImportExportModalOpen(true)}
      />

      {importExportModalOpen ? (
        <Dialog title="Import / Export" className="import-export-modal" onClose={() => setImportExportModalOpen(false)}>
          <p className="hint">
            Workflows import and export as JSON. Export the current workflow, then paste JSON of the same shape to import it
            (node positions are preserved).
          </p>
          <details className="import-json-help">
            <summary>JSON shape</summary>
            <pre className="import-json-example">{`{
  "name": "My workflow",
  "description": "",
  "containers": [
    { "id": "start", "title": "START", "containerType": "step", "color": "green", "x": 56, "y": 56 }
  ],
  "connections": [
    { "from": "start", "to": "start", "controlFlowType": "THEN" }
  ],
  "mergeNodes": [],
  "variables": [],
  "parameterMappings": []
}`}</pre>
          </details>
          <label>
            Import JSON
            <textarea
              value={importText}
              onChange={(event) => setImportText(event.target.value)}
              placeholder="Paste workflow JSON here..."
            />
          </label>
          <div className="actions">
            <Button variant="primary" onClick={() => void runImport()} disabled={!selectedProjectId || !importText.trim()}>
              Import JSON
            </Button>
            <Button variant="secondary" onClick={() => void runWorkflowExport()} disabled={!selectedWorkflowId}>
              Export Workflow JSON
            </Button>
          </div>
          <label>
            Export output (JSON)
            <textarea value={exportText} onChange={(event) => setExportText(event.target.value)} readOnly />
          </label>
        </Dialog>
      ) : null}

      {notice ? (
        <div className="toast-stack" role="region" aria-label="Notifications">
          <div className={`toast ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"} aria-live={notice.kind === "error" ? "assertive" : "polite"}>
            <span>{notice.message}</span>
            <Button variant="unstyled" className="toast-close" aria-label="Close notification" onClick={() => setNotice(null)}>
              ×
            </Button>
          </div>
        </div>
      ) : null}
      {contextMenu ? (
        <div
          ref={contextMenuRef}
          className="context-menu"
          style={contextMenuStyle}
          role="menu"
          aria-label={`${contextMenu.kind} actions`}
          onKeyDown={handleContextMenuKeyDown}
        >
          {contextMenu.kind === "container" ? (
            <>
              <Button
                variant="ghost"
                role="menuitem"
                onClick={() => {
                  closeContextMenu(false);
                  openPanelCreateModal();
                }}
              >
                Add Container
              </Button>
              <Button
                variant="ghost"
                role="menuitem"
                onClick={() => {
                  closeContextMenu(false);
                  openConnectionCreateModal();
                }}
              >
                Connect
              </Button>
              <Button
                variant="ghost"
                role="menuitem"
                onClick={() => {
                  closeContextMenu(false);
                  void duplicateContainer(contextMenu.targetId);
                }}
                disabled={contextMenuContainerIsStart}
              >
                Duplicate
              </Button>
              <Button
                variant="danger"
                role="menuitem"
                onClick={() => {
                  closeContextMenu(false);
                  void removeContainer(contextMenu.targetId);
                }}
                disabled={contextMenuContainerIsStart}
              >
                Delete
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                role="menuitem"
                onClick={() => {
                  closeContextMenu(false);
                  openEditConnectionModal(contextMenu.targetId);
                }}
              >
                Show in Panel
              </Button>
              <Button
                variant="danger"
                role="menuitem"
                onClick={() => {
                  closeContextMenu(false);
                  void deleteConnection(contextMenu.targetId);
                }}
              >
                Delete
              </Button>
            </>
          )}
        </div>
      ) : null}
      {view === "projects" ? (
        <ProjectHubView
          projects={snapshot.projects}
          workflows={snapshot.workflows}
          selectedProjectId={selectedProjectId}
          totalProjectCount={totalProjectCount}
          totalWorkflowCount={totalWorkflowCount}
          totalContainerCount={totalContainerCount}
          onboardingVisible={!onboardingSkipped}
          onboardingSteps={onboardingSteps}
          onCreateProject={() => openProjectModal("create")}
          onCreateProjectFromTemplate={() => {
            openProjectModal("create");
            setProjectTemplateId("approval");
          }}
          onSkipOnboarding={() => {
            localStorage.setItem("onboardingSkipped", "1");
            setOnboardingSkipped(true);
          }}
          onOpenProject={openProjectById}
          onEditProject={(project) => {
            setSelectedProjectId(project.id);
            openProjectModal("edit", project);
          }}
          onDeleteProject={(project) => void beginDeleteProject(project.id, project.name)}
        />
      ) : (
        <WorkflowEditorView
          layoutClass={layoutClass}
          leftCollapsed={leftCollapsed}
          rightCollapsed={rightCollapsed}
          mobilePanel={mobilePanel}
          openSections={openSections}
          selectedWorkflow={selectedWorkflow}
          selectedWorkflowId={selectedWorkflowId}
          selectedContainerId={selectedContainerId}
          selectedProjectId={selectedProjectId}
          workflowsInProject={workflowsInProject}
          containersInWorkflow={containersInWorkflow}
          containerDraft={containerDraft}
          positionedNodes={positionedNodes}
          nodePositionOverrides={nodePositionOverrides}
          canvasStageSize={canvasStageSize}
          visibleContainerCount={visibleContainerCount}
          childMap={childMap}
          collapsedContainerIds={collapsedContainerIds}
          canvasScaleStyle={canvasScaleStyle}
          canvasViewportRef={canvasViewportRef}
          stageRef={stageRef}
          nodeRefs={nodeRefs}
          canvasEdges={canvasEdges}
          canvasMergeJunctions={canvasMergeJunctions}
          miniMapNodes={miniMapNodes}
          miniMapViewport={miniMapViewport}
          miniMapVisible={miniMapVisible}
          connectionDragPreview={connectionDragPreview}
          hoveredConnectionId={hoveredConnectionId}
          isStartContainerSelected={isStartContainerSelected}
          containerTypes={CONTAINER_TYPES}
          flowControlTypes={FLOW_CONTROL_TYPES}
          stepContainerTypes={STEP_CONTAINER_TYPES}
          flowNodeLabels={FLOW_NODE_LABELS}
          containerColors={CONTAINER_COLORS}
          colorMeanings={COLOR_MEANINGS}
          renderEdgePath={renderEdgePath}
          setSelectedWorkflowId={setSelectedWorkflowId}
          setWorkflowName={setWorkflowName}
          setWorkflowDescription={setWorkflowDescription}
          workflowName={workflowName}
          workflowDescription={workflowDescription}
          setContainerDraft={setContainerDraft}
          onToggleLeftCollapsed={() => setLeftCollapsed((old) => !old)}
          onToggleRightCollapsed={() => setRightCollapsed((old) => !old)}
          onMobilePanelChange={setMobilePanel}
          onUpsertWorkflow={() => void upsertWorkflow()}
          onRemoveWorkflow={() => void removeWorkflow()}
          onToggleSection={toggleSection}
          onUpsertContainer={() => void upsertContainer()}
          onRemoveContainer={() => void removeContainer()}
          onDeleteConnection={(connectionId) => void deleteConnection(connectionId)}
          onConnectionHoverChange={setHoveredConnectionId}
          onDuplicateContainer={() => void duplicateContainer()}
          onToggleCollapse={toggleCollapse}
          onOpenContainerContextMenu={openContainerContextMenu}
          onOpenConnectionContextMenu={openConnectionContextMenu}
          onStartConnectionDrag={startConnectionDrag}
          onStartNodeDrag={startNodeDrag}
          onNodeClick={handleNodeClick}
          onCreateNodeAtPosition={createNodeAtPosition}
          onAutoArrange={autoArrangeCanvas}
          onUpdateConnectionDrag={updateConnectionDrag}
          onCompleteConnectionDrag={(targetContainerId) => void completeConnectionDrag(targetContainerId)}
          isConnectionTargetValid={isConnectionTargetValid}
          onOpenCreateWorkflowModal={openWorkflowCreateModal}
          onOpenCreatePanelModal={openPanelCreateModal}
          onOpenCreateConnectionModal={openConnectionCreateModal}
          onToggleMiniMap={() => setMiniMapVisible((old) => !old)}
          onMiniMapPan={panCanvasFromMiniMap}
          onStartCanvasPan={startCanvasPan}
          canUndo={undoCount > 0}
          canRedo={redoCount > 0}
          onUndo={() => void undoLastCommand()}
          onRedo={() => void redoLastCommand()}
          onFitToView={fitCanvasToView}
          zoomPercent={zoomPercent}
          onZoomIn={() => setZoomPercent((prev) => Math.min(200, prev + 10))}
          onZoomOut={() => setZoomPercent((prev) => Math.max(40, prev - 10))}
          saveState={saveState}
          lastSavedAt={lastSavedAt}
        />
      )}
      {commandPaletteOpen ? (
        <Dialog title="Command Palette" className="command-palette-modal" onClose={() => setCommandPaletteOpen(false)}>
          <label>
            Search Actions
            <input
              autoFocus
              value={commandQuery}
              placeholder="Create container, run simulation, validation..."
              onChange={(event) => setCommandQuery(event.target.value)}
            />
          </label>
          <ul className="command-list">
            {filteredCommands.map((command) => (
              <li key={command.id}>
                <Button
                  variant="unstyled"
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
        <Dialog title={projectModal.mode === "create" ? "Create Project" : "Edit Project"} className="project-modal" onClose={() => setProjectModal(null)}>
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
              Starter Template
              <select
                value={projectTemplateId}
                onChange={(event) => setProjectTemplateId(event.target.value as StarterTemplateId)}
              >
                {STARTER_TEMPLATES.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name} - {template.description}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setProjectModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void saveProjectModal()}>
              {projectModal.mode === "create" ? "Create" : "Save"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {workflowCreateModal ? (
        <Dialog title="Create Workflow" className="project-modal" onClose={() => setWorkflowCreateModal(null)}>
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
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setWorkflowCreateModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitWorkflowCreateModal()}>
              Create Workflow
            </Button>
          </div>
        </Dialog>
      ) : null}
      {panelCreateModal ? (
        <Dialog title="Create Panel" className="project-modal" onClose={() => setPanelCreateModal(null)}>
          <label>
            Title
            <input
              value={panelCreateModal.title}
              onChange={(event) => setPanelCreateModal((old) => (old ? { ...old, title: event.target.value } : null))}
            />
          </label>
          <label>
            Description
            <textarea
              value={panelCreateModal.description}
              onChange={(event) =>
                setPanelCreateModal((old) => (old ? { ...old, description: event.target.value } : null))
              }
            />
          </label>
          <label>
            Type
            <select
              value={panelCreateModal.containerType}
              onChange={(event) =>
                setPanelCreateModal((old) =>
                  old ? { ...old, containerType: event.target.value as ContainerType } : null,
                )
              }
            >
              {CONTAINER_TYPES.map((typeValue) => (
                <option key={typeValue} value={typeValue}>
                  {FLOW_NODE_LABELS[typeValue]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Color
            <select
              value={panelCreateModal.color}
              onChange={(event) =>
                setPanelCreateModal((old) => (old ? { ...old, color: event.target.value as ContainerColor } : null))
              }
            >
              {CONTAINER_COLORS.map((colorValue) => (
                <option key={colorValue} value={colorValue}>
                  {colorValue} - {COLOR_MEANINGS[colorValue]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Parent Container
            <select
              value={panelCreateModal.parentContainerId ?? ""}
              onChange={(event) =>
                setPanelCreateModal((old) => (old ? { ...old, parentContainerId: event.target.value || null } : null))
              }
            >
              <option value="">None (root)</option>
              {containersInWorkflow.map((container) => (
                <option key={container.id} value={container.id}>
                  {container.title}
                </option>
              ))}
            </select>
          </label>
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setPanelCreateModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitPanelCreateModal()}>
              Create Panel
            </Button>
          </div>
        </Dialog>
      ) : null}
      {mergeNodeModal ? (
        <Dialog
          title={mergeNodeModal.id ? "Edit Merge Node" : "Create Merge Node"}
          className="project-modal"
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
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setMergeNodeModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitMergeNodeModal()}>
              {mergeNodeModal.id ? "Save Merge Node" : "Create Merge Node"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {subflowCallModal ? (
        <Dialog
          title={subflowCallModal.id ? "Edit Subflow Call" : "Create Subflow Call"}
          className="project-modal"
          onClose={() => setSubflowCallModal(null)}
        >
          <label>
            Source Container
            <select
              value={subflowCallModal.sourceContainerId}
              onChange={(event) =>
                setSubflowCallModal((old) => (old ? { ...old, sourceContainerId: event.target.value } : null))
              }
            >
              <option value="">Choose source</option>
              {containersInWorkflow.map((container) => (
                <option key={container.id} value={container.id}>
                  {container.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Target Workflow
            <select
              value={subflowCallModal.targetWorkflowId}
              onChange={(event) =>
                setSubflowCallModal((old) => (old ? { ...old, targetWorkflowId: event.target.value } : null))
              }
            >
              <option value="">Choose target workflow</option>
              {snapshot.workflows
                .filter((workflow) => workflow.id !== selectedWorkflowId)
                .map((workflow) => (
                  <option key={workflow.id} value={workflow.id}>
                    {workflow.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Provided Inputs (comma-separated)
            <input
              value={subflowCallModal.providedInputsText}
              onChange={(event) =>
                setSubflowCallModal((old) => (old ? { ...old, providedInputsText: event.target.value } : null))
              }
            />
          </label>
          <label>
            Expected Outputs (comma-separated)
            <input
              value={subflowCallModal.expectedOutputsText}
              onChange={(event) =>
                setSubflowCallModal((old) => (old ? { ...old, expectedOutputsText: event.target.value } : null))
              }
            />
          </label>
          <label>
            Label (optional)
            <input
              value={subflowCallModal.label}
              onChange={(event) => setSubflowCallModal((old) => (old ? { ...old, label: event.target.value } : null))}
            />
          </label>
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setSubflowCallModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitSubflowCallModal()}>
              {subflowCallModal.id ? "Save Subflow Call" : "Create Subflow Call"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {variableModal ? (
        <Dialog
          title={variableModal.id ? "Edit Variable" : "Create Variable"}
          className="project-modal"
          onClose={() => setVariableModal(null)}
        >
          {!variableModal.id ? (
            <label>
              Scope
              <select
                value={variableModal.scope}
                onChange={(event) =>
                  setVariableModal((old) =>
                    old ? { ...old, scope: event.target.value as VariableScope } : null,
                  )
                }
              >
                <option value="global">Global (project)</option>
                <option value="workflow">Workflow</option>
                <option value="step">Step</option>
                <option value="subflow-call">Subflow call</option>
              </select>
            </label>
          ) : (
            <p className="hint">{`Scope: ${variableModal.scope}`}</p>
          )}
          {variableModal.scope === "step" && !variableModal.id ? (
            <label>
              Step Container
              <select
                value={variableModal.containerId}
                onChange={(event) =>
                  setVariableModal((old) => (old ? { ...old, containerId: event.target.value } : null))
                }
              >
                <option value="">Choose container</option>
                {containersInWorkflow.map((container) => (
                  <option key={container.id} value={container.id}>
                    {container.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {variableModal.scope === "subflow-call" && !variableModal.id ? (
            <label>
              Subflow Call
              <select
                value={variableModal.subflowCallId}
                onChange={(event) =>
                  setVariableModal((old) => (old ? { ...old, subflowCallId: event.target.value } : null))
                }
              >
                <option value="">Choose subflow call</option>
                {subflowCallsInWorkflow.map((subflowCall) => {
                  const sourceTitle =
                    containersInWorkflow.find((container) => container.id === subflowCall.sourceContainerId)?.title ??
                    "Unknown";
                  return (
                    <option key={subflowCall.id} value={subflowCall.id}>
                      {sourceTitle}
                    </option>
                  );
                })}
              </select>
            </label>
          ) : null}
          <label>
            Name
            <input
              value={variableModal.name}
              onChange={(event) => setVariableModal((old) => (old ? { ...old, name: event.target.value } : null))}
            />
          </label>
          <label>
            Type
            <select
              value={variableModal.variableType}
              onChange={(event) =>
                setVariableModal((old) =>
                  old ? { ...old, variableType: event.target.value as VariableType } : null,
                )
              }
            >
              <option value="string">string</option>
              <option value="number">number</option>
              <option value="boolean">boolean</option>
            </select>
          </label>
          <label>
            Default Value
            <input
              value={variableModal.defaultValue}
              onChange={(event) =>
                setVariableModal((old) => (old ? { ...old, defaultValue: event.target.value } : null))
              }
            />
          </label>
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setVariableModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitVariableModal()}>
              {variableModal.id ? "Save Variable" : "Create Variable"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {mappingModal ? (
        <Dialog
          title={mappingModal.id ? "Edit Parameter Mapping" : "Create Parameter Mapping"}
          className="project-modal"
          onClose={() => setMappingModal(null)}
        >
          <p className="hint">
            {mappingModal.targetType === "container"
              ? "Maps a context key to an expression when this step runs."
              : "Maps context keys before entering the subflow target."}
          </p>
          <label>
            Context Key
            <input
              value={mappingModal.mapKey}
              onChange={(event) => setMappingModal((old) => (old ? { ...old, mapKey: event.target.value } : null))}
            />
          </label>
          <label>
            Expression
            <input
              value={mappingModal.mapValue}
              onChange={(event) => setMappingModal((old) => (old ? { ...old, mapValue: event.target.value } : null))}
              placeholder="42, 'ok', status == 'ok', or retry_count"
            />
          </label>
          {visibleVariableNames.length > 0 ? (
            <p className="hint">{`Visible variables: ${visibleVariableNames.join(", ")}`}</p>
          ) : null}
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setMappingModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitMappingModal()}>
              {mappingModal.id ? "Save Mapping" : "Create Mapping"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {testScenarioModal ? (
        <Dialog
          title={testScenarioModal.id ? "Edit Test Scenario" : "Create Test Scenario"}
          className="project-modal"
          onClose={() => setTestScenarioModal(null)}
        >
          <label>
            Name
            <input
              value={testScenarioModal.name}
              onChange={(event) => setTestScenarioModal((old) => (old ? { ...old, name: event.target.value } : null))}
            />
          </label>
          <label>
            Description
            <textarea
              value={testScenarioModal.description}
              onChange={(event) =>
                setTestScenarioModal((old) => (old ? { ...old, description: event.target.value } : null))
              }
            />
          </label>
          <label>
            Branch Policy
            <select
              value={testScenarioModal.decisionPolicy}
              onChange={(event) =>
                setTestScenarioModal((old) =>
                  old ? { ...old, decisionPolicy: event.target.value as SimulationDecisionPolicy } : null,
                )
              }
            >
              <option value="first">First path</option>
              <option value="last">Last path</option>
            </select>
          </label>
          <label>
            Max Steps
            <input
              type="number"
              min={1}
              max={5000}
              value={testScenarioModal.maxSteps}
              onChange={(event) =>
                setTestScenarioModal((old) =>
                  old ? { ...old, maxSteps: Math.max(1, Math.min(5000, Number(event.target.value) || 1)) } : null,
                )
              }
            />
          </label>
          <label>
            Input Payload (JSON)
            <textarea
              value={testScenarioModal.inputPayloadText}
              onChange={(event) =>
                setTestScenarioModal((old) => (old ? { ...old, inputPayloadText: event.target.value } : null))
              }
            />
          </label>
          <label>
            Assertions (JSON)
            <textarea
              value={testScenarioModal.assertionsText}
              onChange={(event) =>
                setTestScenarioModal((old) => (old ? { ...old, assertionsText: event.target.value } : null))
              }
            />
          </label>
          <p className="hint">
            Assertion types: no_validation_errors, validation_error, validation_warning, validation_finding,
            visited_container, visited_connection, terminal_container, context_equals. context_equals requires
            expectedValue; use null explicitly when null is expected.
          </p>
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setTestScenarioModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitTestScenarioModal()}>
              {testScenarioModal.id ? "Save Scenario" : "Create Scenario"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {commentModal ? (
        <Dialog
          title={commentModal.id ? "Edit Comment" : "Add Comment"}
          className="project-modal"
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
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setCommentModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitCommentModal()}>
              {commentModal.id ? "Save Comment" : "Add Comment"}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {showShortcutHelp ? (
        <Dialog title="Keyboard Shortcuts" className="shortcuts-modal" onClose={() => setShowShortcutHelp(false)}>
          <ul className="inline-list shortcuts-list">
            <li><span>Ctrl+Z</span><span>Undo</span></li>
            <li><span>Ctrl+Shift+Z / Ctrl+Y</span><span>Redo</span></li>
            <li><span>Ctrl+K</span><span>Open command palette</span></li>
            <li><span>Ctrl+S</span><span>Sync state</span></li>
            <li><span>N</span><span>New panel (container) modal</span></li>
            <li><span>C</span><span>New connection modal</span></li>
            <li><span>W</span><span>New workflow modal</span></li>
            <li><span>M</span><span>Toggle mini-map</span></li>
            <li><span>Arrow keys</span><span>Navigate containers</span></li>
            <li><span>Delete</span><span>Delete selected container</span></li>
            <li><span>Right-click node/edge</span><span>Open context actions</span></li>
            <li><span>Shift+/</span><span>Open this shortcuts help</span></li>
          </ul>
          <div className="actions no-margin">
            <Button variant="secondary" onClick={() => setShowShortcutHelp(false)}>
              Close
            </Button>
          </div>
        </Dialog>
      ) : null}
      {deleteDialog ? (
        <Dialog title={`Delete ${deleteDialog.kind}: ${deleteDialog.name}`} className="delete-modal" onClose={closeDeleteDialog}>
          <p className="hint delete-hint">{`Type ${deleteDialog.challenge.challengeCode} to confirm.`}</p>
          <p className="hint delete-hint">{`Code expires in ${deleteDialog.challenge.expiresInSeconds} seconds.`}</p>
          {deleteDialog.impactLines.length > 0 ? (
            <ul className="inline-list">
              {deleteDialog.impactLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {deleteDialog.error ? <p className="notice error">{deleteDialog.error}</p> : null}
          <label>
            Confirmation code
            <input
              value={deleteDialog.inputCode}
              onChange={(event) =>
                setDeleteDialog((old) => (old ? { ...old, inputCode: event.target.value, error: null } : null))
              }
            />
          </label>
          <div className="actions no-margin">
            <Button variant="secondary" onClick={closeDeleteDialog}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deleteDialog.inputCode.trim() !== deleteDialog.challenge.challengeCode}
              onClick={() => void confirmDeleteDialog()}
            >
              Confirm Delete
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
