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
  | "end"
  | "ai";
export type ContainerColor = "blue" | "green" | "yellow" | "purple" | "red" | "orange" | "gray";
export type ControlFlowType = "THEN" | "AND" | "OR" | "XOR" | "LOOP" | "ERROR";
export type MergeLogicType = "AND" | "OR" | "XOR";
export type CommentTargetType = "container" | "connection";
export type CommentStatus = "open" | "resolved";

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

/** The JSON file a map is linked to, and what both said when they last agreed. */
export interface WorkflowFile {
  workflowId: string;
  path: string;
  synced: string;
}

export interface MapFile {
  text: string;
  /** Changes whenever the file is written. */
  stamp: string;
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
  workflowFiles: WorkflowFile[];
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
