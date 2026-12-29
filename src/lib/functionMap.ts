/**
 * The "function map" format: the JSON an AI writes and FlowChartMaker imports.
 * Holds the instructions handed to the AI and the checks run on what comes back.
 */

const CONTAINER_TYPES = [
  "step",
  "decision",
  "group",
  "input",
  "output",
  "external",
  "split",
  "combine",
  "if_else",
  "multi_split",
  "end",
  "ai",
];
const COLORS = ["blue", "green", "yellow", "purple", "red", "orange", "gray"];
const FLOW_TYPES = ["THEN", "AND", "OR", "XOR", "LOOP", "ERROR"];

const DEFAULT_COLOR_BY_TYPE: Record<string, string> = {
  decision: "yellow",
  if_else: "yellow",
  input: "green",
  external: "orange",
  end: "gray",
  ai: "purple",
};

export interface MapContainer {
  id: string;
  title: string;
  description: string;
  containerType: string;
  color: string;
  parentId?: string | null;
  positionIndex: number;
  x?: number | null;
  y?: number | null;
  metadata: Record<string, unknown>;
}

export interface MapConnection {
  from: string;
  to: string;
  controlFlowType: string;
  label?: string | null;
}

export interface FunctionMap {
  name: string;
  description: string;
  containers: MapContainer[];
  connections: MapConnection[];
  [key: string]: unknown;
}

export type FunctionMapResult = { ok: true; map: FunctionMap } | { ok: false; problems: string[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function isStartStep(step: { title: string; metadata?: Record<string, unknown> }): boolean {
  return step.metadata?.system === "start" || step.title.trim().toUpperCase() === "START";
}

/** AIs often wrap JSON in a Markdown code block or add a sentence around it. */
function extractJson(text: string): string {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (trimmed.startsWith("{")) {
    return trimmed;
  }
  const fenced = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)\n\s*```/i);
  return fenced ? fenced[1].trim() : trimmed;
}

/** Reads a function map and reports every problem at once, in terms of the steps. */
export function parseFunctionMap(text: string): FunctionMapResult {
  let raw: unknown;
  try {
    raw = JSON.parse(extractJson(text));
  } catch (error) {
    return { ok: false, problems: [`This is not valid JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (!isRecord(raw)) {
    return { ok: false, problems: ["The JSON must be one object with name, containers and connections."] };
  }

  const problems: string[] = [];
  const name = asText(raw.name);
  if (!name) {
    problems.push('The map has no "name".');
  }
  if (!Array.isArray(raw.containers) || raw.containers.length === 0) {
    problems.push('The map has no steps: "containers" must be a list with at least one step.');
  }
  if (raw.connections !== undefined && !Array.isArray(raw.connections)) {
    problems.push('"connections" must be a list.');
  }

  const containers: MapContainer[] = [];
  const byId = new Map<string, MapContainer>();
  (Array.isArray(raw.containers) ? raw.containers : []).forEach((item: unknown, index: number) => {
    if (!isRecord(item)) {
      problems.push(`Step ${index + 1} is not an object.`);
      return;
    }
    const id = asText(item.id);
    const title = asText(item.title);
    const where = `Step ${index + 1}${title || id ? ` ("${title || id}")` : ""}`;
    if (!id) {
      problems.push(`${where} has no "id".`);
    }
    if (!title) {
      problems.push(`${where} has no "title".`);
    }
    const containerType = (asText(item.containerType) || "step").toLowerCase();
    if (!CONTAINER_TYPES.includes(containerType)) {
      problems.push(`${where} has unknown type "${containerType}". Use one of: ${CONTAINER_TYPES.join(", ")}.`);
    }
    const metadata = isRecord(item.metadata) ? item.metadata : {};
    const defaultColor = isStartStep({ title, metadata }) ? "green" : DEFAULT_COLOR_BY_TYPE[containerType] ?? "blue";
    const color = (asText(item.color) || defaultColor).toLowerCase();
    if (!COLORS.includes(color)) {
      problems.push(`${where} has unknown color "${color}". Use one of: ${COLORS.join(", ")}.`);
    }
    if (id && byId.has(id)) {
      problems.push(`${where} reuses the id "${id}". Every step needs its own id.`);
    }
    const container: MapContainer = {
      id,
      title,
      description: asText(item.description),
      containerType,
      color,
      parentId: asText(item.parentId) || null,
      positionIndex: Number.isInteger(item.positionIndex) ? (item.positionIndex as number) : index,
      x: typeof item.x === "number" ? item.x : null,
      y: typeof item.y === "number" ? item.y : null,
      metadata,
    };
    containers.push(container);
    if (id && !byId.has(id)) {
      byId.set(id, container);
    }
  });

  const starts = containers.filter(isStartStep);
  if (containers.length > 0 && starts.length !== 1) {
    problems.push(
      starts.length === 0
        ? 'There is no START step. Add one step titled "START" where the flow begins.'
        : `There are ${starts.length} START steps. A map needs exactly one.`,
    );
  }
  for (const container of containers) {
    if (container.parentId && !byId.has(container.parentId)) {
      problems.push(`"${container.title}" is inside "${container.parentId}", which does not exist.`);
    }
  }

  const connections: MapConnection[] = [];
  const seen = new Set<string>();
  (Array.isArray(raw.connections) ? raw.connections : []).forEach((item: unknown, index: number) => {
    if (!isRecord(item)) {
      problems.push(`Connection ${index + 1} is not an object.`);
      return;
    }
    const from = asText(item.from);
    const to = asText(item.to);
    const where = `Connection ${index + 1} (${from || "?"} → ${to || "?"})`;
    const controlFlowType = (asText(item.controlFlowType) || "THEN").toUpperCase();
    if (!byId.has(from)) {
      problems.push(`${where} starts at a step that does not exist.`);
    }
    const target = byId.get(to);
    if (!target) {
      problems.push(`${where} leads to a step that does not exist.`);
    } else if (isStartStep(target)) {
      problems.push(`${where} leads back to START. Loops must go back to a later step.`);
    }
    if (!FLOW_TYPES.includes(controlFlowType)) {
      problems.push(`${where} has unknown type "${controlFlowType}". Use one of: ${FLOW_TYPES.join(", ")}.`);
    }
    if (from && from === to && controlFlowType !== "LOOP") {
      problems.push(`${where} connects a step to itself. Only LOOP may do that.`);
    }
    const key = JSON.stringify([from, to, controlFlowType]);
    if (seen.has(key)) {
      problems.push(`${where} is listed twice.`);
    }
    seen.add(key);
    connections.push({ from, to, controlFlowType, label: asText(item.label) || null });
  });

  if (problems.length > 0) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    map: { ...raw, name, description: asText(raw.description), containers, connections },
  };
}

