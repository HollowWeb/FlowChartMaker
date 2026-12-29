/**
 * Canvas geometry: where steps go and how lines get around them.
 *
 * The layout reads left to right. The main path (the longest successful route
 * from START) runs straight along the top; side paths hang below it. A step is
 * always placed to the right of everything that leads to it, except loops.
 */

import { edgeLabelMaxWidth } from "./connections.ts";
import { mapSizes, type MapSizes } from "./settings.ts";

export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 84;
export const CANVAS_PADDING = 56;

export interface LayoutNode {
  id: string;
  height: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
  type: string;
  /** Room for the text on the line; columns move apart when it needs more. */
  labelWidth?: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Card height before it is on screen. Matches .node-card in style.css, which cuts descriptions to 2 lines. */
export function estimateNodeHeight(node: { title: string; description: string }, { text }: MapSizes = mapSizes): number {
  const titleLines = Math.max(1, Math.ceil((node.title.length * text.heading) / (18 * 16)));
  const descriptionLines = Math.min(text.descriptionLines, Math.ceil((node.description.length * text.small) / (24 * 13)));
  return Math.max(NODE_HEIGHT, 26 + titleLines * text.titleLine + (descriptionLines > 0 ? 2 + descriptionLines * text.smallLine : 0));
}

/** Where a new step goes beside an existing one. It lines up with a column that is already there. */
export function besideStep(step: Point, others: Iterable<Point>): Point {
  const x = step.x + NODE_WIDTH + mapSizes.spacing.column;
  const distance = (other: Point) => Math.abs(other.x - x);
  const columns = [...others].filter((other) => other.x > step.x + NODE_WIDTH && distance(other) < 60);
  const nearest = columns.sort((a, b) => distance(a) - distance(b))[0];
  return { x: nearest?.x ?? x, y: step.y };
}

/** Splits off the connections that go back to an earlier step, so the rest has no cycles. */
function withoutBackEdges(ids: string[], edges: LayoutEdge[], startId?: string): LayoutEdge[] {
  const outgoing = new Map<string, LayoutEdge[]>(ids.map((id) => [id, []]));
  const hasIncoming = new Set<string>();
  for (const edge of edges) {
    outgoing.get(edge.from)?.push(edge);
    hasIncoming.add(edge.to);
  }
  const state = new Map<string, "open" | "done">();
  const forward: LayoutEdge[] = [];
  const roots = [...(startId ? [startId] : []), ...ids.filter((id) => !hasIncoming.has(id)), ...ids];
  for (const root of roots) {
    if (state.has(root)) {
      continue;
    }
    state.set(root, "open");
    const stack = [{ id: root, next: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const edge = outgoing.get(top.id)?.[top.next];
      if (!edge) {
        state.set(top.id, "done");
        stack.pop();
        continue;
      }
      top.next += 1;
      const seen = state.get(edge.to);
      if (seen === "open") {
        continue; // goes back to a step we are still inside of: a loop
      }
      forward.push(edge);
      if (!seen) {
        state.set(edge.to, "open");
        stack.push({ id: edge.to, next: 0 });
      }
    }
  }
  return forward;
}

/** Keeps the given order and spacing while staying as close as possible to the wanted positions. */
function placeInOrder(items: { wanted: number; height: number; weight: number }[], rowGap: number): number[] {
  const offsets: number[] = [];
  let offset = 0;
  items.forEach((item, index) => {
    if (index > 0) {
      offset += items[index - 1].height / 2 + rowGap + item.height / 2;
    }
    offsets.push(offset);
  });
  const blocks: { sum: number; weight: number; count: number }[] = [];
  items.forEach((item, index) => {
    blocks.push({ sum: (item.wanted - offsets[index]) * item.weight, weight: item.weight, count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const previous = blocks[blocks.length - 2];
      if (previous.sum / previous.weight <= last.sum / last.weight) {
        break;
      }
      blocks.pop();
      previous.sum += last.sum;
      previous.weight += last.weight;
      previous.count += last.count;
    }
  });
  const base = blocks.flatMap((block) => Array<number>(block.count).fill(block.sum / block.weight));
  return base.map((value, index) => value + offsets[index]);
}

export function layoutFlow(
  nodes: LayoutNode[],
  allEdges: LayoutEdge[],
  startId?: string,
  sizes: MapSizes = mapSizes,
): Map<string, Point> {
  const { spacing } = sizes;
  const result = new Map<string, Point>();
  if (nodes.length === 0) {
    return result;
  }
  const ids = nodes.map((node) => node.id);
  const heightById = new Map(nodes.map((node) => [node.id, node.height]));
  const edges = allEdges.filter((edge) => edge.from !== edge.to && heightById.has(edge.from) && heightById.has(edge.to));
  const start = startId && heightById.has(startId) ? startId : undefined;
  const forward = withoutBackEdges(ids, edges, start);

  const outgoing = new Map<string, LayoutEdge[]>(ids.map((id) => [id, []]));
  const neighbours = new Map<string, string[]>(ids.map((id) => [id, []]));
  const waiting = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const edge of forward) {
    outgoing.get(edge.from)?.push(edge);
    neighbours.get(edge.from)?.push(edge.to);
    neighbours.get(edge.to)?.push(edge.from);
    waiting.set(edge.to, (waiting.get(edge.to) ?? 0) + 1);
  }

  // Column = longest way to get there, so shared steps land after all their branches.
  const column = new Map<string, number>(ids.map((id) => [id, 0]));
  const sorted = ids.filter((id) => waiting.get(id) === 0);
  for (let index = 0; index < sorted.length; index += 1) {
    for (const edge of outgoing.get(sorted[index]) ?? []) {
      column.set(edge.to, Math.max(column.get(edge.to) ?? 0, (column.get(sorted[index]) ?? 0) + 1));
      const left = (waiting.get(edge.to) ?? 0) - 1;
      waiting.set(edge.to, left);
      if (left === 0) {
        sorted.push(edge.to);
      }
    }
  }

  const remaining = new Map<string, number>();
  for (const id of [...sorted].reverse()) {
    remaining.set(id, Math.max(0, ...(outgoing.get(id) ?? []).map((edge) => 1 + (remaining.get(edge.to) ?? 0))));
  }
  const mainPath = new Set<string>();
  let current: string | undefined = start ?? sorted[0];
  while (current) {
    mainPath.add(current);
    const options: LayoutEdge[] = outgoing.get(current) ?? [];
    const successful = options.filter((edge) => edge.type !== "ERROR");
    let best: LayoutEdge | undefined;
    for (const edge of successful.length > 0 ? successful : options) {
      if (!best || (remaining.get(edge.to) ?? 0) > (remaining.get(best.to) ?? 0)) {
        best = edge;
      }
    }
    current = best?.to;
  }

  // Each column holds the main step first (null keeps its row free when there is none).
  const lastMainColumn = Math.max(...[...mainPath].map((id) => column.get(id) ?? 0));
  const columns: (string | null)[][] = Array.from({ length: Math.max(...column.values()) + 1 }, () => []);
  columns.forEach((entries, index) => {
    const main = [...mainPath].find((id) => column.get(id) === index);
    if (main) {
      entries.push(main);
    } else if (index < lastMainColumn) {
      entries.push(null);
    }
  });
  for (const id of sorted) {
    if (!mainPath.has(id)) {
      columns[column.get(id) ?? 0].push(id);
    }
  }

  const center = new Map<string, number>();
  const isFixed = (entry: string | null) => entry === null || mainPath.has(entry);
  const place = (entries: (string | null)[]) => {
    const placed = placeInOrder(
      entries.map((entry) => ({
        wanted: entry === null || isFixed(entry) ? 0 : wantedCenter(entry),
        height: entry === null ? 0 : heightById.get(entry) ?? NODE_HEIGHT,
        weight: isFixed(entry) ? 1e6 : 1,
      })),
      spacing.row,
    );
    entries.forEach((entry, index) => {
      if (entry !== null) {
        center.set(entry, isFixed(entry) ? 0 : placed[index]);
      }
    });
  };
  const wantedCenter = (id: string) => {
    const known = (neighbours.get(id) ?? []).map((other) => center.get(other)).filter((value) => value !== undefined);
    return known.length > 0 ? known.reduce((sum, value) => sum + value, 0) / known.length : center.get(id) ?? 0;
  };
  columns.forEach(place);
  for (let sweep = 0; sweep < 8; sweep += 1) {
    for (const entries of sweep % 2 === 0 ? [...columns].reverse() : columns) {
      const wanted = new Map(entries.map((entry) => [entry, entry === null ? 0 : wantedCenter(entry)]));
      const side = entries.filter((entry) => !isFixed(entry));
      side.sort((a, b) => (wanted.get(a) ?? 0) - (wanted.get(b) ?? 0));
      entries.splice(entries.length - side.length, side.length, ...side);
      place(entries);
    }
  }

  // A label sits above a line that is straight or almost straight, so it has to fit between the two cards.
  // The same goes for steps less than a row apart, where there is no free height beside the cards.
  const heightOf = (id: string) => heightById.get(id) ?? NODE_HEIGHT;
  const columnLeft = [CANVAS_PADDING];
  for (let index = 1; index < columns.length; index += 1) {
    const widths = forward
      .filter(
        (edge) =>
          column.get(edge.from) === index - 1 &&
          column.get(edge.to) === index &&
          Math.abs((center.get(edge.from) ?? 0) - (center.get(edge.to) ?? 0)) <
            Math.max(labelOnRun(sizes), (heightOf(edge.from) + heightOf(edge.to)) / 2 + labelHeight(sizes)),
      )
      .map((edge) => edge.labelWidth ?? 0);
    columnLeft.push(columnLeft[index - 1] + NODE_WIDTH + Math.max(spacing.column, ...widths.map((width) => width + 2 * spacing.label + 2)));
  }

  const top = Math.min(...ids.map((id) => (center.get(id) ?? 0) - (heightById.get(id) ?? NODE_HEIGHT) / 2));
  const roomForLoops = forward.length < allEdges.length ? spacing.row : 0;
  for (const id of ids) {
    result.set(id, {
      x: columnLeft[column.get(id) ?? 0],
      y: Math.round((center.get(id) ?? 0) - (heightById.get(id) ?? NODE_HEIGHT) / 2 - top + CANVAS_PADDING + roomForLoops),
    });
  }
  return result;
}

export interface EdgeEnds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface EdgeRequest extends EdgeEnds {
  id: string;
  from: string;
  to: string;
  /** Room for the text on the line; 0 or missing when it has none. */
  labelWidth?: number;
}

export interface EdgeRoute {
  path: string;
  labelX: number;
  labelY: number;
  /** The text is cut off here, so it never runs into a card. */
  labelMaxWidth: number;
}

/** The arrow stops this far before the card, which leaves room for the connection point on its edge. */
export const ARROW_GAP = 8;
export const ARROW_LENGTH = 10;
const CORNER_RADIUS = 12;
/** Lines turn in the middle of the space beside a card, within these limits. */
const TURN_DISTANCE = { min: 45, max: 130 };
/** Lines run in the middle between two rows, within these limits. */
const LANE_CLEARANCE = { min: 22, max: 44 };
/** Turns side by side, for lines that have nothing to do with each other. */
const TURN_OFFSETS = [0, -12, 12, -24, 24];
/** A line is straight when both connection points are level. Anything less than this is only rounding. */
const STRAIGHT_TOLERANCE = 1;
/** Matches .edge-label in style.css. */
const labelHeight = ({ text }: MapSizes = mapSizes) => text.smallLine + 6;
/** Space between a text and the cards beside it. */
const LABEL_MARGIN = 5;
/** Distance from a flat line to the middle of the text above or below it. */
const labelDistance = () => labelHeight() / 2 + 5;
/** An upright line of this length has room for a text between its two corners. */
const labelOnRun = (sizes?: MapSizes) => labelHeight(sizes) + 2 * CORNER_RADIUS;
/** Room for the "Edit" hint on lines without a text. */
const EMPTY_LABEL_WIDTH = 64;
const LANE_SPACING = 14;
const CARD_CLEARANCE = 8;
/** How far a line may go out of its way, in pixels, to avoid each of these. */
const COST = { turn: 10, nearCard: 120, crossing: 160, sharedLine: 600, card: 3000 };

interface Segment {
  a: Point;
  b: Point;
}

interface RoutedEdge {
  edge: EdgeRequest;
  points: Point[];
  segments: Segment[];
}

function toSegments(points: Point[]): Segment[] {
  return points.slice(1).map((b, index) => ({ a: points[index], b }));
}

function roundedPath(points: Point[]): string {
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const [before, corner, after] = [points[index - 1], points[index], points[index + 1]];
    const toCorner = Math.hypot(corner.x - before.x, corner.y - before.y);
    const fromCorner = Math.hypot(after.x - corner.x, after.y - corner.y);
    const radius = Math.min(CORNER_RADIUS, toCorner / 2, fromCorner / 2);
    if (radius < 0.5) {
      path += ` L ${corner.x} ${corner.y}`;
      continue;
    }
    const enter = { x: corner.x + ((before.x - corner.x) / toCorner) * radius, y: corner.y + ((before.y - corner.y) / toCorner) * radius };
    const leave = { x: corner.x + ((after.x - corner.x) / fromCorner) * radius, y: corner.y + ((after.y - corner.y) / fromCorner) * radius };
    path += ` L ${enter.x} ${enter.y} Q ${corner.x} ${corner.y} ${leave.x} ${leave.y}`;
  }
  const last = points[points.length - 1];
  return `${path} L ${last.x} ${last.y}`;
}

/** The line that follows the mouse while a new connection is being dragged. */
export function previewPath({ x1, y1, x2, y2 }: EdgeEnds): string {
  const middle = (x1 + x2) / 2;
  return roundedPath([{ x: x1, y: y1 }, { x: middle, y: y1 }, { x: middle, y: y2 }, { x: x2, y: y2 }]);
}

const overlap = (a1: number, a2: number, b1: number, b2: number) =>
  Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2));

