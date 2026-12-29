import type { Workflow } from "../types";
import type { Finding } from "../lib/mapChecks";
import { Button } from "./Button";
import { fileNameOf, type FileState } from "./FileLinkDialog";
import { Icon } from "./Icon";
import { Menu, MenuItem } from "./Menu";
import { FindingIcon } from "./SidePanel";

interface EditorHeaderProps {
  projectName: string;
  selectedWorkflow: Workflow | null;
  workflows: Workflow[];
  saveState: "saving" | "saved" | "error";
  canRetrySave: boolean;
  /** Map to go back to after opening one from a step. */
  previousMapName: string | null;
  filePath: string | null;
  fileState: FileState;
  findings: Finding[];
  checkOpen: boolean;
  onBack: () => void;
  onBackToMap: () => void;
  onSelectWorkflow: (workflowId: string) => void;
  onCreateWorkflow: () => void;
  onRenameWorkflow: () => void;
  onDeleteWorkflow: () => void;
  onRetrySave: () => void;
  onFileLink: () => void;
  onToggleCheck: () => void;
  onChangeWithAi: () => void;
  onExport: () => void;
  onImport: () => void;
  onSettings: () => void;
}

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? "" : "s"}`;

export function EditorHeader({
  projectName,
  selectedWorkflow,
  workflows,
  saveState,
  canRetrySave,
  previousMapName,
  filePath,
  fileState,
  findings,
  checkOpen,
  onBack,
  onBackToMap,
  onSelectWorkflow,
  onCreateWorkflow,
  onRenameWorkflow,
  onDeleteWorkflow,
  onRetrySave,
  onFileLink,
  onToggleCheck,
  onChangeWithAi,
  onExport,
  onImport,
  onSettings,
}: EditorHeaderProps) {
  const problems = findings.filter((finding) => finding.level === "problem").length;
  const hints = findings.length - problems;
  const fileHasTrouble = fileState.kind === "problems" || fileState.kind === "error";
  return (
    <header className="editor-header">
      <Button icon="back" aria-label="Back to projects" onClick={onBack} />
      <h1 className="editor-title">
        <Menu
          label={selectedWorkflow ? `${selectedWorkflow.name}, switch map` : "Choose a map"}
          trigger={
            <>
              <span className="editor-title-name">{selectedWorkflow?.name ?? "No map yet"}</span>
              <Icon name="down" />
            </>
          }
          triggerClassName="btn btn-secondary editor-title-btn"
        >
          <p className="menu-heading">{`Maps in ${projectName}`}</p>
          {workflows.map((workflow) => (
            <MenuItem
              key={workflow.id}
              icon="arrange"
              className={workflow.id === selectedWorkflow?.id ? "is-current" : ""}
              aria-current={workflow.id === selectedWorkflow?.id ? "true" : undefined}
              onClick={() => onSelectWorkflow(workflow.id)}
            >
              {workflow.name}
            </MenuItem>
          ))}
          <MenuItem icon="plus" onClick={onCreateWorkflow}>
            New map
          </MenuItem>
          {selectedWorkflow ? (
            <>
              <hr className="menu-divider" />
              <MenuItem icon="edit" onClick={onRenameWorkflow}>
                Rename this map
              </MenuItem>
              <MenuItem icon="link" onClick={onFileLink}>
                {filePath ? "Linked file" : "Link to a file"}
              </MenuItem>
              <MenuItem icon="trash" danger onClick={onDeleteWorkflow}>
                Delete this map
              </MenuItem>
            </>
          ) : null}
        </Menu>
      </h1>
      {previousMapName ? (
        <Button className="back-to-map" title={`Back to ${previousMapName}`} onClick={onBackToMap}>
          <Icon name="back" />
          <span>{`Back to ${previousMapName}`}</span>
        </Button>
      ) : null}
      {saveState === "error" ? (
        <span className="save-status save-status-error" role="status">
          <Icon name="error" />
          Not saved
          {canRetrySave ? <Button onClick={onRetrySave}>Try again</Button> : null}
        </span>
      ) : (
        <span className="save-status" role="status">
          <Icon name="check" />
          {saveState === "saving" ? "Saving" : "Saved"}
        </span>
      )}
      {filePath ? (
        <button
          type="button"
          className={`btn btn-quiet file-status ${fileHasTrouble ? "btn-danger" : ""}`}
          title={filePath}
          aria-label={`Linked file ${fileNameOf(filePath)}${fileHasTrouble ? ", needs attention" : ""}`}
          onClick={onFileLink}
        >
          <Icon name={fileHasTrouble ? "error" : "link"} />
          <span>{fileState.kind === "waiting" ? "File changed, save first" : fileNameOf(filePath)}</span>
        </button>
      ) : null}
      <span className="spacer" />
      {selectedWorkflow ? (
        <>
          <Button className="check-button" aria-pressed={checkOpen} onClick={onToggleCheck}>
            {findings.length > 0 ? <FindingIcon level={problems > 0 ? "problem" : "hint"} /> : <Icon name="check" className="tone-green" />}
            {problems > 0 ? count(problems, "problem") : hints > 0 ? count(hints, "hint") : "No problems"}
          </Button>
          <Button icon="ai" onClick={onChangeWithAi}>
            Change with AI
          </Button>
        </>
      ) : null}
      <Button onClick={onExport} disabled={!selectedWorkflow}>
        Export
      </Button>
      <Button onClick={onImport}>Import</Button>
      <Button icon="settings" aria-label="Settings" title="Settings" onClick={onSettings} />
    </header>
  );
}
