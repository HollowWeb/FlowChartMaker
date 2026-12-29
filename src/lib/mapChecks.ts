/**
 * Looks for places in a map that make no sense: steps nothing leads to, paths that stop,
 * decisions without a choice, loops without a way out.
 */

import type { ContainerType, ControlFlowType } from "../types";
import { isStartStep } from "./functionMap.ts";

export interface CheckStep {
  id: string;
  title: string;
  containerType: ContainerType;
  parentContainerId: string | null;
  metadata: Record<string, unknown>;
}

export interface CheckConnection {
  id: string;
  fromContainerId: string;
  toContainerId: string;
  controlFlowType: ControlFlowType;
  label: string | null;
}

export interface Finding {
  id: string;
  /** A problem is almost certainly wrong. A hint is worth a look but may be meant that way. */
  level: "problem" | "hint";
  message: string;
  stepId?: string;
  connectionId?: string;
}

interface CheckOptions {
  mapName?: string;
  /** Names of all maps in the project, each with the names of the maps its steps open. */
  maps?: { name: string; opens: string[] }[];
}

/** Steps where the flow splits, so they need at least two ways out. */
const SPLITTING_TYPES: ContainerType[] = ["decision", "if_else", "split", "multi_split"];
/** Steps that depend on something outside the app, so they can fail at any time. */
const FAILING_TYPES: ContainerType[] = ["external", "ai"];

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const openedMapOf = (step: { metadata?: Record<string, unknown> }) =>
  typeof step.metadata?.opensMap === "string" ? step.metadata.opensMap.trim() : "";

function reach(from: Iterable<string>, next: (id: string) => string[]): Set<string> {
  const found = new Set(from);
  for (const id of found) {
    next(id).forEach((other) => found.add(other));
  }
  return found;
}

