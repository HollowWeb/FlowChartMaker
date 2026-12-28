import type { ParameterMapping, WorkflowVariable } from "../types";
import { coerceVariableValue } from "./expressions";

export function buildDefaultVariableContext(
  variables: WorkflowVariable[],
  projectId: string,
  workflowId: string,
  containerId?: string | null,
  subflowCallId?: string | null,
): Record<string, unknown> {
  const context: Record<string, unknown> = {};
  const globalVars = variables.filter((v) => v.scope === "global" && v.projectId === projectId);
  const workflowVars = variables.filter((v) => v.scope === "workflow" && v.workflowId === workflowId);
  const stepVars = containerId
    ? variables.filter((v) => v.scope === "step" && v.containerId === containerId)
    : [];
  const subflowVars = subflowCallId
    ? variables.filter((v) => v.scope === "subflow-call" && v.subflowCallId === subflowCallId)
    : [];

  for (const variable of [...globalVars, ...workflowVars, ...stepVars, ...subflowVars]) {
    context[variable.name] = coerceVariableValue(variable.variableType, variable.defaultValue);
  }
  return context;
}

export function listVisibleVariableNames(
  variables: WorkflowVariable[],
  projectId: string,
  workflowId: string,
  containerId?: string | null,
  subflowCallId?: string | null,
): string[] {
  const names = new Set<string>();
  for (const variable of variables) {
    if (variable.scope === "global" && variable.projectId === projectId) {
      names.add(variable.name);
    } else if (variable.scope === "workflow" && variable.workflowId === workflowId) {
      names.add(variable.name);
    } else if (variable.scope === "step" && variable.containerId === containerId) {
      names.add(variable.name);
    } else if (variable.scope === "subflow-call" && variable.subflowCallId === subflowCallId) {
      names.add(variable.name);
    }
  }
  return Array.from(names).sort();
}

export function getParameterMappingsForTarget(
  mappings: ParameterMapping[],
  targetType: ParameterMapping["targetType"],
  targetId: string,
): ParameterMapping[] {
  return mappings.filter((mapping) => mapping.targetType === targetType && mapping.targetId === targetId);
}
