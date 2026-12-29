import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { edgeLabelWidth } from "../src/lib/connections.ts";
import { NODE_WIDTH, besideStep, estimateNodeHeight, layoutFlow, routeEdges, type Rect } from "../src/lib/flowLayout.ts";
import { EXAMPLE_FUNCTION_MAP, parseFunctionMap } from "../src/lib/functionMap.ts";
import { isUntouched, prepareNewMap } from "../src/lib/mapChanges.ts";
import { DEFAULT_SETTINGS, SPACINGS, TEXT_SIZES, UI_SCALES, parseSettings, setMapSizes, type Spacing, type TextSize } from "../src/lib/settings.ts";

afterEach(() => setMapSizes(DEFAULT_SETTINGS));

const example = () => {
  const result = parseFunctionMap(JSON.stringify(EXAMPLE_FUNCTION_MAP));
  assert.ok(result.ok);
  return result.map;
};
const each = (check: (textSize: TextSize, spacing: Spacing) => void) => {
  for (const textSize of Object.keys(TEXT_SIZES) as TextSize[]) {
    for (const spacing of Object.keys(SPACINGS) as Spacing[]) {
      setMapSizes({ ...DEFAULT_SETTINGS, textSize, spacing });
      check(textSize, spacing);
    }
  }
};

/** The example with its cards and lines, drawn with the sizes that are set. */
function draw() {
  const map = example();
  const heights = new Map(map.containers.map((step) => [step.id, estimateNodeHeight(step)]));
  const positions = layoutFlow(
    map.containers.map((step) => ({ id: step.id, height: heights.get(step.id)! })),
    map.connections.map((link) => ({ from: link.from, to: link.to, type: link.controlFlowType, labelWidth: edgeLabelWidth(link) })),
    "start",
  );
  const cards = new Map<string, Rect>(
    [...positions].map(([id, { x, y }]) => [id, { left: x, top: y, right: x + NODE_WIDTH, bottom: y + heights.get(id)! }]),
  );
  const edges = map.connections.map((link) => {
    const [from, to] = [cards.get(link.from)!, cards.get(link.to)!];
    return { id: `${link.from}>${link.to}`, from: link.from, to: link.to, labelWidth: edgeLabelWidth(link), x1: from.right, y1: (from.top + from.bottom) / 2, x2: to.left, y2: (to.top + to.bottom) / 2 };
  });
  return { cards, edges, routes: routeEdges(edges, cards) };
}

test("settings that are missing, broken or from another version fall back to the usual values", () => {
  for (const text of [null, "", "{", "null", "[]", '{"uiScale":1000,"textSize":"giant","spacing":4}', '{"textSize":"toString"}']) {
    assert.deepEqual(parseSettings(text), DEFAULT_SETTINGS, String(text));
  }
  const chosen = { uiScale: 125, textSize: "large", spacing: "wide" };
  assert.deepEqual(parseSettings(JSON.stringify(chosen)), chosen);
  assert.ok(UI_SCALES.includes(DEFAULT_SETTINGS.uiScale));
});

test("the usual gaps are larger than before, and texts have air on both sides", () => {
  const { cards, edges, routes } = draw();
  assert.ok(cards.get("check_data")!.left - cards.get("start")!.right >= 120);
  for (const edge of edges.filter((item) => item.labelWidth > 0 && item.y1 === item.y2)) {
    assert.ok(edge.x2 - edge.x1 - edge.labelWidth >= 40, `${edge.id} is cramped`);
  }
  assert.ok([...routes.values()].every((route) => route.path));
});

test("with every text size and spacing, no text is cut off or covers a step", () => {
  each((textSize, spacing) => {
    const { cards, edges, routes } = draw();
    const list = [...cards.values()];
    list.forEach((a, index) =>
      list.slice(index + 1).forEach((b) => assert.ok(a.right <= b.left || b.right <= a.left || a.bottom + 40 <= b.top || b.bottom + 40 <= a.top, `${textSize}, ${spacing}: steps too close`)),
    );
    const half = (TEXT_SIZES[textSize].smallLine + 6) / 2;
    for (const edge of edges.filter((item) => item.labelWidth > 0)) {
      const { labelX: x, labelY: y, labelMaxWidth } = routes.get(edge.id)!;
      const where = `${textSize}, ${spacing}: ${edge.id}`;
      assert.ok(labelMaxWidth >= edge.labelWidth, `${where} is cut off`);
      for (const card of list) {
        const covers = x + edge.labelWidth / 2 > card.left && x - edge.labelWidth / 2 < card.right && y + half > card.top && y - half < card.bottom;
        assert.ok(!covers, `${where} covers a step`);
      }
    }
  });
});

test("lines turn in the middle between two columns, whatever the spacing", () => {
  each((textSize, spacing) => {
    const { cards, routes } = draw();
    const middle = (cards.get("check_data")!.right + cards.get("check_availability")!.left) / 2;
    const turn = Number(routes.get("check_data>show_errors")!.path.match(/Q ([\d.]+)/)![1]);
    assert.ok(Math.abs(turn - middle) <= 1, `${textSize}, ${spacing}: turns at ${turn}, the middle is ${middle}`);
  });
});

test("the app recognizes maps it arranged itself, also with other settings and from before", () => {
  const prepared: string[] = [];
  each(() => prepared.push(prepareNewMap(example())));
  setMapSizes(DEFAULT_SETTINGS);
  for (const json of prepared) {
    const map = JSON.parse(json);
    assert.ok(isUntouched(map));
    map.containers[3].x += 30;
    assert.ok(!isUntouched(map), "a step was moved by hand");
  }
});

test("a new step lines up with the column that is already there", () => {
  assert.deepEqual(besideStep({ x: 56, y: 100 }, []), { x: 56 + NODE_WIDTH + SPACINGS.normal.column, y: 100 });
  assert.equal(besideStep({ x: 56, y: 100 }, [{ x: 366, y: 0 }, { x: 56, y: 300 }, { x: 676, y: 0 }]).x, 366);
  assert.equal(besideStep({ x: 56, y: 100 }, [{ x: 520, y: 0 }]).x, 400);
});

test("lines keep some distance to the steps they pass", () => {
  each((textSize, spacing) => {
    const { cards, routes } = draw();
    for (const [id, { path }] of routes) {
      const points = [...path.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
      points.slice(1).forEach((b, index) => {
        const a = points[index];
        if (Math.abs(a.y - b.y) > 0.5) {
          return;
        }
        for (const [name, card] of cards) {
          const passes = Math.min(a.x, b.x) < card.right - 1 && Math.max(a.x, b.x) > card.left + 1;
          const distance = a.y < card.top ? card.top - a.y : a.y - card.bottom;
          assert.ok(!passes || distance >= 20, `${textSize}, ${spacing}: ${id} is ${Math.round(distance)} px from ${name}`);
        }
      });
    }
  });
});
