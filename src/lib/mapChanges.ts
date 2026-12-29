/**
 * Moves maps between the app and the outside (an AI, a file): which step is which, what changed,
 * and how to bring two versions together without losing anyone's edits.
 */

import type { FlowConnection, FlowContainer, MergeNode, Workflow } from "../types";
import { edgeLabelWidth } from "./connections.ts";
import {
  CANVAS_PADDING,
  NODE_WIDTH,
  besideStep,
  estimateNodeHeight,
  layoutFlow,
  type Point,
} from "./flowLayout.ts";
import { isStartStep, type FunctionMap, type MapConnection, type MapContainer } from "./functionMap.ts";
import { SPACINGS, TEXT_SIZES, mapSizes, type MapSizes } from "./settings.ts";

/** Notes the app keeps for itself. "key" is the id the step has outside the app. */
const INTERNAL_METADATA = ["key", "system", "fixed", "duplicatedFrom"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a map in the app consists of. */
export interface AppMap {
  workflow: Pick<Workflow, "name" | "description">;
  steps: FlowContainer[];
  connections: FlowConnection[];
  mergeNodes?: MergeNode[];
}

const publicMetadata = (metadata: Record<string, unknown> | undefined) =>
  Object.fromEntries(
    Object.entries(metadata ?? {})
      .filter(([name, value]) => !INTERNAL_METADATA.includes(name) && value !== "" && value != null)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/** Readable ids for the steps: the one an AI gave them, or one made from the title. */
export function stepKeys(steps: FlowContainer[]): Map<string, string> {
  const keys = new Map<string, string>();
  const used = new Set<string>();
  for (const step of steps) {
    const key = step.metadata?.key;
    if (typeof key === "string" && key && !used.has(key)) {
      keys.set(step.id, key);
      used.add(key);
    }
  }
  for (const step of steps) {
    if (keys.has(step.id)) {
      continue;
    }
    const base =
      step.title
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "") || "step";
    let key = base;
    for (let count = 2; used.has(key); count += 1) {
      key = `${base}_${count}`;
    }
    keys.set(step.id, key);
    used.add(key);
  }
  return keys;
}

/** The map in the format an AI reads and writes, with readable ids. */
export function toFunctionMap({ workflow, steps, connections, mergeNodes = [] }: AppMap): FunctionMap {
  const keys = stepKeys(steps);
  const map: FunctionMap = {
    name: workflow.name.trim(),
    description: workflow.description.trim(),
    containers: steps.map((step, index) => ({
      id: keys.get(step.id)!,
      title: step.title.trim(),
      description: step.description.trim(),
      containerType: step.containerType,
      color: step.color,
      parentId: (step.parentContainerId && keys.get(step.parentContainerId)) || null,
      positionIndex: index,
      x: step.x,
      y: step.y,
      metadata: publicMetadata(step.metadata),
    })),
    connections: connections
      .filter((link) => keys.has(link.fromContainerId) && keys.has(link.toContainerId))
      .map((link) => ({
        from: keys.get(link.fromContainerId)!,
        to: keys.get(link.toContainerId)!,
        controlFlowType: link.controlFlowType,
        label: link.label?.trim() || null,
      })),
  };
  if (mergeNodes.length > 0) {
    map.mergeNodes = mergeNodes.map((node) => ({
      target: keys.get(node.targetContainerId),
      mergeLogicType: node.mergeLogicType,
      label: node.label,
    }));
  }
  return map;
}

const STEP_FIELDS = ["id", "title", "description", "containerType", "color", "parentId", "positionIndex", "x", "y", "metadata"];
const CONNECTION_FIELDS = ["id", "from", "to", "controlFlowType", "label"];
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const without = (value: Record<string, unknown>, fields: string[]) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => !fields.includes(name)));
const connectionKey = (link: { from?: unknown; to?: unknown; controlFlowType?: unknown }) =>
  JSON.stringify([link.from, link.to, link.controlFlowType ?? "THEN"]);

interface WriteOptions {
  positions?: boolean;
  /** The file as it is now. Its order and anything the app does not know about are kept. */
  previous?: string;
}

