/** What a connection says: its text on the map, how much room that takes, and which path of an if/else step it is. */

import { mapSizes, type MapSizes } from "./settings.ts";

interface Connection {
  label?: string | null;
  controlFlowType: string;
}

/** Shown when a connection has a type but no description. A plain "next step" needs no text. */
const TYPE_NAMES: Record<string, string> = {
  XOR: "choice",
  OR: "option",
  AND: "parallel",
  LOOP: "loop",
  ERROR: "error",
};

export function edgeLabelText({ label, controlFlowType }: Connection): string {
  const text = (label ?? "").trim();
  // Older maps store the two paths of an if/else step in capitals.
  return /^(IF|ELSE)$/.test(text) ? text.toLowerCase() : text || (TYPE_NAMES[controlFlowType] ?? "");
}

/** Longer texts are cut off on the map. */
export const edgeLabelMaxWidth = ({ text }: MapSizes = mapSizes) => Math.round((220 * text.small) / 13);

/** Room the text takes on the map, with its icon and border; 0 without text. Matches .edge-label in style.css. */
export function edgeLabelWidth(
  connection: Connection,
  withIcon = connection.controlFlowType !== "THEN",
  sizes: MapSizes = mapSizes,
): number {
  const text = edgeLabelText(connection);
  const textWidth = Math.ceil((text.length * 6.8 * sizes.text.small) / 13);
  return text ? Math.min(edgeLabelMaxWidth(sizes), textWidth + 18 + (withIcon ? 19 : 0)) : 0;
}

/**
 * An if/else step has two connection points. The text of the connection says which one it uses:
 * "else" or "else: not in stock" leaves from the lower one, everything else from the upper one.
 */
export type BranchPath = "if" | "else";

export function readBranchLabel(label: string | null | undefined): { path: BranchPath; text: string } {
  const match = (label ?? "").trimStart().match(/^(if|true|t|else|false|f)\s*(?::\s*(.*))?$/i);
  if (!match) {
    return { path: "if", text: label ?? "" };
  }
  return { path: /^[ef]/i.test(match[1]) ? "else" : "if", text: match[2] ?? "" };
}

export const writeBranchLabel = (path: BranchPath, text: string) => (text.trim() ? `${path}: ${text}` : path);