export const EXAMPLE_FUNCTION_MAP = {
  name: "Save bill",
  description: "What happens when the user saves a bill.",
  containers: [
    { id: "start", title: "START", description: "User clicks Save", containerType: "step", color: "green" },
    {
      id: "check_data",
      title: "Check data",
      description: "Are all required fields filled in and valid?",
      containerType: "decision",
      color: "yellow",
      metadata: { source: "src/bills/validate.ts · validateBill()" },
    },
    {
      id: "check_availability",
      title: "Check availability",
      description: "Are all items on the bill in stock?",
      containerType: "decision",
      color: "yellow",
      metadata: { source: "src/stock/stock.ts · isAvailable()" },
    },
    {
      id: "calculate_total",
      title: "Calculate total",
      description: "Add up the items, tax and discounts.",
      containerType: "step",
      color: "blue",
      metadata: { source: "src/bills/total.ts · calculateTotal()" },
    },
    {
      id: "save_db",
      title: "Save to DB",
      description: "Write the bill and its items in one transaction.",
      containerType: "external",
      color: "orange",
      metadata: { source: "src/bills/repository.ts · saveBill()" },
    },
    { id: "reload", title: "Reload page", description: "Show the saved bill.", containerType: "output", color: "blue" },
    {
      id: "show_errors",
      title: "Show field errors",
      description: "Mark the invalid fields. Nothing is saved.",
      containerType: "output",
      color: "red",
    },
    {
      id: "show_unavailable",
      title: "Show missing items",
      description: "Tell the user which items are not available.",
      containerType: "output",
      color: "red",
    },
    {
      id: "show_save_error",
      title: "Show save error",
      description: "Roll back and keep the form filled in.",
      containerType: "output",
      color: "red",
    },
    { id: "end", title: "END", description: "Done", containerType: "end", color: "gray" },
  ],
  connections: [
    { from: "start", to: "check_data", controlFlowType: "THEN" },
    { from: "check_data", to: "check_availability", controlFlowType: "XOR", label: "valid" },
    { from: "check_data", to: "show_errors", controlFlowType: "XOR", label: "invalid" },
    { from: "check_availability", to: "calculate_total", controlFlowType: "XOR", label: "available" },
    { from: "check_availability", to: "show_unavailable", controlFlowType: "XOR", label: "not available" },
    { from: "calculate_total", to: "save_db", controlFlowType: "THEN" },
    { from: "save_db", to: "reload", controlFlowType: "THEN", label: "saved" },
    { from: "save_db", to: "show_save_error", controlFlowType: "ERROR", label: "save failed" },
    { from: "reload", to: "end", controlFlowType: "THEN" },
    { from: "show_errors", to: "end", controlFlowType: "THEN" },
    { from: "show_unavailable", to: "end", controlFlowType: "THEN" },
    { from: "show_save_error", to: "end", controlFlowType: "THEN" },
  ],
};

