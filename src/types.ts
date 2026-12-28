export type ContainerType =
  | "step"
  | "decision"
  | "group"
  | "input"
  | "output"
  | "external"
  | "split"
  | "combine"
  | "if_else"
  | "multi_split"
  | "end";
export type ContainerColor = "blue" | "green" | "yellow" | "purple" | "red" | "orange" | "gray";
export type ControlFlowType = "THEN" | "AND" | "OR" | "XOR" | "LOOP" | "ERROR";
export type MergeLogicType = "AND" | "OR" | "XOR";
export type ValidationSeverity = "info" | "warning" | "error";
export type ValidationTargetType =
  | "workflow"
  | "container"
  | "connection"
  | "mergeNode"
  | "subflowCall"
  | "variable"
  | "parameterMapping";
export type CommentTargetType = "container" | "connection";
export type CommentStatus = "open" | "resolved";
export type SimulationDecisionPolicy = "first" | "last";
export type VariableScope = "global" | "workflow" | "step" | "subflow-call";
export type VariableType = "string" | "number" | "boolean";
export type ParameterMappingTargetType = "container" | "subflow_call";
export type SimulationEventKind = "step" | "branch" | "merge" | "halt";
export type TestScenarioAssertionType =
  | "visited_container"
  | "visited_connection"
  | "terminal_container"
  | "context_equals"
  | "no_validation_errors"
  | "validation_error"
  | "validation_warning"
  | "validation_finding";

