import type { ReactNode } from "react";
import { DEFAULT_SETTINGS, UI_SCALES, type Settings, type Spacing, type TextSize } from "../lib/settings";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

const TEXT_SIZE_NAMES: Record<TextSize, string> = { small: "Small", normal: "Normal", large: "Large", huge: "Extra large" };
const SPACING_NAMES: Record<Spacing, string> = { compact: "Compact", normal: "Normal", wide: "Wide" };

interface SettingsDialogProps {
  settings: Settings;
  /** Takes effect right away, so the result shows behind the dialog. */
  onChange: (settings: Settings) => void;
  onClose: () => void;
}

export function SettingsDialog({ settings, onChange, onClose }: SettingsDialogProps) {
  const isUsual = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).every((name) => settings[name] === DEFAULT_SETTINGS[name]);
  return (
    <Dialog title="Settings" onClose={onClose}>
      <Setting
        label="UI scale"
        hint="Makes everything larger or smaller: text, buttons and maps."
        value={settings.uiScale}
        onChange={(value) => onChange({ ...settings, uiScale: Number(value) })}
      >
        {UI_SCALES.map((scale) => (
          <option key={scale} value={scale}>{`${scale} %`}</option>
        ))}
      </Setting>
      <Setting
        label="Text size"
        hint="Changes only the text, in the app and on the map."
        value={settings.textSize}
        onChange={(value) => onChange({ ...settings, textSize: value as TextSize })}
      >
        {Object.entries(TEXT_SIZE_NAMES).map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </Setting>
      <Setting
        label="Space between steps"
        hint={'Used for new maps and the open one. In other maps, press "Arrange steps".'}
        value={settings.spacing}
        onChange={(value) => onChange({ ...settings, spacing: value as Spacing })}
      >
        {Object.entries(SPACING_NAMES).map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </Setting>
      <div className="actions">
        <Button disabled={isUsual} onClick={() => onChange(DEFAULT_SETTINGS)}>
          Reset
        </Button>
        <span className="spacer" />
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}

interface SettingProps {
  label: string;
  hint: string;
  value: string | number;
  onChange: (value: string) => void;
  children: ReactNode;
}

function Setting({ label, hint, value, onChange, children }: SettingProps) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
      <span className="field-hint">{hint}</span>
    </label>
  );
}
