import { readBranchLabel, writeBranchLabel, type BranchPath } from "../lib/connections";
import type { ControlFlowType, FlowConnection } from "../types";
import { Button } from "./Button";
import { Icon, iconForConnection } from "./Icon";

export interface ConnectionDraft {
  id: string;
  controlFlowType: ControlFlowType;
  label: string;
}

interface ConnectionFormProps {
  connection: FlowConnection;
  fromTitle: string;
  toTitle: string;
  /** Lines from an if/else step leave from its "if" or its "else" point. */
  fromIfElse: boolean;
  /** The text does not fit between the two steps. */
  isCutOff: boolean;
  dirty: boolean;
  draft: ConnectionDraft;
  onChange: (draft: ConnectionDraft) => void;
  types: ControlFlowType[];
  typeLabels: Record<ControlFlowType, string>;
  isTypeAllowed: (type: ControlFlowType) => boolean;
  onSave: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function ConnectionForm({
  connection,
  fromTitle,
  toTitle,
  fromIfElse,
  isCutOff,
  dirty,
  draft,
  onChange,
  types,
  typeLabels,
  isTypeAllowed,
  onSave,
  onDelete,
  onClose,
}: ConnectionFormProps) {
  const branch = readBranchLabel(draft.label);
  const icon = iconForConnection(connection.controlFlowType);

  return (
    <form
      className="step-form"
      aria-label="Connection details"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="step-form-head">
        <Icon name={icon.name} size={22} className={icon.className} />
        <h2 title={`${fromTitle} → ${toTitle}`}>{`${fromTitle} → ${toTitle}`}</h2>
        <Button variant="danger" onClick={onDelete}>
          Delete
        </Button>
        <Button variant="primary" type="submit" disabled={!dirty}>
          Save
        </Button>
        <Button variant="quiet" icon="close" aria-label="Close details" onClick={onClose} />
      </div>
      <div className="form-grid">
        {fromIfElse ? (
          <label>
            Path
            <select
              value={branch.path}
              onChange={(event) => onChange({ ...draft, label: writeBranchLabel(event.target.value as BranchPath, branch.text) })}
            >
              <option value="if">If: upper point</option>
              <option value="else">Else: lower point</option>
            </select>
          </label>
        ) : null}
        <label className={fromIfElse ? undefined : "span-2"}>
          Description
          <input
            value={fromIfElse ? branch.text : draft.label}
            placeholder="When is this path taken?"
            onChange={(event) =>
              onChange({ ...draft, label: fromIfElse ? writeBranchLabel(branch.path, event.target.value) : event.target.value })
            }
          />
        </label>
        <label>
          Type
          <select
            value={draft.controlFlowType}
            onChange={(event) => onChange({ ...draft, controlFlowType: event.target.value as ControlFlowType })}
          >
            {types.map((type) => (
              <option key={type} value={type} disabled={!isTypeAllowed(type)}>
                {typeLabels[type]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {isCutOff ? <p className="hint">The description is cut off on the map. Move the steps apart, or use Arrange steps.</p> : null}
    </form>
  );
}