/** Tidy JSON: only what says something, in the same order every time. */
export function writeFunctionMap(map: FunctionMap, { positions = false, previous }: WriteOptions = {}): string {
  let old: Record<string, unknown> = {};
  try {
    const parsed: unknown = previous ? JSON.parse(previous) : null;
    old = isRecord(parsed) ? parsed : {};
  } catch {
    // Not readable: write it fresh.
  }
  const listOf = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);
  const oldSteps = new Map(listOf(old.containers).map((step) => [step.id, step]));
  const oldConnections = new Map(listOf(old.connections).map((link) => [connectionKey(link), link]));
  const inOldOrder = <T,>(items: T[], keyOf: (item: T) => unknown, order: Map<unknown, unknown>) => {
    const rank = new Map([...order.keys()].map((key, index) => [key, index]));
    return items
      .map((item, index) => ({ item, index, rank: rank.get(keyOf(item)) ?? Number.POSITIVE_INFINITY }))
      .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
      .map(({ item }) => item);
  };

  const containers = inOldOrder(map.containers, (step) => step.id, oldSteps).map((step) => ({
    id: step.id,
    title: step.title,
    ...(step.description ? { description: step.description } : {}),
    containerType: step.containerType,
    color: step.color,
    ...(step.parentId ? { parentId: step.parentId } : {}),
    ...(positions && step.x != null && step.y != null ? { x: Math.round(step.x), y: Math.round(step.y) } : {}),
    ...(Object.keys(step.metadata).length > 0 ? { metadata: step.metadata } : {}),
    ...without(oldSteps.get(step.id) ?? {}, STEP_FIELDS),
  }));
  const connections = inOldOrder(map.connections, connectionKey, oldConnections).map((link) => ({
    from: link.from,
    to: link.to,
    controlFlowType: link.controlFlowType,
    ...(link.label ? { label: link.label } : {}),
    ...without(oldConnections.get(connectionKey(link)) ?? {}, CONNECTION_FIELDS),
  }));
  const { name, description, containers: _steps, connections: _links, ...rest } = map;
  return `${JSON.stringify(
    {
      name,
      ...(description ? { description } : {}),
      containers,
      connections,
      ...without({ ...old, ...rest }, ["name", "description", "containers", "connections"]),
    },
    null,
    2,
  )}\n`;
}

/** The same text for two maps that say the same, whatever their order, positions or formatting. */
export function canonicalMap(map: FunctionMap): string {
  const byText = (a: unknown, b: unknown) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
  return JSON.stringify({
    name: map.name.trim(),
    description: map.description.trim(),
    containers: map.containers
      .map(({ id, title, description, containerType, color, parentId, metadata }) => ({
        id,
        title,
        description,
        containerType,
        color,
        parentId: parentId || null,
        metadata: publicMetadata(metadata),
      }))
      .sort(byText),
    connections: map.connections
      .map(({ from, to, controlFlowType, label }) => ({ from, to, controlFlowType, label: label || null }))
      .sort(byText),
  });
}

/** Finds the step each incoming step was before: by id, or by title when an AI made up new ids. */
function matchSteps(current: MapContainer[], incoming: MapContainer[]): Map<string, MapContainer> {
  const matches = new Map<string, MapContainer>();
  const free = new Set(current);
  const match = (step: MapContainer, old: MapContainer | undefined) => {
    if (old && free.has(old) && !matches.has(step.id)) {
      matches.set(step.id, old);
      free.delete(old);
    }
  };
  const currentStart = current.find(isStartStep);
  incoming.filter(isStartStep).forEach((step) => match(step, currentStart));
  const byId = new Map(current.map((step) => [step.id, step]));
  incoming.forEach((step) => match(step, byId.get(step.id)));
  const titled = (steps: Iterable<MapContainer>, title: string) => [...steps].filter((step) => step.title.toLowerCase() === title.toLowerCase());
  for (const step of incoming) {
    const candidates = matches.has(step.id) ? [] : titled(free, step.title);
    if (candidates.length === 1 && titled(incoming.filter((other) => !matches.has(other.id)), step.title).length === 1) {
      match(step, candidates[0]);
    }
  }
  return matches;
}

export interface MapChange {
  kind: "new" | "changed" | "removed";
  /** What it is about: a step title, "A → B", or the map itself. */
  subject: string;
  details: string[];
  /** Step or connection in the new version, to mark it on the map. */
  stepId?: string;
  connection?: { from: string; to: string; controlFlowType: string };
}

const FIELD_NAMES: Record<string, string> = {
  name: "Name",
  title: "Title",
  description: "Description",
  containerType: "Type",
  color: "Color",
  parentId: "Inside group",
  controlFlowType: "Type",
  label: "Description",
  source: "Source in code",
  opensMap: "Opens map",
  model: "Model",
  prompt: "Prompt",
  input: "Gets",
  output: "Returns",
};

