import assert from "node:assert/strict";
import { test } from "node:test";
import { NODE_WIDTH } from "../src/lib/flowLayout.ts";
import { AI_INSTRUCTIONS, EXAMPLE_FUNCTION_MAP, buildChangeRequest, parseFunctionMap, type FunctionMap } from "../src/lib/functionMap.ts";
import {
  canonicalMap,
  diffMaps,
  mergeMaps,
  prepareNewMap,
  prepareUpdate,
  syncStep,
  toFunctionMap,
  writeFunctionMap,
  type AppMap,
} from "../src/lib/mapChanges.ts";
import { checkMap } from "../src/lib/mapChecks.ts";
import type { ContainerType, ControlFlowType, FlowConnection, FlowContainer } from "../src/types.ts";

/** Reads JSON the way the app does. */
function read(value: unknown): FunctionMap {
  const result = parseFunctionMap(typeof value === "string" ? value : JSON.stringify(value));
  assert.ok(result.ok, result.ok ? "" : result.problems.join("\n"));
  return result.map;
}
const example = () => read(structuredClone(EXAMPLE_FUNCTION_MAP));

/** Stands in for the database: known ids stay, everything else gets a new one. */
let nextId = 1;
const newId = () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`;
function store(json: string): AppMap {
  const map = JSON.parse(json);
  const isId = (id: unknown) => typeof id === "string" && /^0{8}-/.test(id);
  const ids = new Map<string, string>(map.containers.map((step: { id: string }) => [step.id, isId(step.id) ? step.id : newId()]));
  return {
    workflow: { name: map.name, description: map.description },
    steps: map.containers.map((step: Record<string, never>) => ({
      ...step,
      id: ids.get(step.id)!,
      workflowId: "w",
      parentContainerId: step.parentId ? ids.get(step.parentId)! : null,
      createdAt: "",
      updatedAt: "",
    })) as FlowContainer[],
    connections: map.connections.map((link: Record<string, never>) => ({
      id: isId(link.id) ? link.id : newId(),
      workflowId: "w",
      fromContainerId: ids.get(link.from)!,
      toContainerId: ids.get(link.to)!,
      controlFlowType: link.controlFlowType,
      label: link.label ?? null,
    })) as FlowConnection[],
  };
}
const stored = () => store(prepareNewMap(example()));
const find = (app: AppMap, title: string) => app.steps.find((step) => step.title === title)!;

const step = (id: string, containerType: ContainerType = "step", extra: Partial<FlowContainer> = {}) => ({
  id,
  title: id === "start" ? "START" : id,
  containerType,
  parentContainerId: null,
  metadata: {},
  ...extra,
});
const link = (from: string, to: string, controlFlowType: ControlFlowType = "THEN", label: string | null = null) => ({
  id: `${from}>${to}:${controlFlowType}`,
  fromContainerId: from,
  toContainerId: to,
  controlFlowType,
  label,
});
const idsOf = (...input: Parameters<typeof checkMap>) => checkMap(...input).map((finding) => finding.id).sort();

test("a map that makes sense gets no findings", () => {
  const app = stored();
  assert.deepEqual(checkMap(app.steps, app.connections), []);
  assert.deepEqual(checkMap([step("start")], []), [], "a new map has nothing to check yet");
});

test("finds steps that are lost, stop, or never end", () => {
  const steps = [step("start"), step("check", "decision"), step("save"), step("alone"), step("lost"), step("after"), step("a"), step("b"), step("end", "end")];
  const links = [
    link("start", "check"),
    link("check", "save", "XOR", "ok"),
    link("check", "a", "XOR", "again"),
    link("lost", "after"),
    link("after", "end"),
    link("a", "b"),
    link("b", "a", "LOOP", "retry"),
  ];
  assert.deepEqual(idsOf(steps, links), ["alone:alone", "dead-end:save", "endless:a", "unreachable:lost"]);
});

test("a last step without End is a hint, but a problem when other paths have an End", () => {
  const steps = [step("start"), step("save")];
  assert.deepEqual(checkMap(steps, [link("start", "save")]).map(({ id, level }) => [id, level]), [["dead-end:save", "hint"]]);
  const withEnd = [...steps, step("ask", "decision"), step("end", "end")];
  const links = [link("start", "ask"), link("ask", "save", "XOR", "yes"), link("ask", "end", "XOR", "no")];
  assert.deepEqual(checkMap(withEnd, links).map(({ id, level }) => [id, level]), [["dead-end:save", "problem"]]);
});

test("finds a separate circle nothing leads into, once", () => {
  const steps = [step("start"), step("end", "end"), step("a"), step("b")];
  assert.deepEqual(idsOf(steps, [link("start", "end"), link("a", "b"), link("b", "a", "LOOP", "again")]), ["unreachable:a"]);
});

test("finds decisions and branches that don't add up", () => {
  const steps = [step("start"), step("one", "decision"), step("twins", "decision"), step("many"), step("x"), step("y"), step("end", "end")];
  const links = [
    link("start", "one"),
    link("one", "twins", "XOR", "yes"),
    link("twins", "many", "XOR", "ok"),
    link("twins", "x", "XOR", "OK"),
    link("many", "x"),
    link("many", "y"),
    link("x", "end"),
    link("y", "end"),
    link("y", "x", "LOOP", "back"),
  ];
  assert.deepEqual(idsOf(steps, links), ["many-next:many", "not-a-loop:y>x:LOOP", "one-way:one", "same-text:twins"]);
});

test("gives hints for missing error paths, unnamed outcomes and unmarked loops", () => {
  const steps = [step("start"), step("ask", "decision"), step("db", "external"), step("model", "ai"), step("end", "end")];
  const links = [
    link("start", "ask"),
    link("ask", "db", "XOR", "yes"),
    link("ask", "end", "XOR"),
    link("db", "model"),
    link("model", "end", "XOR", "good"),
    link("model", "ask", "THEN"),
  ];
  const findings = checkMap(steps, links);
  assert.deepEqual(findings.map((finding) => finding.id).sort(), [
    "empty-ai:model",
    "no-error-path:db",
    "no-error-path:model",
    "no-text:ask>end:XOR",
    "unmarked-loop:model>ask:THEN",
  ]);
  assert.ok(findings.every((finding) => finding.level === "hint"));
});

test("steps inside a group belong to the flow of the group", () => {
  const steps = [step("start"), step("box", "group"), step("in", "step", { parentContainerId: "box" }), step("end", "end")];
  assert.deepEqual(idsOf(steps, [link("start", "box"), link("box", "end")]), []);
  assert.deepEqual(idsOf([...steps, step("next", "step", { parentContainerId: "box" })], [link("start", "in"), link("in", "next"), link("next", "end")]), []);
});

test("finds links to maps that are missing, the same, or go in a circle", () => {
  const opens = (name: string) => ({ metadata: { opensMap: name } });
  const steps = [step("start"), step("a", "step", opens("Store")), step("b", "step", opens("nowhere")), step("c", "step", opens("main ")), step("end", "end")];
  const links = [link("start", "a"), link("a", "b"), link("b", "c"), link("c", "end")];
  const maps = [{ name: "Main", opens: [] }, { name: "store", opens: ["Deep"] }, { name: "Deep", opens: ["Main"] }];
  assert.deepEqual(idsOf(steps, links, { mapName: "Main", maps }), ["map-circle:a", "missing-map:b", "opens-itself:c"]);
});

test("a map survives the way out to an AI and back", () => {
  const app = stored();
  assert.deepEqual(read(writeFunctionMap(toFunctionMap(app))).containers.map((item) => item.id), EXAMPLE_FUNCTION_MAP.containers.map((item) => item.id));
  const { changes, json } = prepareUpdate(app, read(writeFunctionMap(toFunctionMap(app))));
  assert.deepEqual(changes, []);
  const again = store(json);
  assert.deepEqual(again.steps.map(({ id, x, y }) => [id, x, y]), app.steps.map(({ id, x, y }) => [id, x, y]));
  assert.deepEqual(again.connections.map((item) => item.id), app.connections.map((item) => item.id));
  assert.equal(canonicalMap(toFunctionMap(again)), canonicalMap(example()));
});

test("steps made in the app get readable ids of their own", () => {
  const app = stored();
  app.steps.push({ ...find(app, "Save to DB"), id: newId(), title: "Größe prüfen!", metadata: {} });
  app.steps.push({ ...find(app, "Save to DB"), id: newId(), title: "Save DB", metadata: { key: "save_db" } });
  const ids = toFunctionMap(app).containers.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes("große_prufen") || ids.includes("gro_e_prufen"), ids.join());
  assert.ok(ids.includes("save_db_2"));
});

test("shows what an AI changed and keeps everything else in place", () => {
  const app = stored();
  find(app, "Calculate total").x = 1000;
  find(app, "Calculate total").y = 700;
  const answer = example();
  const total = answer.containers.find((item) => item.id === "calculate_total")!;
  total.title = "Add up total";
  answer.containers = answer.containers.filter((item) => item.id !== "show_unavailable");
  answer.containers.push({ ...total, id: "send_mail", title: "Send mail", description: "", metadata: {}, containerType: "external" });
  answer.connections = answer.connections.filter((item) => ![item.from, item.to].includes("show_unavailable") && item.from !== "reload");
  answer.connections.push({ from: "reload", to: "send_mail", controlFlowType: "THEN", label: null }, { from: "send_mail", to: "end", controlFlowType: "THEN", label: null });
  answer.connections.find((item) => item.label === "save failed")!.label = "database offline";

  const { changes, json } = prepareUpdate(app, answer);
  assert.deepEqual(changes.map(({ kind, subject, details }) => [kind, subject, details.join()]), [
    ["changed", "Add up total", "Title: Calculate total → Add up total"],
    ["new", "Send mail", ""],
    ["removed", "Show missing items", ""],
    ["changed", "Save to DB → Show save error", "Description: save failed → database offline"],
    ["new", "Reload page → Send mail", ""],
    ["new", "Send mail → END", ""],
    ["removed", "Reload page → END", ""],
  ]);
  const after = store(json);
  const moved = find(after, "Add up total");
  assert.deepEqual([moved.id, moved.x, moved.y], [find(app, "Calculate total").id, 1000, 700]);
  assert.equal(find(after, "Reload page").x, find(app, "Reload page").x);
  const mail = find(after, "Send mail");
  assert.ok(after.steps.every((other) => other === mail || Math.abs(other.x! - mail.x!) >= NODE_WIDTH || Math.abs(other.y! - mail.y!) >= 84), "the new step covers another one");
  assert.equal(after.connections.find((item) => item.label === "database offline")!.id, app.connections.find((item) => item.label === "save failed")!.id);
});

test("recognizes steps by title when an AI made up new ids", () => {
  const answer = example();
  const renamed = new Map(answer.containers.map((item, index) => [item.id, `s${index}`]));
  answer.containers.forEach((item) => (item.id = renamed.get(item.id)!));
  answer.connections.forEach((item) => Object.assign(item, { from: renamed.get(item.from), to: renamed.get(item.to) }));
  assert.deepEqual(diffMaps(example(), answer), []);
});

test("a map nobody moved is arranged again when steps are added", () => {
  const app = stored();
  const answer = example();
  answer.containers.push({ ...answer.containers[3], id: "round", title: "Round total", metadata: {} });
  answer.connections = answer.connections.filter((item) => item.from !== "calculate_total");
  answer.connections.push({ from: "calculate_total", to: "round", controlFlowType: "THEN" }, { from: "round", to: "save_db", controlFlowType: "THEN" });
  const after = store(prepareUpdate(app, answer).json);
  assert.ok(find(after, "Round total").x! > find(after, "Calculate total").x!);
  assert.ok(find(after, "Save to DB").x! > find(after, "Round total").x!, "the following steps make room");
});

test("writing a file keeps its order and what the app doesn't know", () => {
  const raw = structuredClone(EXAMPLE_FUNCTION_MAP) as Record<string, any>;
  raw.owner = "billing team";
  raw.containers.reverse();
  raw.containers[0].ticket = 42;
  const app = store(prepareNewMap(read(raw)));
  find(app, "Save to DB").description = "Write everything.";
  const text = writeFunctionMap(toFunctionMap(app), { previous: JSON.stringify(raw) });
  const written = JSON.parse(text);
  assert.equal(written.owner, "billing team");
  assert.equal(written.containers[0].ticket, 42);
  assert.deepEqual(written.containers.map((item: { id: string }) => item.id), raw.containers.map((item: { id: string }) => item.id));
  assert.ok(!text.includes('"x"') && !text.includes('"key"'));
  assert.equal(canonicalMap(read(text)), canonicalMap(toFunctionMap(app)));
});

test("knows whether the file or the map is newer", () => {
  assert.equal(syncStep("a", "a", "a"), "nothing");
  assert.equal(syncStep("b", "b", "a"), "remember");
  assert.equal(syncStep("b", "a", "a"), "read");
  assert.equal(syncStep("a", "b", "a"), "write");
  assert.equal(syncStep("b", "c", "a"), "merge");
});

test("edits made in the app and by an AI at the same time are both kept", () => {
  const base = canonicalMap(example());
  const mine = example();
  mine.containers.find((item) => item.id === "reload")!.title = "Show bill";
  mine.containers.find((item) => item.id === "save_db")!.title = "My name";
  mine.containers.push({ ...mine.containers[1], id: "mine", title: "Mine" });
  mine.connections = mine.connections.filter((item) => item.from !== "show_errors");
  const theirs = example();
  theirs.containers.find((item) => item.id === "save_db")!.title = "Their name";
  theirs.containers = theirs.containers.filter((item) => item.id !== "show_unavailable");
  theirs.connections = theirs.connections.filter((item) => ![item.from, item.to].includes("show_unavailable"));
  theirs.connections.push({ from: "reload", to: "check_data", controlFlowType: "LOOP", label: "next bill" });

  const merged = mergeMaps(base, mine, theirs);
  const titles = merged.containers.map((item) => item.title);
  assert.ok(titles.includes("Show bill") && titles.includes("Mine") && titles.includes("Their name"));
  assert.ok(!titles.includes("My name") && !titles.includes("Show missing items") && !titles.includes("Reload page"));
  assert.ok(merged.connections.some((item) => item.label === "next bill"));
  assert.ok(!merged.connections.some((item) => item.from === "show_errors" || item.to === "show_unavailable"));
  assert.equal(canonicalMap(mergeMaps(base, example(), theirs)), canonicalMap(theirs));
  assert.equal(canonicalMap(mergeMaps(base, mine, example())), canonicalMap(mine));
});

test("AI steps and map links go through the format unchanged", () => {
  const answer = example();
  const ai = { model: "claude-opus-5-6", prompt: "Summarize the bill", input: "Bill", output: "Text", opensMap: "Ask AI" };
  answer.containers.push({ ...answer.containers[1], id: "ask", title: "Ask", containerType: "ai", color: "purple", metadata: ai });
  assert.deepEqual(find(store(prepareNewMap(read(answer))), "Ask").metadata, { ...ai, key: "ask" });
  const changes = diffMaps(example(), answer, { type: (value) => value.toUpperCase() });
  assert.deepEqual(changes.map((change) => change.subject), ["Ask"]);
  answer.containers.at(-1)!.metadata = { ...ai, prompt: "Summarize the bill for the customer in 2 sentences" };
  const before = example();
  before.containers.push({ ...answer.containers.at(-1)!, containerType: "step", metadata: ai });
  assert.deepEqual(diffMaps(before, answer, { type: (value) => value.toUpperCase() })[0].details, [
    "Type: STEP → AI",
    "Prompt: Summarize the bill for the customer in 2 sentences",
  ]);
});

test("the request for an AI holds the map, the problems and the wish", () => {
  const json = writeFunctionMap(toFunctionMap(stored()));
  const text = buildChangeRequest({ json, request: "Add a mail", problems: ['Nothing leads to "Save".'], filePath: "C:\\maps\\bill.flow.json" });
  for (const part of [json.trim(), '- Nothing leads to "Save".', "C:\\maps\\bill.flow.json", "Keep the id of every step", "containerType: one of"]) {
    assert.ok(text.includes(part), part);
  }
  assert.ok(text.trimEnd().endsWith("Add a mail"));
  const plain = buildChangeRequest({ json, request: "", problems: [] });
  assert.ok(!plain.includes("PROBLEMS THE APP FOUND"));
  assert.ok(AI_INSTRUCTIONS.includes("opensMap") && AI_INSTRUCTIONS.includes("ai (an AI model is asked)"));
});
