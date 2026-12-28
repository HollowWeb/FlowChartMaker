import type {
  AppStateSnapshot,
  ControlFlowType,
  FlowConnection,
  FlowContainer,
  ParameterMapping,
  SimulationDecisionPolicy,
  SimulationEvent,
  TestScenarioAssertion,
  WorkflowValidationFinding,
  WorkflowTestScenario,
} from "../types";
import { evaluateExpression } from "./expressions";
import { buildDefaultVariableContext, getParameterMappingsForTarget } from "./variables";

export interface ScenarioAssertionResult {
  assertion: TestScenarioAssertion;
  passed: boolean;
  message: string;
  targetId?: string | null;
}

export interface ScenarioRunResult {
  scenarioId: string;
  scenarioName: string;
  passed: boolean;
  stepCount: number;
  visitedContainerIds: string[];
  visitedConnectionIds: string[];
  terminalContainerIds: string[];
  finalContext: Record<string, unknown>;
  events: SimulationEvent[];
  assertionResults: ScenarioAssertionResult[];
  diagnostics: string[];
}

interface ScenarioFrame {
  callerContainerId: string;
  expectedOutputs: string[];
}

const branchTypes: ControlFlowType[] = ["THEN", "XOR", "OR", "AND", "LOOP"];

function compareExpected(actual: unknown, expected: unknown): boolean {
  if (typeof actual === "number" && typeof expected === "number") {
    return actual === expected;
  }
  return JSON.stringify(actual) === JSON.stringify(expected) || String(actual ?? "") === String(expected ?? "");
}

function hasOwnExpectedValue(assertion: TestScenarioAssertion): boolean {
  return Object.prototype.hasOwnProperty.call(assertion, "expectedValue");
}

function matchingValidationFindings(
  assertion: TestScenarioAssertion,
  validationFindings: WorkflowValidationFinding[],
  forcedSeverity?: WorkflowValidationFinding["severity"],
): WorkflowValidationFinding[] {
  return validationFindings.filter((finding) => {
    if (forcedSeverity && finding.severity !== forcedSeverity) {
      return false;
    }
    if (assertion.validationSeverity && finding.severity !== assertion.validationSeverity) {
      return false;
    }
    if (assertion.validationCode && finding.code !== assertion.validationCode) {
      return false;
    }
    if (assertion.targetId && finding.targetId !== assertion.targetId) {
      return false;
    }
    return true;
  });
}

function workflowProjectId(snapshot: AppStateSnapshot, workflowId: string): string {
  return snapshot.workflows.find((workflow) => workflow.id === workflowId)?.projectId ?? "";
}

function applyMappings(
  mappings: ParameterMapping[],
  targetType: ParameterMapping["targetType"],
  targetId: string,
  context: Record<string, unknown>,
) {
  for (const mapping of getParameterMappingsForTarget(mappings, targetType, targetId)) {
    const evaluated = evaluateExpression(mapping.mapValue, context);
    context[mapping.mapKey] = evaluated.value ?? evaluated.passed;
  }
}

function mergeDefaults(
  snapshot: AppStateSnapshot,
  workflowId: string,
  context: Record<string, unknown>,
  containerId?: string | null,
  subflowCallId?: string | null,
) {
  const defaults = buildDefaultVariableContext(
    snapshot.workflowVariables,
    workflowProjectId(snapshot, workflowId),
    workflowId,
    containerId,
    subflowCallId,
  );
  for (const [key, value] of Object.entries(defaults)) {
    if (context[key] === undefined) {
      context[key] = value;
    }
  }
}

function makeEvent(
  events: SimulationEvent[],
  step: number,
  event: Omit<SimulationEvent, "id" | "timestamp" | "step">,
): SimulationEvent {
  const next: SimulationEvent = {
    ...event,
    step,
    id: `${step}-${events.length}`,
    timestamp: String(step),
  };
  events.push(next);
  return next;
}

