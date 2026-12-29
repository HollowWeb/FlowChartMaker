import type { ReactNode } from "react";
import type { MapChange } from "../lib/mapChanges";
import type { Finding } from "../lib/mapChecks";
import { Button } from "./Button";
import { Icon } from "./Icon";

function SidePanel({ title, onClose, footer, children }: { title: string; onClose: () => void; footer?: ReactNode; children: ReactNode }) {
  return (
    <aside className="side-panel" aria-label={title}>
      <div className="side-panel-head">
        <h2>{title}</h2>
        <Button variant="quiet" icon="close" aria-label="Close" onClick={onClose} />
      </div>
      <div className="side-panel-body">{children}</div>
      {footer ? <div className="actions actions-end">{footer}</div> : null}
    </aside>
  );
}

interface CheckPanelProps {
  findings: Finding[];
  onShow: (finding: Finding) => void;
  onFixWithAi: () => void;
  onClose: () => void;
}

/** Lists what looks wrong in the map. Choosing an entry shows the place it is about. */
export function CheckPanel({ findings, onShow, onFixWithAi, onClose }: CheckPanelProps) {
  const groups = [
    { title: "Problems", items: findings.filter((finding) => finding.level === "problem") },
    { title: "Worth a look", items: findings.filter((finding) => finding.level === "hint") },
  ].filter((group) => group.items.length > 0);
  return (
    <SidePanel
      title="Map check"
      onClose={onClose}
      footer={
        findings.length > 0 ? (
          <Button icon="ai" onClick={onFixWithAi}>
            Fix with AI
          </Button>
        ) : null
      }
    >
      {groups.length === 0 ? <p className="hint">Nothing found. Every step can be reached, and every path ends.</p> : null}
      {groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          <ul className="panel-list">
            {group.items.map((finding) => (
              <li key={finding.id}>
                <button type="button" className="panel-item" onClick={() => onShow(finding)}>
                  <FindingIcon level={finding.level} />
                  <span>{finding.message}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </SidePanel>
  );
}

export const FindingIcon = ({ level, size = 18 }: { level: Finding["level"]; size?: number }) =>
  level === "problem" ? <Icon name="error" size={size} className="tone-red" /> : <Icon name="info" size={size} className="tone-yellow" />;

interface ChangesPanelProps {
  title: string;
  changes: MapChange[];
  canUndo: boolean;
  onShow: (change: MapChange) => void;
  onUndo: () => void;
  onClose: () => void;
}

/** What an AI or a file just changed in the map. */
export function ChangesPanel({ title, changes, canUndo, onShow, onUndo, onClose }: ChangesPanelProps) {
  return (
    <SidePanel
      title={title}
      onClose={onClose}
      footer={
        <>
          {canUndo ? (
            <Button icon="undo" onClick={onUndo}>
              Undo
            </Button>
          ) : null}
          <Button variant="primary" onClick={onClose}>
            OK
          </Button>
        </>
      }
    >
      <ChangeList changes={changes} onShow={onShow} />
    </SidePanel>
  );
}

const CHANGE_NAMES: Record<MapChange["kind"], string> = { new: "New", changed: "Changed", removed: "Removed" };

export function ChangeList({ changes, onShow }: { changes: MapChange[]; onShow?: (change: MapChange) => void }) {
  return (
    <ul className="panel-list">
      {changes.map((change, index) => {
        const canShow = onShow && (change.stepId || change.connection);
        const content = (
          <>
            <span className={`tag tag-${change.kind}`}>{CHANGE_NAMES[change.kind]}</span>
            <span className="panel-item-text">
              <strong>{change.subject}</strong>
              {change.details.map((detail) => (
                <span key={detail} className="hint">
                  {detail}
                </span>
              ))}
            </span>
          </>
        );
        return (
          <li key={index}>
            {canShow ? (
              <button type="button" className="panel-item" onClick={() => onShow(change)}>
                {content}
              </button>
            ) : (
              <div className="panel-item">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
