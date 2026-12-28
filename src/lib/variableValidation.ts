import type {
  FlowConnection,
  ParameterMapping,
  SubflowCall,
  WorkflowValidationFinding,
  WorkflowVariable,
} from "../types";
import { extractExpressionVariableNames, validateExpressionSyntax } from "./expressions";
import { listVisibleVariableNames } from "./variables";

function listVisibleNamesForMappingTarget(
  variables: WorkflowVariable[],
  projectId: string,
  workflowId: string,
  mapping: ParameterMapping,
  subflowCalls: SubflowCall[],
): string[] {
  if (mapping.targetType === "container") {
    return listVisibleVariableNames(variables, projectId, workflowId, mapping.targetId);
  }
  const subflowCall = subflowCalls.find((call) => call.id === mapping.targetId);
  const sourceContainerId = subflowCall?.sourceContainerId ?? null;
  return listVisibleVariableNames(variables, projectId, workflowId, sourceContainerId, mapping.targetId);
}

export function buildVariableValidationFindings(
  workflowId: string,
  projectId: string,
  variables: WorkflowVariable[],
  parameterMappings: ParameterMapping[],
  connections: FlowConnection[],
  subflowCalls: SubflowCall[],
): WorkflowValidationFinding[] {
  const findings: WorkflowValidationFinding[] = [];
  const workflowVariables = variables.filter(
    (v) =>
      v.scope === "global" && v.projectId === projectId ||
      v.scope === "workflow" && v.workflowId === workflowId ||
      v.scope === "step" && v.workflowId === workflowId,
  );
  const workflowSubflowCalls = subflowCalls.filter((call) => call.workflowId === workflowId);

  const pushFinding = (
    code: string,
    severity: WorkflowValidationFinding["severity"],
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

  const scopeBuckets = new Map<string, WorkflowVariable[]>();
  for (const variable of workflowVariables) {
    const bucketKey = `${variable.scope}:${variable.projectId ?? ""}:${variable.workflowId ?? ""}:${variable.containerId ?? ""}:${variable.subflowCallId ?? ""}`;
    const list = scopeBuckets.get(bucketKey) ?? [];
    list.push(variable);
    scopeBuckets.set(bucketKey, list);
  }
  for (const list of scopeBuckets.values()) {
    const seen = new Set<string>();
    for (const variable of list) {
      if (seen.has(variable.name)) {
        pushFinding(
          "DUPLICATE_VARIABLE_NAME",
          "error",
          `Duplicate variable name '${variable.name}' in the same scope.`,
          "variable",
          variable.id,
        );
      }
      seen.add(variable.name);
    }
  }

  for (const variable of workflowVariables) {
    if (variable.variableType === "number" && variable.defaultValue.trim() && Number.isNaN(Number(variable.defaultValue))) {
      pushFinding(
        "VARIABLE_TYPE_MISMATCH",
        "error",
        `Variable '${variable.name}' default is not a valid number.`,
        "variable",
        variable.id,
      );
    }
    if (variable.variableType === "boolean") {
      const lowered = variable.defaultValue.trim().toLowerCase();
      if (
        variable.defaultValue.trim() &&
        lowered !== "true" &&
        lowered !== "false" &&
        lowered !== "1" &&
        lowered !== "0"
      ) {
        pushFinding(
          "VARIABLE_TYPE_MISMATCH",
          "error",
          `Variable '${variable.name}' default must be true/false.`,
          "variable",
          variable.id,
        );
      }
    }
  }

  for (const connection of connections) {
    if (!connection.label?.trim()) {
      continue;
    }
    const syntax = validateExpressionSyntax(connection.label);
    if (!syntax.valid) {
      pushFinding(
        "INVALID_EXPRESSION",
        "error",
        `Connection condition is invalid: ${syntax.error ?? "syntax error"}`,
        "connection",
        connection.id,
      );
      continue;
    }
    const visibleNames = listVisibleVariableNames(
      variables,
      projectId,
      workflowId,
      connection.fromContainerId,
    );
    for (const name of extractExpressionVariableNames(connection.label)) {
      if (!visibleNames.includes(name)) {
        pushFinding(
          "UNRESOLVED_VARIABLE",
          "error",
          `Connection condition references undefined variable '${name}'.`,
          "connection",
          connection.id,
        );
      }
    }
  }

  const workflowMappings = parameterMappings.filter((mapping) => mapping.workflowId === workflowId);
  for (const mapping of workflowMappings) {
    const syntax = validateExpressionSyntax(mapping.mapValue, { allowLiteral: true });
    if (!syntax.valid) {
      pushFinding(
        "INVALID_EXPRESSION",
        "error",
        `Parameter mapping expression is invalid: ${syntax.error ?? "syntax error"}`,
        "parameterMapping",
        mapping.id,
      );
      continue;
    }
    const visibleNames = listVisibleNamesForMappingTarget(
      variables,
      projectId,
      workflowId,
      mapping,
      workflowSubflowCalls,
    );
    for (const name of extractExpressionVariableNames(mapping.mapValue)) {
      if (!visibleNames.includes(name)) {
        pushFinding(
          "UNRESOLVED_VARIABLE",
          "error",
          `Parameter mapping references undefined variable '${name}'.`,
          "parameterMapping",
          mapping.id,
        );
      }
    }
  }

  return findings;
}
