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
  InsertContainerTemplateInput,
  MergeNode,
  MergeNodeInput,
  MergeNodeUpdateInput,
  FlowComment,
  Project,
  ReuseWorkflowInput,
  SubflowCall,
  SubflowCallInput,
  SubflowCallUpdateInput,
  ParameterMapping,
  ParameterMappingInput,
  ParameterMappingUpdateInput,
  WorkflowVariable,
  WorkflowVariableInput,
  WorkflowVariableUpdateInput,
  Workflow,
  WorkflowContract,
  WorkflowContractInput,
  WorkflowTestScenario,
  WorkflowTestScenarioInput,
  WorkflowTestScenarioUpdateInput,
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
  upsertWorkflowContract: (input: WorkflowContractInput) =>
    invoke<WorkflowContract>("upsert_workflow_contract", { input }),
  deleteWorkflowContract: (workflowId: string) => invoke<void>("delete_workflow_contract", { workflowId }),
  createSubflowCall: (input: SubflowCallInput) => invoke<SubflowCall>("create_subflow_call", { input }),
  updateSubflowCall: (input: SubflowCallUpdateInput) => invoke<SubflowCall>("update_subflow_call", { input }),
  deleteSubflowCall: (id: string) => invoke<void>("delete_subflow_call", { id }),
  createWorkflowVariable: (input: WorkflowVariableInput) =>
    invoke<WorkflowVariable>("create_workflow_variable", { input }),
  updateWorkflowVariable: (input: WorkflowVariableUpdateInput) =>
    invoke<WorkflowVariable>("update_workflow_variable", { input }),
  deleteWorkflowVariable: (id: string) => invoke<void>("delete_workflow_variable", { id }),
  createParameterMapping: (input: ParameterMappingInput) =>
    invoke<ParameterMapping>("create_parameter_mapping", { input }),
  updateParameterMapping: (input: ParameterMappingUpdateInput) =>
    invoke<ParameterMapping>("update_parameter_mapping", { input }),
  deleteParameterMapping: (id: string) => invoke<void>("delete_parameter_mapping", { id }),
  createTestScenario: (input: WorkflowTestScenarioInput) =>
    invoke<WorkflowTestScenario>("create_test_scenario", { input }),
  updateTestScenario: (input: WorkflowTestScenarioUpdateInput) =>
    invoke<WorkflowTestScenario>("update_test_scenario", { input }),
  deleteTestScenario: (id: string) => invoke<void>("delete_test_scenario", { id }),

  saveContainerTemplate: (input: ContainerTemplateInput) =>
    invoke<ContainerTemplate>("save_container_template", { input }),
  insertContainerTemplate: (input: InsertContainerTemplateInput) =>
    invoke<FlowContainer>("insert_container_template", { input }),
  deleteContainerTemplate: (id: string) => invoke<void>("delete_container_template", { id }),

  exportWorkflowJson: (workflowId: string) =>
    invoke<string>("export_workflow_json", { workflowId }),
  importWorkflowJson: (projectId: string, text: string) =>
    invoke<ImportWorkflowResult>("import_workflow_json", { projectId, text }),
  reuseWorkflow: (input: ReuseWorkflowInput) =>
    invoke<Workflow>("reuse_workflow", { input }),
};