function selectBranches(
  container: FlowContainer,
  outgoing: FlowConnection[],
  context: Record<string, unknown>,
  decisionPolicy: SimulationDecisionPolicy,
): { selected: FlowConnection[]; reason: string; requirePassingCondition: boolean } {
  const selectByPolicy = (connections: FlowConnection[]) =>
    decisionPolicy === "last" ? connections[connections.length - 1] : connections[0];
  const byType = (type: ControlFlowType) => outgoing.filter((connection) => connection.controlFlowType === type);
  const thenLinks = byType("THEN");
  const xorLinks = byType("XOR");
  const orLinks = byType("OR");
  const andLinks = byType("AND");
  const loopLinks = byType("LOOP");
  const fallbackLinks = outgoing.filter((connection) => !branchTypes.includes(connection.controlFlowType));

  if (container.containerType === "decision" && xorLinks.length > 0) {
    const passing = xorLinks.filter((connection) => evaluateExpression(connection.label ?? "", context).passed);
    return passing.length > 0
      ? { selected: [selectByPolicy(passing)], reason: "decision XOR condition match", requirePassingCondition: true }
      : { selected: xorLinks.length > 0 ? [selectByPolicy(xorLinks)] : [], reason: "decision XOR fallback", requirePassingCondition: false };
  }
  if (andLinks.length > 0) {
    const passing = andLinks.filter((connection) => evaluateExpression(connection.label ?? "", context).passed);
    return passing.length > 0
      ? { selected: passing, reason: "AND fan-out", requirePassingCondition: true }
      : { selected: andLinks, reason: "AND fan-out (no explicit condition match)", requirePassingCondition: false };
  }
  if (orLinks.length > 0) {
    const passing = orLinks.filter((connection) => evaluateExpression(connection.label ?? "", context).passed);
    return passing.length > 0
      ? { selected: passing, reason: "OR branch set", requirePassingCondition: true }
      : { selected: [selectByPolicy(orLinks)], reason: "OR fallback by policy", requirePassingCondition: false };
  }
  if (xorLinks.length > 0) {
    return { selected: [selectByPolicy(xorLinks)], reason: "XOR by policy", requirePassingCondition: false };
  }
  if (thenLinks.length > 0) {
    return { selected: [selectByPolicy(thenLinks)], reason: "THEN path", requirePassingCondition: false };
  }
  if (loopLinks.length > 0) {
    return { selected: [selectByPolicy(loopLinks)], reason: "LOOP path", requirePassingCondition: false };
  }
  if (fallbackLinks.length > 0) {
    return { selected: [selectByPolicy(fallbackLinks)], reason: "fallback control flow", requirePassingCondition: false };
  }
  return { selected: [], reason: "terminal path reached", requirePassingCondition: false };
}

function resolveBranches(
  containerId: string,
  containerById: Map<string, FlowContainer>,
  outgoingByContainer: Map<string, FlowConnection[]>,
  context: Record<string, unknown>,
  decisionPolicy: SimulationDecisionPolicy,
  events: SimulationEvent[],
  step: number,
): { nextIds: string[]; connectionIds: string[] } {
  const container = containerById.get(containerId);
  const outgoing = outgoingByContainer.get(containerId) ?? [];
  if (!container || outgoing.length === 0) {
    return { nextIds: [], connectionIds: [] };
  }
  const { selected, reason, requirePassingCondition } = selectBranches(container, outgoing, context, decisionPolicy);
  const nextIds: string[] = [];
  const connectionIds: string[] = [];
  for (const connection of selected) {
    const condition = evaluateExpression(connection.label ?? "", context);
    if (requirePassingCondition && !condition.passed) {
      continue;
    }
    connectionIds.push(connection.id);
    nextIds.push(connection.toContainerId);
    makeEvent(events, step, {
      kind: "branch",
      containerId,
      connectionId: connection.id,
      message: `Branch ${connection.controlFlowType}`,
      reason: requirePassingCondition
        ? `${reason}; ${condition.reason}`
        : `${reason}; ${condition.passed ? condition.reason : "selected without condition gate"}`,
    });
  }
  return { nextIds, connectionIds };
}