const isWithin = (value: number, a: number, b: number) => value > Math.min(a, b) && value < Math.max(a, b);

const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.max(min, Math.min(max, value));

/** Half of the free width beside a card, up to the next card on that side. */
function turnDistance(x: number, side: "left" | "right", cards: Iterable<Rect>): number {
  let free = Number.POSITIVE_INFINITY;
  for (const card of cards) {
    const distance = side === "right" ? card.left - x : x - card.right;
    free = distance > 0 ? Math.min(free, distance) : free;
  }
  return clamp((Number.isFinite(free) ? free : mapSizes.spacing.column) / 2, TURN_DISTANCE);
}

/** Half of the free height above or below a card, up to the next card in the same place. */
function laneClearance(card: Rect, side: "above" | "below", cards: Iterable<Rect>): number {
  let free = Number.POSITIVE_INFINITY;
  for (const other of cards) {
    const distance = side === "below" ? other.top - card.bottom : card.top - other.bottom;
    free = distance > 0 && overlap(card.left, card.right, other.left, other.right) > 0 ? Math.min(free, distance) : free;
  }
  return clamp((Number.isFinite(free) ? free : mapSizes.spacing.row) / 2, LANE_CLEARANCE);
}

/** Lines may join when they leave the same connection point or lead to the same step. */
const mayJoin = (a: EdgeRequest, b: EdgeRequest) => a.to === b.to || (a.from === b.from && a.y1 === b.y1);