export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Workflow {
  id: string;
  projectId: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowContract {
  workflowId: string;
  inputs: string[];
  outputs: string[];
  updatedAt: string;
}

export interface FlowContainer {
  id: string;
  workflowId: string;
  parentContainerId: string | null;
  title: string;
  description: string;
  containerType: ContainerType;
  color: ContainerColor;
  positionIndex: number;
  metadata: Record<string, unknown>;
  x: number | null;
  y: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface FlowConnection {
  id: string;
  workflowId: string;
  fromContainerId: string;
  toContainerId: string;
  controlFlowType: ControlFlowType;
  label: string | null;
}

export interface MergeNode {
  id: string;
  workflowId: string;
  targetContainerId: string;
  mergeLogicType: MergeLogicType;
  label: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FlowComment {
  id: string;
  workflowId: string;
  targetType: CommentTargetType;
  targetId: string;
  author: string;
  source: string;
  body: string;
  status: CommentStatus;
  parentCommentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubflowCall {
  id: string;
  workflowId: string;
  sourceContainerId: string;
  targetWorkflowId: string;
  providedInputs: string[];
  expectedOutputs: string[];
  label: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowVariable {
  id: string;
  projectId: string | null;
  workflowId: string | null;
  containerId: string | null;
  subflowCallId: string | null;
  scope: VariableScope;
  name: string;
  variableType: VariableType;
  defaultValue: string;
  createdAt: string;
  updatedAt: string;
}

export interface ParameterMapping {
  id: string;
  workflowId: string;
  targetType: ParameterMappingTargetType;
  targetId: string;
  mapKey: string;
  mapValue: string;
  createdAt: string;
  updatedAt: string;
}

export interface TestScenarioAssertion {
  id: string;
  assertionType: TestScenarioAssertionType;
  targetId?: string | null;
  contextKey?: string | null;
  expectedValue?: unknown;
  validationSeverity?: ValidationSeverity | null;
  validationCode?: string | null;
  message?: string | null;
}

export interface WorkflowTestScenario {
  id: string;
  workflowId: string;
  name: string;
  description: string;
  inputPayload: Record<string, unknown>;
  decisionPolicy: SimulationDecisionPolicy;
  maxSteps: number;
  assertions: TestScenarioAssertion[];
  createdAt: string;
  updatedAt: string;
}

export interface ImportSource {
  id: string;
  sourceProjectId: string;
  targetProjectId: string;
  importedAt: string;
  notes: string | null;
}

export interface ContainerTemplate {
  id: string;
  name: string;
  title: string;
  description: string;
  containerType: ContainerType;
  color: ContainerColor;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AppStateSnapshot {
  projects: Project[];
  workflows: Workflow[];
  containers: FlowContainer[];
  connections: FlowConnection[];
  importSources: ImportSource[];
  containerTemplates: ContainerTemplate[];
  mergeNodes: MergeNode[];
  comments: FlowComment[];
  workflowContracts: WorkflowContract[];
  subflowCalls: SubflowCall[];
  workflowVariables: WorkflowVariable[];
  parameterMappings: ParameterMapping[];
  testScenarios: WorkflowTestScenario[];
}

export interface ContainerInput {
  workflowId: string;
  parentContainerId: string | null;
  title: string;
  description?: string;
  containerType: ContainerType;
  color: ContainerColor;
  positionIndex?: number;
  metadata?: Record<string, unknown>;
  x?: number | null;
  y?: number | null;
}

export interface ContainerUpdateInput {
  id: string;
  parentContainerId: string | null;
  title: string;
  description?: string;
  containerType: ContainerType;
  color: ContainerColor;
  positionIndex: number;
  metadata?: Record<string, unknown>;
  x?: number | null;
  y?: number | null;
}

export interface ConnectionInput {
  workflowId: string;
  fromContainerId: string;
  toContainerId: string;
  controlFlowType: ControlFlowType;
  label?: string;
}

export interface ConnectionUpdateInput {
  id: string;
  fromContainerId: string;
  toContainerId: string;
  controlFlowType: ControlFlowType;
  label?: string;
}

export interface MergeNodeInput {
  workflowId: string;
  targetContainerId: string;
  mergeLogicType: MergeLogicType;
  label?: string;
}

export interface MergeNodeUpdateInput {
  id: string;
  targetContainerId: string;
  mergeLogicType: MergeLogicType;
  label?: string;
}

export interface CommentInput {
  workflowId: string;
  targetType: CommentTargetType;
  targetId: string;
  author?: string;
  source?: string;
  body: string;
  status?: CommentStatus;
  parentCommentId?: string | null;
}

export interface CommentUpdateInput {
  id: string;
  author?: string;
  source?: string;
  body: string;
  status: CommentStatus;
}

export interface ImportWorkflowResult {
  workflow: Workflow;
  importedContainerCount: number;
  importedConnectionCount: number;
}

export interface DeleteChallengeResponse {
  token: string;
  challengeCode: string;
  expiresInSeconds: number;
  affectedWorkflowCount?: number | null;
  affectedContainerCount?: number | null;
  affectedConnectionCount?: number | null;
}

export interface ReuseWorkflowInput {
  sourceProjectId: string;
  sourceWorkflowId: string;
  targetProjectId: string;
  newWorkflowName?: string;
  notes?: string;
}

export interface ContainerTemplateInput {
  name: string;
  title: string;
  description?: string;
  containerType: ContainerType;
  color: ContainerColor;
  metadata?: Record<string, unknown>;
}

export interface InsertContainerTemplateInput {
  workflowId: string;
  templateId: string;
  parentContainerId?: string | null;
}

export interface WorkflowValidationFinding {
  id: string;
  code: string;
  severity: ValidationSeverity;
  message: string;
  targetType: ValidationTargetType;
  targetId?: string;
}

export interface WorkflowContractInput {
  workflowId: string;
  inputs: string[];
  outputs: string[];
}

export interface SubflowCallInput {
  workflowId: string;
  sourceContainerId: string;
  targetWorkflowId: string;
  providedInputs: string[];
  expectedOutputs: string[];
  label?: string;
}

export interface SubflowCallUpdateInput {
  id: string;
  sourceContainerId: string;
  targetWorkflowId: string;
  providedInputs: string[];
  expectedOutputs: string[];
  label?: string;
}

export interface WorkflowVariableInput {
  projectId?: string | null;
  workflowId?: string | null;
  containerId?: string | null;
  subflowCallId?: string | null;
  scope: VariableScope;
  name: string;
  variableType: VariableType;
  defaultValue?: string;
}

export interface WorkflowVariableUpdateInput {
  id: string;
  name: string;
  variableType: VariableType;
  defaultValue?: string;
}

export interface ParameterMappingInput {
  workflowId: string;
  targetType: ParameterMappingTargetType;
  targetId: string;
  mapKey: string;
  mapValue: string;
}

export interface ParameterMappingUpdateInput {
  id: string;
  mapKey: string;
  mapValue: string;
}

export interface WorkflowTestScenarioInput {
  workflowId: string;
  name: string;
  description?: string;
  inputPayload?: Record<string, unknown>;
  decisionPolicy?: SimulationDecisionPolicy;
  maxSteps?: number;
  assertions?: TestScenarioAssertion[];
}

export interface WorkflowTestScenarioUpdateInput {
  id: string;
  name: string;
  description?: string;
  inputPayload?: Record<string, unknown>;
  decisionPolicy?: SimulationDecisionPolicy;
  maxSteps?: number;
  assertions?: TestScenarioAssertion[];
}

export interface SimulationEvent {
  id: string;
  step: number;
  kind: SimulationEventKind;
  containerId?: string;
  connectionId?: string;
  message: string;
  reason?: string;
  timestamp: string;
}