function evaluateAssertions(
  scenario: WorkflowTestScenario,
  run: Omit<ScenarioRunResult, "passed" | "assertionResults">,
  validationFindings: WorkflowValidationFinding[],
): ScenarioAssertionResult[] {
  const validationErrorCount = validationFindings.filter((finding) => finding.severity === "error").length;
  return scenario.assertions.map((assertion) => {
    if (assertion.assertionType === "visited_container") {
      const passed = Boolean(assertion.targetId && run.visitedContainerIds.includes(assertion.targetId));
      return {
        assertion,
        passed,
        targetId: assertion.targetId,
        message: passed ? "Visited expected container." : "Expected container was not visited.",
      };
    }
    if (assertion.assertionType === "visited_connection") {
      const passed = Boolean(assertion.targetId && run.visitedConnectionIds.includes(assertion.targetId));
      return {
        assertion,
        passed,
        targetId: assertion.targetId,
        message: passed ? "Visited expected connection." : "Expected connection was not visited.",
      };
    }
    if (assertion.assertionType === "terminal_container") {
      const passed = Boolean(assertion.targetId && run.terminalContainerIds.includes(assertion.targetId));
      return {
        assertion,
        passed,
        targetId: assertion.targetId,
        message: passed ? "Ended at expected terminal container." : "Run did not end at expected terminal container.",
      };
    }
    if (assertion.assertionType === "context_equals") {
      const key = assertion.contextKey ?? "";
      const actual = run.finalContext[key];
      if (!hasOwnExpectedValue(assertion)) {
        return {
          assertion,
          passed: false,
          message: `Context '${key}' assertion is missing expectedValue.`,
        };
      }
      const passed = compareExpected(actual, assertion.expectedValue);
      return {
        assertion,
        passed,
        message: passed
          ? `Context '${key}' matched expected value.`
          : `Context '${key}' expected ${JSON.stringify(assertion.expectedValue)} but got ${JSON.stringify(actual)}.`,
      };
    }
    if (assertion.assertionType === "no_validation_errors") {
      const passed = validationErrorCount === 0;
      return {
        assertion,
        passed,
        message: passed ? "No workflow validation errors." : `${validationErrorCount} validation error(s) found.`,
      };
    }
    if (assertion.assertionType === "validation_error") {
      const matches = matchingValidationFindings(assertion, validationFindings, "error");
      return {
        assertion,
        passed: matches.length > 0,
        targetId: assertion.targetId,
        message:
          matches.length > 0
            ? `Found expected validation error${assertion.validationCode ? ` ${assertion.validationCode}` : ""}.`
            : "Expected validation error was not found.",
      };
    }
    if (assertion.assertionType === "validation_warning") {
      const matches = matchingValidationFindings(assertion, validationFindings, "warning");
      return {
        assertion,
        passed: matches.length > 0,
        targetId: assertion.targetId,
        message:
          matches.length > 0
            ? `Found expected validation warning${assertion.validationCode ? ` ${assertion.validationCode}` : ""}.`
            : "Expected validation warning was not found.",
      };
    }
    if (assertion.assertionType === "validation_finding") {
      const matches = matchingValidationFindings(assertion, validationFindings);
      return {
        assertion,
        passed: matches.length > 0,
        targetId: assertion.targetId,
        message:
          matches.length > 0
            ? `Found expected validation finding${assertion.validationCode ? ` ${assertion.validationCode}` : ""}.`
            : "Expected validation finding was not found.",
      };
    }
    return { assertion, passed: false, message: "Unknown assertion type." };
  });
}

