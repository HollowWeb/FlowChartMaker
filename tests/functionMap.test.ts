import assert from "node:assert/strict";
import { test } from "node:test";
import { edgeLabelText, edgeLabelWidth, readBranchLabel, writeBranchLabel } from "../src/lib/connections.ts";
import { ARROW_GAP, ARROW_LENGTH, NODE_WIDTH, estimateNodeHeight, layoutFlow, routeEdges, type Rect } from "../src/lib/flowLayout.ts";
import { AI_INSTRUCTIONS, EXAMPLE_FUNCTION_MAP, parseFunctionMap } from "../src/lib/functionMap.ts";

const step = (id: string, extra = {}) => ({ id, title: id === "start" ? "START" : id, containerType: "step", color: "blue", ...extra });
const link = (from: string, to: string, controlFlowType = "THEN") => ({ from, to, controlFlowType });
const problemsOf = (value: unknown) => {
  const result = parseFunctionMap(typeof value === "string" ? value : JSON.stringify(value));
  return result.ok ? [] : result.problems;
};

type Link = ReturnType<typeof link>;

function arrange(ids: string[], links: Link[], height = 120) {
  const positions = layoutFlow(
    ids.map((id) => ({ id, height })),
    links.map((item) => ({ from: item.from, to: item.to, type: item.controlFlowType })),
    "start",
  );
  const rects = new Map<string, Rect>();
  for (const [id, { x, y }] of positions) {
    rects.set(id, { left: x, top: y, right: x + NODE_WIDTH, bottom: y + height });
  }
  assert.equal(rects.size, ids.length);
  return rects;
}

function assertNoOverlap(rects: Map<string, Rect>) {
  const all = [...rects];
  all.forEach(([idA, a], index) => {
    assert.ok(a.left >= 0 && a.top >= 0, `${idA} is off the canvas`);
    for (const [idB, b] of all.slice(index + 1)) {
      const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      assert.ok(apart, `${idA} overlaps ${idB}`);
    }
  });
}

const endsOf = (source: Rect, target: Rect) => ({
  x1: source.right,
  y1: (source.top + source.bottom) / 2,
  x2: target.left,
  y2: (target.top + target.bottom) / 2,
});

const routeLinks = (rects: Map<string, Rect>, links: Link[]) =>
  routeEdges(
    links.map(({ from, to }) => ({ id: `${from}>${to}`, from, to, ...endsOf(rects.get(from)!, rects.get(to)!) })),
    rects,
  );