const MAP_RULES = `A function map shows what happens, step by step, when one thing is done (for example "save a bill"). It is not a line-by-line translation of code. Its purpose is to make the flow easy to check, so missing or illogical steps stand out.

WHAT TO MAP
- If I point you to existing code, read it first and map what it really does. Follow calls into other functions when they matter to the flow. Do not add steps that are not in the code, and do not hide gaps: if an error is not handled, leave that path out of the map and tell me about it.
- If I describe a new workflow, map what should happen, including what happens when a step fails.
- One map covers one action. If it needs more than about 25 steps, split it into several maps and let a step of the main map open each of them (see metadata.opensMap).

STEPS ("containers")
- Exactly one step titled "START". Nothing may lead back to START.
- Finish every path at a step with containerType "end".
- id: short, unique, snake_case.
- title: 2-4 words, starting with a verb, such as "Check data" or "Save to DB".
- description: one short sentence, at most 90 characters.
- containerType: one of
  step (normal work), decision (a question with several outcomes), input (data comes in), output (something is shown or returned), external (database, API or other system), ai (an AI model is asked), end (the flow stops)
- color: blue = normal, green = START or input, yellow = decision, red = error handling, orange = external system, purple = AI, gray = helper or end
- metadata.source: for existing code, the file and function, such as "src/bills/total.ts · calculateTotal()". Leave it out if there is no code yet. Never guess it.
- For ai steps, metadata also holds what is known of: model, prompt (what the AI is told, shortened to its core), input (what it gets), output (what it returns).
- metadata.opensMap: only when a step is worked out in a map of its own. Write the exact "name" of that map.
- Group several plain actions in a row into one step. Give every decision, loop, external call, AI call and error path its own step.

CONNECTIONS
- controlFlowType: one of
  THEN (next step), XOR (exactly one of the paths is taken), OR (one or more paths), AND (all paths run in parallel), LOOP (goes back to an earlier step), ERROR (taken when the step fails)
- A decision needs at least two outgoing connections, each with a label for its outcome.
- Every XOR, OR, LOOP and ERROR connection needs a label of 1-3 words, such as "valid" or "save failed".
- List the normal, successful path first.
- from and to must be ids of steps in the list.`;

export const AI_INSTRUCTIONS = `Create a function map for FlowChartMaker.

${MAP_RULES}

OUTPUT
- Write one valid JSON object, with no comments. Leave out positions; the app arranges the steps.
- If you can write files, save it as <name>.flow.json, one file per map. Otherwise reply with only the JSON.
- If you noticed gaps or doubtful steps, list them for me outside the JSON file.

EXAMPLE
${JSON.stringify(EXAMPLE_FUNCTION_MAP, null, 2)}

WHAT I WANT MAPPED:
`;

interface ChangeRequest {
  /** The current map as JSON. */
  json: string;
  request: string;
  problems: string[];
  /** Set when the map is linked to a file that the AI can edit directly. */
  filePath?: string;
}

/** What to send an AI so that it changes an existing map instead of writing a new one. */
export function buildChangeRequest({ json, request, problems, filePath }: ChangeRequest): string {
  const sections = [
    "Change an existing function map of FlowChartMaker.",
    MAP_RULES,
    `HOW TO CHANGE THE MAP
- Change only what is asked for below. Leave every other step and connection exactly as it is.
- Keep the id of every step that stays, even when its title changes, so the app can show me what changed.
- The result is the whole map, not only the changed parts.`,
    `OUTPUT
${
  filePath
    ? `- The map is in the file ${filePath}
- If you can edit files, read that file first and change it there. The app shows the change by itself.
- Otherwise reply with only the JSON of the whole map.`
    : "- Reply with only the JSON of the whole map, with no comments."
}
- If something about the request is unclear or makes no sense, tell me outside the JSON.`,
    `CURRENT MAP\n${json.trim()}`,
  ];
  if (problems.length > 0) {
    sections.push(
      `PROBLEMS THE APP FOUND\nFix these too. If one is really a gap in the code, do not hide it: leave it as it is and tell me.\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
    );
  }
  sections.push(`WHAT TO CHANGE:\n${request.trim() || "Fix the problems listed above."}`);
  return `${sections.join("\n\n")}\n`;
}
