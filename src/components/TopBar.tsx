type AppView = "projects" | "editor";
import { Button } from "./Button";

interface TopBarProps {
  view: AppView;
  selectedProjectName: string;
  selectedWorkflowName: string;
  busy: boolean;
  saveState: "saving" | "saved" | "error";
  canRetrySave: boolean;
  lastSavedAt: number | null;
  onBackToProjects: () => void;
  onSync: () => void;
  onRetryAutosave: () => void;
  onOpenImportExport: () => void;
}

export function TopBar({
  view,
  selectedProjectName,
  selectedWorkflowName,
  busy,
  saveState,
  canRetrySave,
  lastSavedAt,
  onBackToProjects,
  onSync,
  onRetryAutosave,
  onOpenImportExport,
}: TopBarProps) {
  const saveLabel =
    saveState === "saving" ? "Saving..." : saveState === "error" ? "Save failed" : lastSavedAt ? "Saved" : "Not saved";

  return (
    <header className="top-bar">
      <div className="top-bar-brand">
        <h1>FlowChartMaker</h1>
        {view === "editor" ? (
          <p className="top-bar-subtitle">
            {selectedProjectName}
            {selectedWorkflowName ? ` / ${selectedWorkflowName}` : ""}
          </p>
        ) : null}
      </div>
      {view === "editor" ? (
        <div className="top-bar-editor-tools">
          <button
            type="button"
            className={`save-pill save-state-pill save-state-${saveState}`}
            onClick={() => {
              if (saveState === "error" && canRetrySave) {
                onRetryAutosave();
              }
            }}
            title={saveState === "error" && canRetrySave ? "Retry save" : saveLabel}
          >
            {saveLabel}
          </button>
          <Button variant="ghost" onClick={onOpenImportExport}>
            Import / Export
          </Button>
        </div>
      ) : null}
      <div className="top-bar-actions">
        {view === "editor" ? (
          <Button variant="secondary" onClick={onBackToProjects}>
            Back to Projects
          </Button>
        ) : null}
        <Button variant="primary" onClick={onSync}>
          {busy ? "Syncing..." : "Sync"}
        </Button>
      </div>
    </header>
  );
}