/** Walks each drawn line and fails when it passes through a step it does not belong to. */
function assertLinesAvoidSteps(rects: Map<string, Rect>, links: Link[]) {
  const routes = routeLinks(rects, links);
  for (const { from, to } of links) {
    const source = rects.get(from)!;
    const target = rects.get(to)!;
    const others = [...rects].filter(([id]) => id !== from && id !== to).map(([, rect]) => rect);
    const ends = endsOf(source, target);
    const { path } = routes.get(`${from}>${to}`)!;
    const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const [endX, endY] = numbers.slice(-2);
    assert.deepEqual(numbers.slice(0, 2), [ends.x1, ends.y1]);
    assert.equal(endX, ends.x2 - ARROW_GAP - ARROW_LENGTH, "the arrow has room before the card");
    assert.ok(Math.abs(endY - ends.y2) <= 1, "the arrow points at the connection point");
    for (let index = 0; index + 3 < numbers.length; index += 2) {
      const [x1, y1, x2, y2] = numbers.slice(index, index + 4);
      for (const rect of [...others, source, target]) {
        for (let t = 0.01; t < 1; t += 0.01) {
          const [x, y] = [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
          const inside = x > rect.left && x < rect.right && y > rect.top && y < rect.bottom;
          assert.ok(!inside, `line ${from} -> ${to} crosses a step`);
        }
      }
    }
  }
}

test("the example given to the AI passes our own checks", () => {
  const json = AI_INSTRUCTIONS.slice(AI_INSTRUCTIONS.indexOf("EXAMPLE\n") + 8, AI_INSTRUCTIONS.indexOf("WHAT I WANT MAPPED"));
  assert.deepEqual(problemsOf(json), []);
});

test("accepts JSON in a Markdown code block and fills in defaults", () => {
  const body = { name: "A", containers: [{ id: "start", title: "START" }, { id: "b", title: "B", containerType: "decision" }], connections: [{ from: "start", to: "b" }] };
  const result = parseFunctionMap(`Here is the map:\n\`\`\`json\n${JSON.stringify(body)}\n\`\`\`\nDone.`);
  assert.ok(result.ok);
  assert.deepEqual(result.map.containers.map((item) => [item.containerType, item.color]), [["step", "green"], ["decision", "yellow"]]);
  assert.equal(result.map.connections[0].controlFlowType, "THEN");
});

test("reports every mistake at once", () => {
  const problems = problemsOf({
    name: "",
    containers: [step("start"), step("a", { containerType: "banana" }), step("a", { color: "pink" })],
    connections: [link("a", "ghost"), link("a", "start", "LOOP"), link("a", "a"), link("start", "a", "GOTO")],
  });
  for (const expected of [/no "name"/, /"banana"/, /"pink"/, /reuses the id/, /does not exist/, /back to START/, /to itself/, /"GOTO"/]) {
    assert.ok(problems.some((problem) => expected.test(problem)), `missing ${expected}`);
  }
  assert.match(problemsOf("{ nope")[0], /not valid JSON/);
  assert.match(problemsOf([])[0], /one object/);
  assert.match(problemsOf({ name: "A", containers: [step("a")] })[0], /no START/);
  assert.match(problemsOf({ name: "A", containers: [] })[0], /no steps/);
});

test("a shared step lands to the right of all its branches", () => {
  const links = [link("start", "check"), link("check", "a"), link("a", "b"), link("b", "end"), link("check", "end", "ERROR")];
  const rects = arrange(["start", "check", "a", "b", "end"], links);
  assertNoOverlap(rects);
  for (const { from, to } of links) {
    assert.ok(rects.get(from)!.right < rects.get(to)!.left, `${from} -> ${to} runs backwards`);
  }
  assertLinesAvoidSteps(rects, links);
});

test("the example keeps its successful path in one straight row, on top", () => {
  const ids = EXAMPLE_FUNCTION_MAP.containers.map((item) => item.id);
  const rects = arrange(ids, EXAMPLE_FUNCTION_MAP.connections);
  assertNoOverlap(rects);
  assertLinesAvoidSteps(rects, EXAMPLE_FUNCTION_MAP.connections);
  const main = ["start", "check_data", "check_availability", "calculate_total", "save_db", "reload", "end"];
  assert.equal(new Set(main.map((id) => rects.get(id)!.top)).size, 1);
  for (const id of ids.filter((item) => !main.includes(item))) {
    assert.ok(rects.get(id)!.top > rects.get("start")!.top, `${id} should be below the main path`);
  }
});

test("loops do not push their target to the right, and go around the steps", () => {
  const links = [link("start", "read"), link("read", "check"), link("check", "save"), link("save", "read", "LOOP"), link("check", "check", "LOOP"), link("save", "end")];
  const rects = arrange(["start", "read", "check", "save", "end"], links);
  assertNoOverlap(rects);
  assert.ok(rects.get("read")!.left < rects.get("check")!.left && rects.get("check")!.left < rects.get("save")!.left);
  assertLinesAvoidSteps(rects, links);
});

test("handles random maps with loops, loose steps and up to 60 steps", () => {
  let seed = 7;
  const random = (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * limit);
  };
  for (let round = 0; round < 60; round += 1) {
    const ids = ["start", ...Array.from({ length: 3 + random(57) }, (_, index) => `n${index}`)];
    const links = new Map<string, Link>();
    for (let index = 0; index < ids.length * 1.4; index += 1) {
      const [from, to] = [ids[random(ids.length)], ids[1 + random(ids.length - 1)]];
      links.set(`${from}>${to}`, link(from, to, from === to ? "LOOP" : "THEN"));
    }
    const rects = arrange(ids, [...links.values()]);
    assertNoOverlap(rects);
    assertLinesAvoidSteps(rects, [...links.values()]);
  }
});

test("long texts make a taller card", () => {
  const short = estimateNodeHeight({ title: "Save", description: "Short" });
  const long = estimateNodeHeight({ title: "Save the bill with all items", description: "x".repeat(90) });
  assert.ok(long > short);
});

