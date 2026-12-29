/** Settings of the app. They count for all projects and stay on this computer. */

export type TextSize = "small" | "normal" | "large" | "huge";
export type Spacing = "compact" | "normal" | "wide";

export interface Settings {
  /** In percent. Scales everything, like the zoom of a browser. */
  uiScale: number;
  textSize: TextSize;
  spacing: Spacing;
}

export const DEFAULT_SETTINGS: Settings = { uiScale: 100, textSize: "normal", spacing: "normal" };

export const UI_SCALES = [75, 80, 90, 100, 110, 125, 150, 175];

/** Font sizes and line heights in pixels. style.css gets them from here, and the map layout calculates with them. */
export interface TextStyle {
  small: number;
  body: number;
  heading: number;
  page: number;
  smallLine: number;
  bodyLine: number;
  titleLine: number;
  headingLine: number;
  pageLine: number;
  /** Height of buttons and fields. */
  control: number;
  /** How many lines of its description a step shows at most. */
  descriptionLines: number;
}

export const TEXT_SIZES: Record<TextSize, TextStyle> = {
  small: { small: 12, body: 13, heading: 14, page: 28, smallLine: 16, bodyLine: 18, titleLine: 18, headingLine: 22, pageLine: 36, control: 40, descriptionLines: 2 },
  normal: { small: 13, body: 14, heading: 16, page: 32, smallLine: 18, bodyLine: 20, titleLine: 20, headingLine: 24, pageLine: 40, control: 40, descriptionLines: 2 },
  large: { small: 15, body: 16, heading: 18, page: 36, smallLine: 20, bodyLine: 22, titleLine: 23, headingLine: 26, pageLine: 44, control: 42, descriptionLines: 3 },
  huge: { small: 17, body: 18, heading: 20, page: 40, smallLine: 23, bodyLine: 25, titleLine: 25, headingLine: 28, pageLine: 48, control: 46, descriptionLines: 3 },
};

/** Space that the automatic layout leaves, in pixels. */
export interface SpacingStyle {
  column: number;
  row: number;
  /** Between a text on a line and the cards beside it. */
  label: number;
}

export const SPACINGS: Record<Spacing, SpacingStyle> = {
  compact: { column: 90, row: 48, label: 5 },
  normal: { column: 124, row: 72, label: 20 },
  wide: { column: 170, row: 108, label: 32 },
};

export interface MapSizes {
  text: TextStyle;
  spacing: SpacingStyle;
}

/** What the map is drawn with right now. The layout, the lines and the cards have to agree on it. */
export const mapSizes: MapSizes = { text: TEXT_SIZES.normal, spacing: SPACINGS.normal };

export function setMapSizes({ textSize, spacing }: Settings) {
  mapSizes.text = TEXT_SIZES[textSize];
  mapSizes.spacing = SPACINGS[spacing];
}

/** Reads stored settings. Whatever is missing or unknown gets its usual value. */
export function parseSettings(text: string | null): Settings {
  let stored: Partial<Settings> = {};
  try {
    stored = (JSON.parse(text ?? "{}") ?? {}) as Partial<Settings>;
  } catch {
    // Not readable: start with the usual values.
  }
  return {
    uiScale: UI_SCALES.includes(stored.uiScale as number) ? (stored.uiScale as number) : DEFAULT_SETTINGS.uiScale,
    textSize: Object.hasOwn(TEXT_SIZES, stored.textSize ?? "") ? (stored.textSize as TextSize) : DEFAULT_SETTINGS.textSize,
    spacing: Object.hasOwn(SPACINGS, stored.spacing ?? "") ? (stored.spacing as Spacing) : DEFAULT_SETTINGS.spacing,
  };
}
