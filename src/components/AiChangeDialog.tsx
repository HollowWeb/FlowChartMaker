import { useMemo, useState } from "react";
import { parseFunctionMap, type FunctionMap } from "../lib/functionMap";
import type { MapChange } from "../lib/mapChanges";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { ProblemList } from "./ProblemList";
import { ChangeList } from "./SidePanel";

interface AiChangeDialogProps {
  mapName: string;
  problemCount: number;
  /** Opened from the check: the problems are the reason for asking. */
  fixProblems: boolean;
  /** Name of the file the map is linked to. */
  fileName: string | null;
  changesOf: (map: FunctionMap) => MapChange[];
  onCopy: (request: string, withProblems: boolean) => void;
  onOpenFile: () => Promise<string | null>;
  onApply: (map: FunctionMap) => void;
  onClose: () => void;
}

/** Asks an AI to change the map: copy the request, paste the answer, see what would change, then apply it. */
export function AiChangeDialog({
  mapName,
  problemCount,
  fixProblems,
  fileName,
  changesOf,
  onCopy,
  onOpenFile,
  onApply,
  onClose,
}: AiChangeDialogProps) {
  const [request, setRequest] = useState("");
  const [withProblems, setWithProblems] = useState(fixProblems);
  const [answer, setAnswer] = useState("");
  const result = useMemo(() => (answer.trim() ? parseFunctionMap(answer) : null), [answer]);
  const changes = useMemo(() => (result?.ok ? changesOf(result.map) : []), [result, changesOf]);
  const includesProblems = withProblems && problemCount > 0;

  return (
    <Dialog title={`Change "${mapName}" with AI`} className="dialog-wide" onClose={onClose}>
      <label>
        What should change?
        <textarea
          rows={3}
          value={request}
          onChange={(event) => setRequest(event.target.value)}
          placeholder="Such as: send the customer an email after the bill is saved"
        />
      </label>
      {problemCount > 0 ? (
        <label className="check-field">
          <input type="checkbox" checked={withProblems} onChange={(event) => setWithProblems(event.target.checked)} />
          {problemCount === 1 ? "Also ask to fix the 1 point the map check found" : `Also ask to fix the ${problemCount} points the map check found`}
        </label>
      ) : null}
      <div className="actions">
        <Button variant={result ? "secondary" : "primary"} disabled={!request.trim() && !includesProblems} onClick={() => onCopy(request, includesProblems)}>
          Copy for AI
        </Button>
      </div>
      <p className="hint">
        {fileName
          ? `Paste it into your AI. If the AI can edit files, it changes ${fileName} and the map updates by itself. Otherwise paste its answer here.`
          : "Paste it into your AI. The map and the rules are included. Then paste the answer here."}
      </p>
      <label>
        Answer from the AI
        <textarea
          className="code-field code-field-small"
          spellCheck={false}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          placeholder="Paste the JSON here, or open the file"
        />
      </label>
      {result && !result.ok ? <ProblemList problems={result.problems} action="applying it" /> : null}
      {result?.ok ? (
        changes.length > 0 ? (
          <section className="change-preview" aria-label="What changes">
            <h3>What changes</h3>
            <ChangeList changes={changes} />
          </section>
        ) : (
          <p role="status">This answer is the same as your map, so there is nothing to change.</p>
        )
      ) : null}
      <div className="actions">
        <Button
          onClick={async () => {
            const text = await onOpenFile();
            if (text != null) {
              setAnswer(text);
            }
          }}
        >
          Open JSON file
        </Button>
        <span className="spacer" />
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!result?.ok || changes.length === 0} onClick={() => result?.ok && onApply(result.map)}>
          Apply changes
        </Button>
      </div>
    </Dialog>
  );
}