export interface MapNames {
  /** Readable names for values such as "external" or "XOR". */
  type?: (value: string) => string;
}

function describeChanges(before: Record<string, unknown>, after: Record<string, unknown>, nameOf: (field: string, value: unknown) => string) {
  const details: string[] = [];
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [a, b] = [before[field] ?? "", after[field] ?? ""];
    if (JSON.stringify(a) === JSON.stringify(b)) {
      continue;
    }
    const label = FIELD_NAMES[field] ?? field;
    const [from, to] = [nameOf(field, a), nameOf(field, b)];
    details.push(!to ? `${label} removed` : !from || to.length > 40 || from.length > 40 ? `${label}: ${to}` : `${label}: ${from} → ${to}`);
  }
  return details;
}

/** Everything that is different in the incoming map, steps first. */
export function diffMaps(current: FunctionMap, incoming: FunctionMap, { type: typeName = (value) => value }: MapNames = {}): MapChange[] {
  const changes: MapChange[] = [];
  const nameOf = (titles: Map<string, string>) => (field: string, value: unknown) =>
    field === "parentId"
      ? titles.get(String(value)) ?? ""
      : field === "containerType" || field === "controlFlowType"
        ? typeName(String(value))
        : typeof value === "string"
          ? value
          : JSON.stringify(value);
  const oldTitles = new Map(current.containers.map((step) => [step.id, step.title]));
  const newTitles = new Map(incoming.containers.map((step) => [step.id, step.title]));
  const matches = matchSteps(current.containers, incoming.containers);
  const newIdOf = new Map([...matches].map(([newId, old]) => [old.id, newId]));

  const mapDetails = describeChanges(
    { name: current.name, description: current.description },
    { name: incoming.name, description: incoming.description },
    nameOf(newTitles),
  );
  if (mapDetails.length > 0) {
    changes.push({ kind: "changed", subject: "This map", details: mapDetails });
  }

  for (const step of incoming.containers) {
    const old = matches.get(step.id);
    if (!old) {
      changes.push({ kind: "new", subject: step.title, details: step.description ? [step.description] : [], stepId: step.id });
      continue;
    }
    const fields = ({ title, description, containerType, color, parentId, metadata }: MapContainer, parentOf = (id: string) => id) => ({
      title,
      description,
      containerType,
      color,
      parentId: parentId ? parentOf(parentId) : "",
      ...publicMetadata(metadata),
    });
    const details = describeChanges(
      fields(old, (id) => newIdOf.get(id) ?? id),
      fields(step),
      (field, value) => nameOf(newTitles)(field, value) || nameOf(oldTitles)(field, value),
    );
    if (details.length > 0) {
      changes.push({ kind: "changed", subject: step.title, details, stepId: step.id });
    }
  }
  for (const old of current.containers) {
    if (!newIdOf.has(old.id)) {
      changes.push({ kind: "removed", subject: old.title, details: [] });
    }
  }

  const pairs = matchConnections(current.connections, incoming.connections, newIdOf);
  for (const [link, old] of pairs.matched) {
    const subject = `${newTitles.get(link.from)} → ${newTitles.get(link.to)}`;
    const connection = { from: link.from, to: link.to, controlFlowType: link.controlFlowType };
    if (!old) {
      changes.push({ kind: "new", subject, details: link.label ? [link.label] : [], connection });
      continue;
    }
    const details = describeChanges(
      { controlFlowType: old.controlFlowType, label: old.label },
      { controlFlowType: link.controlFlowType, label: link.label },
      nameOf(newTitles),
    );
    if (details.length > 0) {
      changes.push({ kind: "changed", subject, details, connection });
    }
  }
  for (const old of pairs.removed) {
    // A connection of a removed step goes without saying.
    if (newIdOf.has(old.from) && newIdOf.has(old.to)) {
      changes.push({ kind: "removed", subject: `${oldTitles.get(old.from)} → ${oldTitles.get(old.to)}`, details: [] });
    }
  }
  return changes;
}

/** Pairs up connections between the same two steps: the same type first, then whatever is left. */
function matchConnections(current: MapConnection[], incoming: MapConnection[], newIdOf: Map<string, string>) {
  const free = new Set(current);
  const matched = new Map<MapConnection, MapConnection | undefined>(incoming.map((link) => [link, undefined]));
  for (const sameType of [true, false]) {
    for (const link of incoming) {
      if (matched.get(link)) {
        continue;
      }
      const old = [...free].find(
        (item) =>
          newIdOf.get(item.from) === link.from &&
          newIdOf.get(item.to) === link.to &&
          (!sameType || item.controlFlowType === link.controlFlowType),
      );
      if (old) {
        matched.set(link, old);
        free.delete(old);
      }
    }
  }
  return { matched, removed: free };
}