export function checkMap(steps: CheckStep[], allConnections: CheckConnection[], { mapName = "", maps }: CheckOptions = {}): Finding[] {
  const findings: Finding[] = [];
  if (steps.length < 2) {
    return findings; // Just created: nothing to check yet.
  }
  const stepById = new Map(steps.map((step) => [step.id, step]));
  const connections = allConnections.filter((link) => stepById.has(link.fromContainerId) && stepById.has(link.toContainerId));
  const outgoing = new Map<string, CheckConnection[]>(steps.map((step) => [step.id, []]));
  const incoming = new Map<string, CheckConnection[]>(steps.map((step) => [step.id, []]));
  const children = new Map<string, string[]>(steps.map((step) => [step.id, []]));
  for (const link of connections) {
    outgoing.get(link.fromContainerId)!.push(link);
    incoming.get(link.toContainerId)!.push(link);
  }
  for (const step of steps) {
    if (step.parentContainerId) {
      children.get(step.parentContainerId)?.push(step.id);
    }
  }
  const name = (id: string) => `"${stepById.get(id)?.title ?? "?"}"`;
  const others = (links: CheckConnection[]) => links.filter((link) => link.fromContainerId !== link.toContainerId);
  const add = (level: Finding["level"], code: string, target: { stepId?: string; connectionId?: string }, message: string) =>
    findings.push({ id: `${code}:${target.stepId ?? target.connectionId}`, level, message, ...target });

  // A group is only a box around steps: whatever reaches or leaves the box counts for the steps inside it.
  const nextOf = (id: string) => [
    ...outgoing.get(id)!.map((link) => link.toContainerId),
    ...children.get(id)!.filter((child) => others(incoming.get(child)!).length === 0),
  ];
  const continuesInGroup = (step: CheckStep) => {
    for (let parent = step.parentContainerId; parent; parent = stepById.get(parent)?.parentContainerId ?? null) {
      if (outgoing.get(parent)?.length) {
        return true;
      }
    }
    return children.get(step.id)!.length > 0;
  };
  const isDeadEnd = (step: CheckStep) =>
    step.containerType !== "end" && others(outgoing.get(step.id)!).length === 0 && !continuesInGroup(step);

  const start = steps.find(isStartStep);
  const reachable = start ? reach([start.id], nextOf) : new Set(stepById.keys());

  // Unreachable steps: only the first one of each lost part, because connecting that one fixes the rest.
  const hasReachableStep = (id: string): boolean => children.get(id)!.some((child) => reachable.has(child) || hasReachableStep(child));
  const lost = steps.filter((step) => !reachable.has(step.id) && !hasReachableStep(step.id));
  const reported = new Set<string>();
  const lostRoots = lost.filter((step) => others(incoming.get(step.id)!).length === 0);
  for (const step of [...lostRoots, ...lost]) {
    if (reported.has(step.id)) {
      continue;
    }
    reach([step.id], nextOf).forEach((id) => reported.add(id));
    const isAlone = others(incoming.get(step.id)!).length === 0;
    if (isAlone && isDeadEnd(step)) {
      add("problem", "alone", { stepId: step.id }, `${name(step.id)} isn't connected to anything.`);
    } else if (isAlone) {
      add("problem", "unreachable", { stepId: step.id }, `Nothing leads to ${name(step.id)}.`);
    } else {
      add("problem", "unreachable", { stepId: step.id }, `${name(step.id)} can't be reached from START.`);
    }
  }

  // Without any End step the last step is probably meant as the end, so that is only worth a hint.
  const hasEnd = steps.some((step) => step.containerType === "end");
  for (const step of steps) {
    const out = outgoing.get(step.id)!;
    const at = { stepId: step.id };
    const isAlone = others(incoming.get(step.id)!).length === 0 && !reachable.has(step.id);
    if (isDeadEnd(step) && !isAlone) {
      add(
        hasEnd || step === start ? "problem" : "hint",
        "dead-end",
        at,
        step === start ? "START leads nowhere yet." : `The flow stops at ${name(step.id)}. Connect it to a next step or to an End step.`,
      );
    }
    if (step.containerType === "end" && out.length > 0) {
      add("problem", "end-continues", at, `${name(step.id)} is an End step, but the flow goes on after it.`);
    }

    const normal = out.filter((link) => link.controlFlowType !== "ERROR");
    if (SPLITTING_TYPES.includes(step.containerType)) {
      if (normal.length === 1) {
        add("problem", "one-way", at, `${name(step.id)} should split the flow, but has only 1 way out.`);
      }
      const texts = new Map<string, number>();
      for (const link of normal) {
        const text = (link.label ?? "").trim().toLowerCase();
        texts.set(text, (texts.get(text) ?? 0) + 1);
        if (!text && step.containerType !== "split") {
          add("hint", "no-text", { connectionId: link.id }, `The path from ${name(step.id)} to ${name(link.toContainerId)} doesn't say when it is taken.`);
        }
      }
      for (const [text, count] of texts) {
        if (text && count > 1) {
          add("problem", "same-text", at, `${name(step.id)} has ${count} paths called "${text}".`);
        }
      }
    } else {
      const next = normal.filter((link) => link.controlFlowType === "THEN");
      if (next.length > 1) {
        add(
          "problem",
          "many-next",
          at,
          `${name(step.id)} has ${next.length} next steps at once. Set the connections to "Choice" if only one is taken, or to "Parallel" if all run.`,
        );
      }
      const choices = normal.filter((link) => link.controlFlowType === "XOR" || link.controlFlowType === "OR");
      if (choices.length === 1 && normal.length === 1) {
        add("problem", "one-way", at, `${name(step.id)} offers a choice, but has only 1 way out.`);
      }
    }

    const targets = new Map<string, number>();
    for (const link of out) {
      targets.set(link.toContainerId, (targets.get(link.toContainerId) ?? 0) + 1);
    }
    for (const [target, count] of targets) {
      if (count > 1) {
        add("hint", `same-target-${target}`, at, `${count} paths from ${name(step.id)} lead to the same step, ${name(target)}.`);
      }
    }

    if (FAILING_TYPES.includes(step.containerType) && out.length > 0 && !out.some((link) => link.controlFlowType === "ERROR")) {
      add("hint", "no-error-path", at, `${name(step.id)} has no path for when it fails.`);
    }
    if (step.containerType === "ai" && !step.metadata.prompt && !step.metadata.input && !step.metadata.output) {
      add("hint", "empty-ai", at, `${name(step.id)} doesn't say what the AI gets or returns.`);
    }
    if (step.containerType === "combine" && incoming.get(step.id)!.length === 1) {
      add("hint", "one-in", at, `${name(step.id)} should bring paths together, but only 1 path leads to it.`);
    }

    const opened = openedMapOf(step);
    if (opened && maps) {
      if (sameName(opened, mapName)) {
        add("problem", "opens-itself", at, `${name(step.id)} opens the map it is in.`);
      } else if (!maps.some((map) => sameName(map.name, opened))) {
        add("problem", "missing-map", at, `${name(step.id)} opens the map "${opened}", which isn't in this project.`);
      } else {
        const opens = (key: string) => maps.filter((map) => sameName(map.name, key)).flatMap((map) => map.opens.map((other) => other.trim().toLowerCase()));
        if (reach([opened.toLowerCase()], opens).has(mapName.trim().toLowerCase())) {
          add("hint", "map-circle", at, `${name(step.id)} opens "${opened}", which leads back to this map.`);
        }
      }
    }
  }

  // Loops without a way out: steps on a circle from which no path ever stops.
  const stops = [...reachable].filter((id) => nextOf(id).filter((next) => next !== id).length === 0);
  const before = (id: string) => incoming.get(id)!.map((link) => link.fromContainerId);
  const canStop = reach(stops, (id) => {
    const parent = stepById.get(id)?.parentContainerId;
    return [...before(id), ...(parent ? [parent] : [])];
  });
  const inEndlessLoop = new Set<string>();
  for (const id of reachable) {
    if (canStop.has(id) || inEndlessLoop.has(id)) {
      continue;
    }
    const after = reach(nextOf(id), nextOf);
    if (after.has(id)) {
      after.forEach((other) => inEndlessLoop.add(other));
      add("problem", "endless", { stepId: id }, `The flow repeats forever from ${name(id)}: no path from there reaches an end.`);
    }
  }

  for (const link of connections) {
    const from = name(link.fromContainerId);
    const to = name(link.toContainerId);
    const goesBack = reach([link.toContainerId], nextOf).has(link.fromContainerId);
    if (link.controlFlowType === "LOOP" && !goesBack) {
      add("problem", "not-a-loop", { connectionId: link.id }, `The connection from ${from} to ${to} is a loop, but doesn't go back to an earlier step.`);
    }
    if (["LOOP", "ERROR", "XOR", "OR"].includes(link.controlFlowType) && !link.label?.trim()) {
      const isReported = findings.some((finding) => finding.connectionId === link.id);
      if (!isReported) {
        add("hint", "no-text", { connectionId: link.id }, `The connection from ${from} to ${to} doesn't say when it is taken.`);
      }
    }
  }
  for (const link of unmarkedLoops(start?.id, outgoing)) {
    add(
      "hint",
      "unmarked-loop",
      { connectionId: link.id },
      `The connection from ${name(link.fromContainerId)} goes back to ${name(link.toContainerId)}. If that is meant, set it to "Loop".`,
    );
  }

  return [...findings.filter((finding) => finding.level === "problem"), ...findings.filter((finding) => finding.level === "hint")];
}

/** Plain "next step" connections that lead back to a step the flow is still coming from. */
function unmarkedLoops(startId: string | undefined, outgoing: Map<string, CheckConnection[]>): CheckConnection[] {
  const result: CheckConnection[] = [];
  const state = new Map<string, "open" | "done">();
  const stack: { id: string; next: number }[] = [];
  const open = (id: string) => {
    state.set(id, "open");
    stack.push({ id, next: 0 });
  };
  if (startId) {
    open(startId);
  }
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    const link = outgoing.get(top.id)?.[top.next];
    if (!link) {
      state.set(top.id, "done");
      stack.pop();
      continue;
    }
    top.next += 1;
    if (link.controlFlowType === "LOOP") {
      continue;
    }
    const seen = state.get(link.toContainerId);
    if (seen === "open" && (link.controlFlowType === "THEN" || link.controlFlowType === "AND") && !link.label?.trim()) {
      result.push(link);
    } else if (!seen) {
      open(link.toContainerId);
    }
  }
  return result;
}
