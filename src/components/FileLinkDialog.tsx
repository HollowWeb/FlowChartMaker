import { useState } from "react";
import type { FunctionMap } from "../lib/functionMap";
import type { MapChange } from "../lib/mapChanges";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { ProblemList } from "./ProblemList";
import { ChangeList } from "./SidePanel";

/** How the linked file is doing. */
export type FileState =
  | { kind: "ok" }
  /** The file changed while a form with unsaved text is open. */
  | { kind: "waiting" }
  | { kind: "problems"; problems: string[] }
  | { kind: "error"; message: string };

export const fileNameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** What choosing a file led to: linked right away, not usable, or different from the map. */
export type LinkResult =
  | { kind: "linked" }
  | { kind: "cancelled" }
  | { kind: "problems"; problems: string[] }
  | { kind: "different"; path: string; map: FunctionMap; changes: MapChange[] };

interface FileLinkDialogProps {
  mapName: string;
  path: string | null;
  state: FileState;
  onChoose: () => Promise<LinkResult>;
  onCreate: () => Promise<LinkResult>;
  /** Settles which version counts when the file and the map differ. */
  onLink: (path: string, map: FunctionMap, use: "file" | "map") => Promise<void>;
  onUnlink: () => void;
  onClose: () => void;
}

export function FileLinkDialog({ mapName, path, state, onChoose, onCreate, onLink, onUnlink, onClose }: FileLinkDialogProps) {
  const [result, setResult] = useState<LinkResult | null>(null);
  const run = async (action: () => Promise<LinkResult>) => {
    const next = await action();
    setResult(next);
    if (next.kind === "linked") {
      onClose();
    }
  };

  if (path) {
    return (
      <Dialog title="Linked file" onClose={onClose}>
        <p className="file-path">{path}</p>
        {state.kind === "ok" ? (
          <p className="hint">{`"${mapName}" and this file stay the same: a change in one shows up in the other. Undo works for both.`}</p>
        ) : null}
        {state.kind === "waiting" ? <p role="status">The file has changed. Save or close the open form to see the change.</p> : null}
        {state.kind === "error" ? (
          <p className="error-text" role="alert">
            {state.message}
          </p>
        ) : null}
        {state.kind === "problems" ? <ProblemList problems={state.problems} action="the map can follow the file" /> : null}
        <div className="actions actions-end">
          <Button
            onClick={() => {
              onUnlink();
              onClose();
            }}
          >
            Stop linking
          </Button>
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        </div>
      </Dialog>
    );
  }

  if (result?.kind === "different") {
    return (
      <Dialog title="The file and the map are different" className="dialog-wide" onClose={onClose}>
        <p>{`Which one do you want to keep? With the version from ${fileNameOf(result.path)}, "${mapName}" changes like this:`}</p>
        <section className="change-preview" aria-label="What changes">
          <ChangeList changes={result.changes} />
        </section>
        <div className="actions actions-end">
          <Button onClick={onClose}>Cancel</Button>
          <Button onClick={() => void onLink(result.path, result.map, "map").then(onClose)}>Keep this map</Button>
          <Button variant="primary" onClick={() => void onLink(result.path, result.map, "file").then(onClose)}>
            Use the file
          </Button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Link to a file" onClose={onClose}>
      <p>
        {`Link "${mapName}" to a JSON file, for example in your code project. When an AI tool changes the file, the map updates by itself. What you change here is saved to the file.`}
      </p>
      {result?.kind === "problems" ? <ProblemList problems={result.problems} action="linking the file" /> : null}
      <div className="actions actions-end">
        <Button onClick={onClose}>Cancel</Button>
        <Button onClick={() => void run(onChoose)}>Choose a file</Button>
        <Button variant="primary" onClick={() => void run(onCreate)}>
          Create a file
        </Button>
      </div>
    </Dialog>
  );
}
