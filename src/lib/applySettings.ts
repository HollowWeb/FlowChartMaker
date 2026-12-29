import { getCurrentWebview } from "@tauri-apps/api/webview";
import { parseSettings, setMapSizes, TEXT_SIZES, type Settings } from "./settings";

const SETTINGS_KEY = "settings";

export const readSettings = (): Settings => parseSettings(localStorage.getItem(SETTINGS_KEY));

/** Puts the settings into effect. The promise ends when the window has its new scale. */
export async function applySettings(settings: Settings): Promise<void> {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  setMapSizes(settings);
  const text = TEXT_SIZES[settings.textSize];
  const values: Record<string, string> = {
    "--size-small": `${text.small}px`,
    "--size-body": `${text.body}px`,
    "--size-heading": `${text.heading}px`,
    "--size-page": `${text.page}px`,
    "--line-small": `${text.smallLine}px`,
    "--line-body": `${text.bodyLine}px`,
    "--line-title": `${text.titleLine}px`,
    "--line-heading": `${text.headingLine}px`,
    "--line-page": `${text.pageLine}px`,
    "--control": `${text.control}px`,
    "--description-lines": String(text.descriptionLines),
    "--text-scale": String(text.small / TEXT_SIZES.normal.small),
  };
  for (const [name, value] of Object.entries(values)) {
    document.documentElement.style.setProperty(name, value);
  }
  await getCurrentWebview().setZoom(settings.uiScale / 100);
}