/** What one new line has to deal with: all cards, and the lines it must not be mixed up with. */
interface Surroundings {
  edge: EdgeRequest;
  cards: [string, Rect][];
  flat: Segment[];
  upright: Segment[];
}

/** What it costs to go straight from `a` to `b`: the distance plus everything that makes the line harder to read. */
function costOfSegment(a: Point, b: Point, { edge, cards, flat, upright }: Surroundings, isFirst: boolean, isLast: boolean, limit: number) {
  if (a.x === b.x && a.y === b.y) {
    return 0;
  }
  const isFlat = a.y === b.y;
  const [left, right] = a.x < b.x ? [a.x, b.x] : [b.x, a.x];
  const [top, bottom] = a.y < b.y ? [a.y, b.y] : [b.y, a.y];
  let cost = COST.turn + right - left + bottom - top;
  for (const [id, card] of cards) {
    if (
      right > card.left - CARD_CLEARANCE &&
      left < card.right + CARD_CLEARANCE &&
      bottom > card.top - CARD_CLEARANCE &&
      top < card.bottom + CARD_CLEARANCE &&
      // The ends touch their own cards; everything else keeps its distance.
      !(isFirst && id === edge.from) &&
      !(isLast && id === edge.to)
    ) {
      cost += COST.card;
      if (cost >= limit) {
        return cost;
      }
    }
  }
  for (const other of isFlat ? flat : upright) {
    const isBeside = isFlat
      ? Math.abs(other.a.y - a.y) < 10 && overlap(left, right, other.a.x, other.b.x) > -CARD_CLEARANCE
      : Math.abs(other.a.x - a.x) < 10 && overlap(top, bottom, other.a.y, other.b.y) > -CARD_CLEARANCE;
    cost += isBeside ? COST.sharedLine : 0;
  }
  for (const other of isFlat ? upright : flat) {
    const isCrossed = isFlat
      ? other.a.x > left && other.a.x < right && isWithin(a.y, other.a.y, other.b.y)
      : other.a.y > top && other.a.y < bottom && isWithin(a.x, other.a.x, other.b.x);
    cost += isCrossed ? COST.crossing : 0;
  }
  return cost;
}

