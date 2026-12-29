import { invoke } from "@tauri-apps/api/core";
import type {
  AppStateSnapshot,
  CommentInput,
  CommentUpdateInput,
  ContainerTemplate,
  ContainerTemplateInput,
  ConnectionInput,
  ConnectionUpdateInput,
  ContainerInput,
  ContainerUpdateInput,
  DeleteChallengeResponse,
  FlowConnection,
  FlowContainer,
  ImportWorkflowResult,
  MapFile,
  InsertContainerTemplateInput,
  MergeNode,
  MergeNodeInput,
  MergeNodeUpdateInput,
  FlowComment,
  Project,
  ReuseWorkflowInput,
  Workflow,
} from "../types";

export const api = {
  getAppState: () => invoke<AppStateSnapshot>("get_app_state"),

  createProject: (name: string, description?: string) =>
    invoke<Project>("create_project", { name, description }),
  updateProject: (id: string, name: string, description?: string) =>
    invoke<Project>("update_project", { id, name, description }),
  prepareDeleteProject: (id: string) =>
    invoke<DeleteChallengeResponse>("prepare_delete_project", { id }),
  deleteProject: (id: string, token: string, code: string) =>
    invoke<void>("delete_project", { id, token, code }),

  createWorkflow: (projectId: string, name: string, description?: string) =>
    invoke<Workflow>("create_workflow", { projectId, name, description }),
  updateWorkflow: (id: string, name: string, description?: string) =>
    invoke<Workflow>("update_workflow", { id, name, description }),
  prepareDeleteWorkflow: (id: string) =>
    invoke<DeleteChallengeResponse>("prepare_delete_workflow", { id }),
  deleteWorkflow: (id: string, token: string, code: string) =>
    invoke<void>("delete_workflow", { id, token, code }),

  createContainer: (input: ContainerInput) => invoke<FlowContainer>("create_container", { input }),
  updateContainer: (input: ContainerUpdateInput) => invoke<FlowContainer>("update_container", { input }),
  setContainerPosition: (id: string, x: number, y: number) =>
    invoke<FlowContainer>("set_container_position", { id, x, y }),
  deleteContainer: (id: string) => invoke<void>("delete_container", { id }),

  createConnection: (input: ConnectionInput) => invoke<FlowConnection>("create_connection", { input }),
  updateConnection: (input: ConnectionUpdateInput) => invoke<FlowConnection>("update_connection", { input }),
  deleteConnection: (id: string) => invoke<void>("delete_connection", { id }),
  createMergeNode: (input: MergeNodeInput) => invoke<MergeNode>("create_merge_node", { input }),
  updateMergeNode: (input: MergeNodeUpdateInput) => invoke<MergeNode>("update_merge_node", { input }),
  deleteMergeNode: (id: string) => invoke<void>("delete_merge_node", { id }),
  createComment: (input: CommentInput) => invoke<FlowComment>("create_comment", { input }),
  updateComment: (input: CommentUpdateInput) => invoke<FlowComment>("update_comment", { input }),
  deleteComment: (id: string) => invoke<void>("delete_comment", { id }),

  saveContainerTemplate: (input: ContainerTemplateInput) =>
    invoke<ContainerTemplate>("save_container_template", { input }),
  insertContainerTemplate: (input: InsertContainerTemplateInput) =>
    invoke<FlowContainer>("insert_container_template", { input }),
  deleteContainerTemplate: (id: string) => invoke<void>("delete_container_template", { id }),

  exportWorkflowJson: (workflowId: string) =>
    invoke<string>("export_workflow_json", { workflowId }),
  importWorkflowJson: (projectId: string, text: string, replaceWorkflowId: string | null = null) =>
    invoke<ImportWorkflowResult>("import_workflow_json", { projectId, text, replaceWorkflowId }),
  /** Gives nothing when the file is still the version with the known stamp. */
  readMapFile: (path: string, knownStamp: string | null = null) =>
    invoke<MapFile | null>("read_map_file", { path, knownStamp }),
  /** Gives the new stamp, or nothing when the file has changed since the known stamp. */
  writeMapFile: (path: string, text: string, knownStamp: string | null = null) =>
    invoke<string | null>("write_map_file", { path, text, knownStamp }),
  /** Asks the user for an existing file, or for a new one when a name is given. */
  chooseMapFile: (newFileName: string | null = null) => invoke<string | null>("choose_map_file", { newFileName }),
  setWorkflowFile: (workflowId: string, path: string | null, synced = "") =>
    invoke<void>("set_workflow_file", { workflowId, path, synced }),
  reuseWorkflow: (input: ReuseWorkflowInput) =>
    invoke<Workflow>("reuse_workflow", { input }),
};