/** Gives every step a position unless the map already has one for each of them. */
export function withPositions(map: FunctionMap): FunctionMap {
  if (map.containers.every((step) => step.x != null && step.y != null)) {
    return map;
  }
  const positions = arrange(map);
  return { ...map, containers: map.containers.map((step) => ({ ...step, ...positions.get(step.id) })) };
}

const arrange = (map: FunctionMap, sizes: MapSizes = mapSizes) =>
  layoutFlow(
    map.containers.map((step) => ({ id: step.id, height: estimateNodeHeight(step, sizes) })),
    map.connections.map((link) => ({
      from: link.from,
      to: link.to,
      type: link.controlFlowType,
      labelWidth: edgeLabelWidth(link, undefined, sizes),
    })),
    map.containers.find(isStartStep)?.id,
    sizes,
  );

/** True while the steps are still where the app put them with any of the settings, apart from small differences in height. */
export function isUntouched(map: FunctionMap): boolean {
  const isAt = (positions: Map<string, Point>) =>
    map.containers.every((step) => {
      const position = positions.get(step.id);
      return step.x == null || step.y == null || !position || (Math.abs(step.x - position.x) <= 2 && Math.abs(step.y - position.y) <= 40);
    });
  return Object.values(SPACINGS).some((spacing) => Object.values(TEXT_SIZES).some((text) => isAt(arrange(map, { spacing, text }))));
}

/** Steps stay where they are; new ones go next to the step before them, where nothing is in the way. */
function placeNewSteps(map: FunctionMap, known: Map<string, Point>): Map<string, Point> {
  const placed = new Map(known);
  const heightOf = new Map(map.containers.map((step) => [step.id, estimateNodeHeight(step)]));
  const ideal = arrange(map);
  const waiting = map.containers
    .filter((step) => !placed.has(step.id))
    .sort((a, b) => (ideal.get(a.id)?.x ?? 0) - (ideal.get(b.id)?.x ?? 0));
  for (const step of waiting) {
    const before = map.connections.find((link) => link.to === step.id && placed.has(link.from));
    const from = before && placed.get(before.from);
    const spot = from ? besideStep(from, placed.values()) : { x: CANVAS_PADDING, y: CANVAS_PADDING };
    const blocker = () =>
      [...placed].find(
        ([id, other]) =>
          Math.abs(other.x - spot.x) < NODE_WIDTH + 16 &&
          spot.y < other.y + heightOf.get(id)! + 16 &&
          other.y < spot.y + heightOf.get(step.id)! + 16,
      );
    for (let taken = blocker(); taken; taken = blocker()) {
      spot.y = taken[1].y + heightOf.get(taken[0])! + mapSizes.spacing.row;
    }
    placed.set(step.id, spot);
  }
  return placed;
}

export interface PreparedMap {
  /** Ready to be stored. */
  json: string;
  changes: MapChange[];
  /** All steps got a new place, because nobody had moved any of them. */
  rearranged: boolean;
}

/** A map from outside as a new map: remembers the ids it came with. */
export function prepareNewMap(map: FunctionMap): string {
  const placed = withPositions(map);
  return JSON.stringify({ ...placed, containers: placed.containers.map((step) => ({ ...step, metadata: withKey(step) })) });
}

const withKey = (step: MapContainer) => (UUID.test(step.id) ? publicMetadata(step.metadata) : { ...publicMetadata(step.metadata), key: step.id });