const exampleLines = () => {
  const links = EXAMPLE_FUNCTION_MAP.connections.map((item) => link(item.from, item.to, item.controlFlowType));
  const rects = arrange(EXAMPLE_FUNCTION_MAP.containers.map((item) => item.id), links, 84);
  return { links, rects, routes: routeLinks(rects, links) };
};
const cornersOf = (path: string) => [...path.matchAll(/Q (\S+) (\S+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));

test("long lines run below the steps instead of across other lines", () => {
  const { rects, routes } = exampleLines();
  const lowest = Math.max(...[...rects.values()].map((rect) => rect.bottom));
  const detours = [...routes.values()].filter(({ path }) => cornersOf(path).length === 4);
  assert.ok(detours.length > 0);
  for (const { path } of detours) {
    assert.ok(cornersOf(path)[1].y > lowest);
  }
});

test("lines to the same step meet in one shared line and one arrow", () => {
  const { links, routes } = exampleLines();
  const toEnd = links.filter((item) => item.to === "end").map((item) => routes.get(`${item.from}>end`)!.path);
  assert.equal(toEnd.length, 4);
  assert.equal(new Set(toEnd.map((path) => path.split("L").at(-1))).size, 1);
  const lastTurns = toEnd.map(cornersOf).filter((corners) => corners.length > 0).map((corners) => corners.at(-1)!.x);
  assert.equal(new Set(lastTurns).size, 1);
});

test("columns move apart when the text on a straight line needs more room", () => {
  const positions = layoutFlow(
    [{ id: "start", height: 84 }, { id: "next", height: 84 }],
    [{ from: "start", to: "next", type: "THEN", labelWidth: 200 }],
    "start",
  );
  assert.ok(positions.get("next")!.x - positions.get("start")!.x - NODE_WIDTH > 200);

  // Two steps side by side land half a row above and below the one before.
  const halfRow = layoutFlow(
    ["start", "ask", "up", "down", "end"].map((id) => ({ id, height: 84 })),
    [
      { from: "start", to: "up", type: "THEN", labelWidth: 170 },
      { from: "start", to: "down", type: "ERROR", labelWidth: 180 },
      { from: "up", to: "end", type: "THEN" },
      { from: "down", to: "end", type: "THEN", labelWidth: 190 },
    ],
    "start",
  );
  const rects = new Map([...halfRow].map(([id, { x, y }]) => [id, { left: x, top: y, right: x + NODE_WIDTH, bottom: y + 84 }]));
  const link = (from: string, to: string, labelWidth: number) => ({ id: `${from}-${to}`, from, to, labelWidth, ...endsOf(rects.get(from)!, rects.get(to)!) });
  for (const [id, route] of routeEdges([link("start", "up", 170), link("start", "down", 180), link("down", "end", 190)], rects)) {
    assert.ok(route.labelMaxWidth >= 170, `the text on ${id} is cut off at ${route.labelMaxWidth} px`);
  }
});

const twoCards = (dy: number, gap = 140) => {
  const rects = new Map<string, Rect>([
    ["a", { left: 0, top: 200, right: NODE_WIDTH, bottom: 284 }],
    ["b", { left: NODE_WIDTH + gap, top: 200 + dy, right: 2 * NODE_WIDTH + gap, bottom: 284 + dy }],
  ]);
  const route = (labelWidth: number) =>
    routeEdges([{ id: "ab", from: "a", to: "b", labelWidth, ...endsOf(rects.get("a")!, rects.get("b")!) }], rects).get("ab")!;
  return { rects, route };
};

test("a line always ends at the connection point, however little the cards are apart", () => {
  for (let dy = -150; dy <= 150; dy += 1) {
    const { rects, route } = twoCards(dy);
    const { path } = route(60);
    const endY = Number(path.split(" ").at(-1));
    const { y2 } = endsOf(rects.get("a")!, rects.get("b")!);
    assert.ok(Math.abs(endY - y2) <= 1, `${dy} px apart: ends ${endY - y2} px beside the connection point`);
    assert.equal(path.includes("Q"), Math.abs(dy) > 1, `${dy} px apart`);
  }
});

test("a text stays right at its line and never covers a card", () => {
  for (const gap of [90, 140, 300]) {
    for (let dy = -150; dy <= 150; dy += 1) {
      const { rects, route } = twoCards(dy, gap);
      const { path, labelX, labelY, labelMaxWidth } = route(200);
      const ys = [...path.matchAll(/[ML] \S+ (\S+)/g)].map((match) => Number(match[1]));
      const distance = Math.max(Math.min(...ys) - labelY, labelY - Math.max(...ys));
      assert.ok(distance <= 17, `${dy} px apart: the text is ${distance} px away from its line`);
      const half = Math.min(200, labelMaxWidth) / 2;
      assert.ok(half > 30, "the text keeps some room");
      for (const rect of rects.values()) {
        const apart = labelX + half <= rect.left || labelX - half >= rect.right || labelY + 12 <= rect.top || labelY - 12 >= rect.bottom;
        assert.ok(apart, `${dy} px apart, gap ${gap}: the text covers a card`);
      }
    }
  }
});

test("connections without a description show their type, and if/else keeps its path", () => {
  assert.equal(edgeLabelText({ controlFlowType: "THEN", label: null }), "");
  assert.equal(edgeLabelText({ controlFlowType: "ERROR", label: " " }), "error");
  assert.equal(edgeLabelText({ controlFlowType: "XOR", label: "urgent" }), "urgent");
  assert.equal(edgeLabelWidth({ controlFlowType: "THEN" }), 0);
  for (const old of ["ELSE", "false", "F", "else"]) {
    assert.deepEqual(readBranchLabel(old), { path: "else", text: "" });
  }
  for (const old of ["IF", "true", "", null]) {
    assert.deepEqual(readBranchLabel(old), { path: "if", text: "" });
  }
  assert.deepEqual(readBranchLabel("in stock"), { path: "if", text: "in stock" });
  assert.deepEqual(readBranchLabel("free items"), { path: "if", text: "free items" });
  assert.deepEqual(readBranchLabel(writeBranchLabel("else", "not in stock")), { path: "else", text: "not in stock" });
  assert.equal(writeBranchLabel("if", " "), "if");
});