/** Finds the easiest line to read: straight, with one step up or down, or around the cards along a free lane. */
function findLine(edge: EdgeRequest, cards: Map<string, Rect>, routed: RoutedEdge[], isBranch: boolean): Point[] {
  const { x1, y1, x2, y2 } = edge;
  const endX = x2 - ARROW_GAP - ARROW_LENGTH;
  const start = { x: x1, y: y1 };
  const foreign = routed.filter((other) => !mayJoin(edge, other.edge)).flatMap((other) => other.segments);
  const around: Surroundings = {
    edge,
    cards: [...cards],
    flat: foreign.filter(({ a, b }) => a.y === b.y),
    upright: foreign.filter(({ a, b }) => a.y !== b.y),
  };
  let best: Point[] = [];
  let bestCost = Number.POSITIVE_INFINITY;
  const consider = (points: Point[], extra = 0) => {
    let cost = extra;
    for (let index = 1; index < points.length && cost < bestCost; index += 1) {
      cost += costOfSegment(points[index - 1], points[index], around, index === 1, index === points.length - 1, bestCost - cost);
    }
    if (cost < bestCost) {
      best = points;
      bestCost = cost;
    }
  };

  const [turnOut, turnIn] = [turnDistance(x1, "right", cards.values()), turnDistance(x2, "left", cards.values())];
  const room = endX - x1;
  if (room >= 12 && Math.abs(y1 - y2) <= STRAIGHT_TOLERANCE) {
    consider([start, { x: endX, y: y1 }]);
  }
  if (room >= 16) {
    const near = x1 + (room >= turnOut + CORNER_RADIUS ? turnOut : room / 2);
    const far = Math.max(near, x2 - turnIn);
    // Branches part right after their step; lines that meet do so right before the step they lead to.
    for (const middle of new Set(isBranch ? [near, far] : [far, near])) {
      for (const offset of TURN_OFFSETS) {
        const x = middle + offset;
        if (x >= x1 + 8 && x <= endX - 4) {
          consider([start, { x, y: y1 }, { x, y: y2 }, { x: endX, y: y2 }], Math.abs(offset));
        }
      }
    }
  }

  const [exitX, entryX] = [x1 + turnOut, x2 - turnIn];
  const [from, to] = [Math.min(exitX, entryX), Math.max(exitX, entryX)];
  const inTheWay = around.cards.filter(([, card]) => card.right > from - CARD_CLEARANCE && card.left < to + CARD_CLEARANCE);
  const lanes = new Set<number>();
  for (const [, card] of inTheWay) {
    const above = card.top - laneClearance(card, "above", cards.values());
    const below = card.bottom + laneClearance(card, "below", cards.values());
    for (let step = 0; step < 8; step += 1) {
      for (const y of [above - step * LANE_SPACING, below + step * LANE_SPACING]) {
        if (inTheWay.every(([, other]) => y <= other.top - CARD_CLEARANCE || y >= other.bottom + CARD_CLEARANCE)) {
          lanes.add(y);
        }
      }
    }
  }
  // The way to and from a lane does not depend on each other, so the best turn is chosen for each side alone.
  const bestTurn = (middle: number, costAt: (x: number) => number) => {
    let [turn, cost] = [middle, Number.POSITIVE_INFINITY];
    for (const offset of TURN_OFFSETS) {
      const next = costAt(middle + offset) + Math.abs(offset);
      if (next < cost) {
        [turn, cost] = [middle + offset, next];
      }
      if (offset === 0 && cost < COST.crossing + 90) {
        break;
      }
    }
    return turn;
  };
  /** Lanes need some air to the steps along them, unless there is no better way. */
  const tooNear = (y: number) =>
    inTheWay.some(([, card]) => y > card.top - LANE_CLEARANCE.min && y < card.bottom + LANE_CLEARANCE.min) ? COST.nearCard : 0;
  const height = (y: number) => Math.abs(y - y1) + Math.abs(y - y2);
  for (const y of [...lanes].sort((a, b) => height(a) - height(b))) {
    const least = height(y) + to - from;
    if (least >= bestCost) {
      break; // even without any obstacle this and all later lanes are worse
    }
    const nearness = tooNear(y);
    if (height(y) + nearness + costOfSegment({ x: from, y }, { x: to, y }, around, false, false, bestCost) >= bestCost) {
      continue;
    }
    const straightDown = (x: number, end: number) => costOfSegment({ x, y: end }, { x, y }, around, false, false, bestCost) - Math.abs(y - end);
    const exit = bestTurn(exitX, (x) => straightDown(x, y1) + costOfSegment(start, { x, y: y1 }, around, true, false, bestCost));
    const entry = bestTurn(entryX, (x) => straightDown(x, y2) + costOfSegment({ x, y: y2 }, { x: endX, y: y2 }, around, false, true, bestCost));
    consider(
      [start, { x: exit, y: y1 }, { x: exit, y }, { x: entry, y }, { x: entry, y: y2 }, { x: endX, y: y2 }],
      nearness + Math.abs(exit - exitX) + Math.abs(entry - entryX),
    );
  }
  return best;
}