/** Turns an incoming version of a map into one that keeps the app's own ids and the places of the steps. */
export function prepareUpdate(app: AppMap, incoming: FunctionMap, names?: MapNames): PreparedMap {
  const current = toFunctionMap(app);
  const changes = diffMaps(current, incoming, names);
  const matches = matchSteps(current.containers, incoming.containers);
  const keys = stepKeys(app.steps);
  const stepByKey = new Map(app.steps.map((step) => [keys.get(step.id)!, step]));
  const oldStepOf = (id: string) => stepByKey.get(matches.get(id)?.id ?? "");
  const appIdOf = (id: string) => oldStepOf(id)?.id ?? id;

  const rearranged = changes.some((change) => change.kind !== "changed") && isUntouched(current);
  const known = new Map<string, Point>();
  if (!rearranged) {
    for (const step of incoming.containers) {
      const old = oldStepOf(step.id);
      if (old?.x != null && old.y != null) {
        known.set(step.id, { x: old.x, y: old.y });
      }
    }
  }
  const positions = known.size > 0 ? placeNewSteps(incoming, known) : arrange(incoming);

  const newIdOf = new Map([...matches].map(([newId, old]) => [old.id, newId]));
  const { matched } = matchConnections(current.connections, incoming.connections, newIdOf);
  const connectionIdOf = new Map(
    app.connections.map((link) => [
      connectionKey({ from: keys.get(link.fromContainerId), to: keys.get(link.toContainerId), controlFlowType: link.controlFlowType }),
      link.id,
    ]),
  );
  const { mergeNodes: _mergeNodes, ...rest } = incoming;
  return {
    changes,
    rearranged,
    json: JSON.stringify({
      ...rest,
      containers: incoming.containers.map((step, index) => {
        const old = oldStepOf(step.id);
        const internal = Object.fromEntries(Object.entries(old?.metadata ?? {}).filter(([name]) => INTERNAL_METADATA.includes(name)));
        return {
          ...step,
          id: appIdOf(step.id),
          parentId: step.parentId ? appIdOf(step.parentId) : null,
          positionIndex: index,
          ...positions.get(step.id),
          metadata: { ...internal, ...withKey(step) },
        };
      }),
      connections: incoming.connections.map((link) => {
        const old = matched.get(link);
        return { ...link, id: old && connectionIdOf.get(connectionKey(old)), from: appIdOf(link.from), to: appIdOf(link.to) };
      }),
      mergeNodes: (app.mergeNodes ?? [])
        .filter((node) => incoming.containers.some((step) => appIdOf(step.id) === node.targetContainerId))
        .map((node) => ({ target: node.targetContainerId, mergeLogicType: node.mergeLogicType, label: node.label })),
    }),
  };
}

/** What to do when a map and its file are not the same. "synced" is what both said when they last agreed. */
export function syncStep(file: string, map: string, synced: string): "nothing" | "remember" | "read" | "write" | "merge" {
  if (file === map) {
    return synced === map ? "nothing" : "remember";
  }
  return file === synced ? "write" : map === synced ? "read" : "merge";
}

/** Brings two edited versions of a map together. Where both changed the same step, "theirs" wins. */
export function mergeMaps(baseText: string, mine: FunctionMap, theirs: FunctionMap): FunctionMap {
  let base: Pick<FunctionMap, "name" | "description" | "containers" | "connections"> = { name: "", description: "", containers: [], connections: [] };
  try {
    base = JSON.parse(baseText);
  } catch {
    // Never agreed on anything yet: both sides count as new.
  }
  const pick = <T,>(before: T | undefined, my: T | undefined, their: T | undefined, textOf: (value: T | undefined) => string) =>
    textOf(my) === textOf(before) ? their : textOf(their) === textOf(before) ? my : their ?? my;
  const mergeLists = <T,>(before: T[], my: T[], their: T[], keyOf: (item: T) => string, textOf: (item: T) => string) => {
    const [a, b, c] = [before, my, their].map((list) => new Map(list.map((item) => [keyOf(item), item])));
    return [...new Set([...c.keys(), ...b.keys()])].flatMap((key) => {
      const item = pick(a.get(key), b.get(key), c.get(key), (value) => (value ? textOf(value) : ""));
      return item ? [item] : [];
    });
  };
  const stepText = ({ title, description, containerType, color, parentId, metadata }: MapContainer) =>
    JSON.stringify([title, description, containerType, color, parentId || null, publicMetadata(metadata)]);
  const containers = mergeLists(base.containers, mine.containers, theirs.containers, (step) => step.id, stepText);
  const ids = new Set(containers.map((step) => step.id));
  return {
    ...theirs,
    name: pick(base.name, mine.name, theirs.name, (value) => value ?? "") ?? theirs.name,
    description: pick(base.description, mine.description, theirs.description, (value) => value ?? "") ?? "",
    containers: containers.map((step) => (step.parentId && !ids.has(step.parentId) ? { ...step, parentId: null } : step)),
    connections: mergeLists(base.connections, mine.connections, theirs.connections, connectionKey, (link) => link.label || "-").filter(
      (link) => ids.has(link.from) && ids.has(link.to),
    ),
  };
}