export function runWorkflowTestScenario(
  snapshot: AppStateSnapshot,
  scenario: WorkflowTestScenario,
  validationFindings: WorkflowValidationFinding[],
): ScenarioRunResult {
  const events: SimulationEvent[] = [];
  const diagnostics: string[] = [];
  const containerById = new Map(snapshot.containers.map((container) => [container.id, container]));
  const workflowContainers = snapshot.containers
    .filter((container) => container.workflowId === scenario.workflowId)
    .sort((a, b) => a.positionIndex - b.positionIndex);
  const outgoingByContainer = new Map<string, FlowConnection[]>();
  for (const connection of snapshot.connections) {
    const list = outgoingByContainer.get(connection.fromContainerId) ?? [];
    list.push(connection);
    outgoingByContainer.set(connection.fromContainerId, list);
  }
  for (const [, list] of outgoingByContainer) {
    list.sort((a, b) => a.id.localeCompare(b.id));
  }
  const subflowBySource = new Map<string, (typeof snapshot.subflowCalls)[number]>();
  for (const subflowCall of snapshot.subflowCalls) {
    if (!subflowBySource.has(subflowCall.sourceContainerId)) {
      subflowBySource.set(subflowCall.sourceContainerId, subflowCall);
    }
  }
  const startByWorkflow = new Map<string, string>();
  for (const container of snapshot.containers) {
    const isStart = (container.metadata?.system as string | undefined) === "start" || container.title.toUpperCase() === "START";
    if (isStart && !startByWorkflow.has(container.workflowId)) {
      startByWorkflow.set(container.workflowId, container.id);
    }
  }

  const initialContainerId = startByWorkflow.get(scenario.workflowId) ?? workflowContainers[0]?.id;
  const context: Record<string, unknown> = {
    ...buildDefaultVariableContext(
      snapshot.workflowVariables,
      workflowProjectId(snapshot, scenario.workflowId),
      scenario.workflowId,
    ),
    ...scenario.inputPayload,
  };
  const visitedContainers = new Set<string>();
  const visitedConnections = new Set<string>();
  const terminalContainers = new Set<string>();
  const callStack: ScenarioFrame[] = [];
  let activeContainers = initialContainerId ? [initialContainerId] : [];
  let stepCount = 0;

  if (!initialContainerId) {
    diagnostics.push("No containers to run.");
  } else {
    makeEvent(events, 0, {
      kind: "step",
      containerId: initialContainerId,
      message: `Scenario started at ${containerById.get(initialContainerId)?.title ?? "start"}`,
    });
  }

  while (activeContainers.length > 0 && stepCount < scenario.maxSteps) {
    stepCount += 1;
    const nextContainerIds: string[] = [];
    const orderedActive = [...activeContainers].sort((a, b) => {
      const pa = containerById.get(a)?.positionIndex ?? 0;
      const pb = containerById.get(b)?.positionIndex ?? 0;
      return pa === pb ? a.localeCompare(b) : pa - pb;
    });

    for (const containerId of orderedActive) {
      const container = containerById.get(containerId);
      if (!container) {
        diagnostics.push(`Missing container ${containerId}.`);
        continue;
      }
      visitedContainers.add(containerId);
      mergeDefaults(snapshot, container.workflowId, context, containerId);
      applyMappings(snapshot.parameterMappings, "container", containerId, context);
      makeEvent(events, stepCount, {
        kind: "step",
        containerId,
        message: `Execute container: ${container.title}`,
      });

      const subflowCall = subflowBySource.get(containerId);
      if (subflowCall) {
        applyMappings(snapshot.parameterMappings, "subflow_call", subflowCall.id, context);
        mergeDefaults(snapshot, subflowCall.workflowId, context, null, subflowCall.id);
        const subflowStart = startByWorkflow.get(subflowCall.targetWorkflowId);
        if (!subflowStart) {
          diagnostics.push(`Subflow target has no START container: ${subflowCall.targetWorkflowId}.`);
          terminalContainers.add(containerId);
          continue;
        }
        callStack.push({ callerContainerId: containerId, expectedOutputs: subflowCall.expectedOutputs });
        for (const token of subflowCall.providedInputs) {
          if (context[token] === undefined) {
            context[token] = true;
          }
        }
        nextContainerIds.push(subflowStart);
        makeEvent(events, stepCount, {
          kind: "branch",
          containerId,
          message: `Enter subflow: ${snapshot.workflows.find((workflow) => workflow.id === subflowCall.targetWorkflowId)?.name ?? subflowCall.targetWorkflowId}`,
          reason: subflowCall.label ?? "composition call",
        });
        continue;
      }

      const outgoing = outgoingByContainer.get(containerId) ?? [];
      if (outgoing.length === 0) {
        terminalContainers.add(containerId);
        continue;
      }
      const resolved = resolveBranches(
        containerId,
        containerById,
        outgoingByContainer,
        context,
        scenario.decisionPolicy,
        events,
        stepCount,
      );
      for (const connectionId of resolved.connectionIds) {
        visitedConnections.add(connectionId);
      }
      nextContainerIds.push(...resolved.nextIds);
    }

    let dedupedNext = Array.from(new Set(nextContainerIds));
    while (dedupedNext.length === 0 && callStack.length > 0) {
      const frame = callStack.pop()!;
      for (const token of frame.expectedOutputs) {
        context[token] = true;
      }
      makeEvent(events, stepCount, {
        kind: "branch",
        containerId: frame.callerContainerId,
        message: `Return from subflow to ${containerById.get(frame.callerContainerId)?.title ?? "caller"}`,
        reason: "composition return",
      });
      const resumed = resolveBranches(
        frame.callerContainerId,
        containerById,
        outgoingByContainer,
        context,
        scenario.decisionPolicy,
        events,
        stepCount,
      );
      for (const connectionId of resumed.connectionIds) {
        visitedConnections.add(connectionId);
      }
      dedupedNext = Array.from(new Set(resumed.nextIds));
    }

    activeContainers = dedupedNext;
  }

  if (stepCount >= scenario.maxSteps && activeContainers.length > 0) {
    diagnostics.push(`Stopped at max steps (${scenario.maxSteps}).`);
  }

  const baseRun = {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    stepCount,
    visitedContainerIds: Array.from(visitedContainers),
    visitedConnectionIds: Array.from(visitedConnections),
    terminalContainerIds: Array.from(terminalContainers),
    finalContext: context,
    events,
    diagnostics,
  };
  const assertionResults = evaluateAssertions(scenario, baseRun, validationFindings);
  return {
    ...baseRun,
    assertionResults,
    passed: diagnostics.length === 0 && assertionResults.every((result) => result.passed),
  };
}