/** Puts the text on its line, or right above or below it, where it covers no card, no other text and no other line. */
function placeLabel(line: RoutedEdge, routed: RoutedEdge[], cards: Map<string, Rect>, taken: Rect[]) {
  const { edge, points } = line;
  const width = edge.labelWidth || EMPTY_LABEL_WIDTH;
  const source = cards.get(edge.from);
  const target = cards.get(edge.to);
  const options: Point[] = [];
  const [, second, third] = points;
  if (points.length <= 4) {
    const middle = (edge.x1 + edge.x2) / 2;
    const ys = points.map((point) => point.y);
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    if (points.length === 4 && bottom - top >= labelOnRun() && source && target) {
      const down = third.y > second.y;
      // In the middle between the rows, so all texts of a row line up.
      const between = Math.max(0, down ? target.top - source.bottom : source.top - target.bottom) / 2 || LANE_CLEARANCE.max;
      const gapAt = (card: Rect, side: "above" | "below") => Math.min(between, laneClearance(card, side, cards.values()));
      const beforeTarget = down ? target.top - gapAt(target, "above") : target.bottom + gapAt(target, "below");
      const afterSource = down ? source.bottom + gapAt(source, "below") : source.top - gapAt(source, "above");
      const isBranch = routed.some((other) => other !== line && other.edge.from === edge.from);
      for (const y of [...(isBranch ? [beforeTarget, afterSource] : [afterSource, beforeTarget]), (top + bottom) / 2]) {
        if (y >= top + labelOnRun() / 2 && y <= bottom - labelOnRun() / 2) {
          options.push({ x: second.x, y });
        }
      }
    }
    options.push({ x: middle, y: top - labelDistance() }, { x: middle, y: bottom + labelDistance() });
  } else {
    const laneEnd = points[3];
    const toward = Math.sign(laneEnd.x - third.x) || 1;
    const middle = { x: (third.x + laneEnd.x) / 2, y: third.y };
    const afterTurn = { x: third.x + toward * (width / 2 + 20), y: third.y };
    options.push(...(Math.abs(laneEnd.x - third.x) > width + 40 ? [afterTurn, middle] : [middle]));
    options.push({ x: second.x, y: (second.y + third.y) / 2 });
  }

  const boxAt = ({ x, y }: Point, boxWidth = width): Rect => ({
    left: x - boxWidth / 2,
    top: y - labelHeight() / 2,
    right: x + boxWidth / 2,
    bottom: y + labelHeight() / 2,
  });
  const covers = (box: Rect, other: Rect) =>
    overlap(box.left, box.right, other.left, other.right) > 0 && overlap(box.top, box.bottom, other.top, other.bottom) > 0;
  let best = options[0];
  let bestCost = Number.POSITIVE_INFINITY;
  options.forEach((option, index) => {
    const box = boxAt(option);
    let cost = index;
    for (const card of cards.values()) {
      cost += covers(box, card) ? 100 : 0;
    }
    for (const other of taken) {
      cost += covers(box, other) ? 100 : 0;
    }
    for (const other of routed) {
      for (const { a, b } of other === line ? [] : other.segments) {
        const segment = { left: Math.min(a.x, b.x) - 1, right: Math.max(a.x, b.x) + 1, top: Math.min(a.y, b.y) - 1, bottom: Math.max(a.y, b.y) + 1 };
        cost += covers(box, segment) ? 10 : 0;
      }
    }
    if (cost < bestCost) {
      best = option;
      bestCost = cost;
    }
  });

  let maxWidth = edgeLabelMaxWidth();
  for (const card of cards.values()) {
    const room = Math.max(card.left - best.x, best.x - card.right) - LABEL_MARGIN;
    if (room > 0 && covers(boxAt(best, edgeLabelMaxWidth()), card)) {
      maxWidth = Math.min(maxWidth, 2 * room);
    }
  }
  if (edge.labelWidth) {
    taken.push(boxAt(best, Math.min(width, maxWidth)));
  }
  return { labelX: best.x, labelY: best.y, labelMaxWidth: maxWidth };
}

/** Finds a path for every line. Short lines go first, so longer ones run around the outside of them. */
export function routeEdges(edges: EdgeRequest[], cards: Map<string, Rect>): Map<string, EdgeRoute> {
  const routed: RoutedEdge[] = [];
  const span = (edge: EdgeRequest) => Math.abs(edge.x2 - edge.x1) + Math.abs(edge.y2 - edge.y1);
  for (const edge of [...edges].sort((a, b) => span(a) - span(b))) {
    const isBranch = edges.some((other) => other !== edge && other.from === edge.from);
    const points = findLine(edge, cards, routed, isBranch);
    if (points.length > 0) {
      routed.push({ edge, points, segments: toSegments(points) });
    }
  }
  const taken: Rect[] = [];
  return new Map(
    routed.map((line) => [line.edge.id, { path: roundedPath(line.points), ...placeLabel(line, routed, cards, taken) }]),
  );
}
