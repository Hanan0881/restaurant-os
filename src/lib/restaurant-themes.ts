export type RestaurantTheme = {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  background: string;
  surface: string;
  surfaceRaised: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
  button: string;
  buttonText: string;
  hover: string;
  focus: string;
  font: ThemeFont;
  custom?: boolean;
};

export type ThemeFont = "system" | "Arial" | "Georgia" | "Tahoma" | "Trebuchet MS" | "Verdana" | "Times New Roman" | "Courier New";

type Palette = Pick<RestaurantTheme, "primary" | "secondary" | "background" | "surface" | "surfaceRaised" | "text" | "muted" | "accent" | "border" | "button" | "buttonText" | "hover" | "focus">;

const theme = (id: string, name: string, colors: Palette, font: RestaurantTheme["font"] = "system"): RestaurantTheme => ({ id, name, ...colors, font });

export const DEFAULT_THEME_ID = "minimal-ivory";

export const BUILT_IN_THEMES: RestaurantTheme[] = [
  theme("plum-elegance", "Plum Elegance", { primary: "#593047", secondary: "#A87991", background: "#F5EDF2", surface: "rgba(255,255,255,.74)", surfaceRaised: "#FFFFFF", text: "#281B24", muted: "#665762", accent: "#A13E70", border: "#D9C7D2", button: "#713B59", buttonText: "#FFFFFF", hover: "#592D47", focus: "#A13E70" }),
  theme("forest-fresh", "Forest Fresh", { primary: "#285A45", secondary: "#83A890", background: "#EEF4EF", surface: "rgba(255,255,255,.76)", surfaceRaised: "#FFFFFF", text: "#19271E", muted: "#55665B", accent: "#39835E", border: "#C8D9CC", button: "#285A45", buttonText: "#FFFFFF", hover: "#1E4836", focus: "#39835E" }),
  theme("royal-gold", "Royal Gold", { primary: "#624A1E", secondary: "#B99B5B", background: "#F5F1E7", surface: "rgba(255,255,255,.78)", surfaceRaised: "#FFFFFF", text: "#292316", muted: "#665E4D", accent: "#9A7124", border: "#DDD1B2", button: "#624A1E", buttonText: "#FFFFFF", hover: "#4A3818", focus: "#9A7124" }),
  theme("ocean-blue", "Ocean Blue", { primary: "#1F4F73", secondary: "#78A9C7", background: "#EDF4F8", surface: "rgba(255,255,255,.78)", surfaceRaised: "#FFFFFF", text: "#172633", muted: "#526575", accent: "#2879A8", border: "#C7D9E4", button: "#1F4F73", buttonText: "#FFFFFF", hover: "#173E5C", focus: "#2879A8" }),
  theme("terracotta", "Terracotta", { primary: "#813F2C", secondary: "#C78768", background: "#F7EFEA", surface: "rgba(255,255,255,.78)", surfaceRaised: "#FFFFFF", text: "#30211C", muted: "#705C53", accent: "#B45134", border: "#E3CBBF", button: "#813F2C", buttonText: "#FFFFFF", hover: "#683322", focus: "#B45134" }),
  theme("minimal-ivory", "Minimal Ivory", { primary: "#44413A", secondary: "#A8A398", background: "#F4F3EF", surface: "rgba(255,255,255,.82)", surfaceRaised: "#FFFFFF", text: "#24231F", muted: "#65635D", accent: "#626A62", border: "#D8D6CF", button: "#44413A", buttonText: "#FFFFFF", hover: "#302F2A", focus: "#626A62" }),
  theme("midnight", "Midnight", { primary: "#A8B8E8", secondary: "#66749A", background: "#151923", surface: "rgba(37,43,57,.92)", surfaceRaised: "#252B39", text: "#F2F4FA", muted: "#C0C6D4", accent: "#91A8F4", border: "#485168", button: "#5369A6", buttonText: "#FFFFFF", hover: "#657CB9", focus: "#91A8F4" }),
  theme("cherry-red", "Cherry Red", { primary: "#76263A", secondary: "#C17884", background: "#F7EFF0", surface: "rgba(255,255,255,.78)", surfaceRaised: "#FFFFFF", text: "#2D1B20", muted: "#6D555B", accent: "#B3324E", border: "#E0C6CC", button: "#76263A", buttonText: "#FFFFFF", hover: "#5E1D2E", focus: "#B3324E" }),
  theme("lavender", "Lavender", { primary: "#594A78", secondary: "#A397C2", background: "#F2EFF7", surface: "rgba(255,255,255,.78)", surfaceRaised: "#FFFFFF", text: "#282333", muted: "#625C70", accent: "#8069AB", border: "#D6CEE4", button: "#594A78", buttonText: "#FFFFFF", hover: "#453A60", focus: "#8069AB" }),
  theme("modern-teal", "Modern Teal", { primary: "#155E63", secondary: "#6EA6A4", background: "#EDF5F4", surface: "rgba(255,255,255,.78)", surfaceRaised: "#FFFFFF", text: "#172829", muted: "#506365", accent: "#21858A", border: "#C5DAD9", button: "#155E63", buttonText: "#FFFFFF", hover: "#104B4F", focus: "#21858A" }),
];

export function isCustomRestaurantTheme(value: unknown): value is RestaurantTheme {
  if (!value || typeof value !== "object") return false;
  const candidate = value as RestaurantTheme;
  const colors = [candidate.primary, candidate.secondary, candidate.background, candidate.surfaceRaised, candidate.text, candidate.muted, candidate.accent, candidate.border, candidate.button, candidate.buttonText, candidate.hover, candidate.focus];
  return candidate.custom === true && /^custom-[a-z\d]+$/.test(candidate.id) && typeof candidate.name === "string" && candidate.name.length <= 40
    && ["system", "Arial", "Georgia", "Tahoma", "Trebuchet MS", "Verdana", "Times New Roman", "Courier New"].includes(candidate.font)
    && colors.every((color) => typeof color === "string" && isSupportedThemeColor(color))
    && typeof candidate.surface === "string" && (isSupportedThemeColor(candidate.surface) || candidate.surface === "rgba(255,255,255,.78)");
}

export function resolveRestaurantTheme(themeId: unknown, customTheme?: unknown): RestaurantTheme | null {
  if (typeof themeId !== "string") return null;
  const builtIn = BUILT_IN_THEMES.find((item) => item.id === themeId);
  if (builtIn) return customTheme == null ? builtIn : null;
  if (isCustomRestaurantTheme(customTheme) && customTheme.id === themeId) return customTheme;
  return null;
}

export const COLOR_FIELDS = ["primary", "secondary", "background", "surface", "surfaceRaised", "text", "muted", "accent", "border", "button", "buttonText", "hover", "focus"] as const;
export const CSS_FONT_NAMES: ThemeFont[] = ["system", "Arial", "Georgia", "Tahoma", "Trebuchet MS", "Verdana", "Times New Roman", "Courier New"];

const FALLBACK_COLOR_NAMES = new Set("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent".split(" "));

export function isSupportedThemeColor(value: string): boolean {
  const color = value.trim();
  if (!color || color.length > 32 || /[;{}()\\/]/.test(color)) return false;
  if (/^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(color)) return true;
  if (!/^[a-z]+$/i.test(color)) return false;
  if (typeof CSS !== "undefined" && typeof CSS.supports === "function") return CSS.supports("color", color);
  return FALLBACK_COLOR_NAMES.has(color.toLowerCase());
}

export function normalizeCustomTheme(name: string, colors: Record<(typeof COLOR_FIELDS)[number], string>, font: RestaurantTheme["font"]): RestaurantTheme | null {
  const normalizedName = name.trim().slice(0, 40);
  if (!normalizedName || !COLOR_FIELDS.every((field) => isSupportedThemeColor(colors[field]))) return null;
  return {
    id: `custom-${Date.now().toString(36)}`,
    name: normalizedName,
    ...Object.fromEntries(COLOR_FIELDS.map((field) => [field, colors[field].trim()])) as Palette,
    font,
    custom: true,
  };
}

export function themeVariables(value: RestaurantTheme): Record<string, string> {
  const fontFamily = value.font === "system" ? "var(--font-geist-sans), Arial, sans-serif"
    : value.font === "Courier New" ? '"Courier New", monospace'
      : value.font === "Georgia" || value.font === "Times New Roman" ? `"${value.font}", serif` : `"${value.font}", sans-serif`;
  return {
    "--background": value.background, "--foreground": value.text, "--surface": value.surface,
    "--surface-raised": value.surfaceRaised, "--accent": value.accent, "--pink": value.secondary,
    "--rose": value.primary, "--wine": value.button, "--muted": value.muted,
    "--muted2": value.muted, "--theme-primary": value.primary, "--theme-secondary": value.secondary,
    "--theme-accent": value.accent, "--theme-border": value.border, "--theme-button": value.button,
    "--theme-button-text": value.buttonText, "--theme-hover": value.hover, "--theme-focus": value.focus,
    "--theme-page-background": value.background,
    "--theme-page-background-alt": `color-mix(in srgb, ${value.background} 92%, ${value.primary})`,
    "--theme-sidebar-surface": `color-mix(in srgb, ${value.surface} 82%, ${value.primary})`,
    "--theme-sidebar-glass": `color-mix(in srgb, ${value.surface} 78%, transparent)`,
    "--theme-sidebar-glass-strong": `color-mix(in srgb, ${value.surface} 86%, transparent)`,
    "--theme-sidebar-glass-border": `color-mix(in srgb, ${value.border} 72%, transparent)`,
    "--theme-sidebar-glass-hover": `color-mix(in srgb, ${value.accent} 18%, color-mix(in srgb, ${value.surface} 82%, transparent))`,
    "--theme-sidebar-glass-active": `color-mix(in srgb, ${value.accent} 24%, color-mix(in srgb, ${value.surface} 88%, transparent))`,
    "--theme-sidebar-glass-shadow": `color-mix(in srgb, ${value.primary} 24%, transparent)`,
    "--theme-sidebar-glass-highlight": `color-mix(in srgb, ${value.surfaceRaised} 24%, transparent)`,
    "--theme-header-surface": `color-mix(in srgb, ${value.surface} 76%, ${value.secondary})`,
    "--theme-heading-surface": `color-mix(in srgb, ${value.surface} 68%, ${value.primary})`,
    "--theme-card-surface": `color-mix(in srgb, ${value.surface} 94%, ${value.secondary})`,
    "--theme-panel-surface": `color-mix(in srgb, ${value.surface} 82%, ${value.primary})`,
    "--theme-nested-surface": `color-mix(in srgb, ${value.surfaceRaised} 90%, ${value.secondary})`,
    "--theme-input-surface": `color-mix(in srgb, ${value.surfaceRaised} 92%, ${value.background})`,
    "--theme-nav-hover-surface": `color-mix(in srgb, ${value.accent} 14%, ${value.surface})`,
    "--theme-nav-active-surface": `color-mix(in srgb, ${value.accent} 24%, ${value.surface})`,
    "--theme-disabled-surface": `color-mix(in srgb, ${value.muted} 12%, ${value.surface})`,
    "--theme-divider": value.border,
    "--theme-icon": value.primary,
    "--theme-shadow-color": `color-mix(in srgb, ${value.primary} 16%, transparent)`,
    "--theme-overlay": `color-mix(in srgb, ${value.background} 42%, transparent)`,
    "--theme-chart-primary": value.accent,
    "--theme-chart-secondary": value.secondary,
    "--theme-font": fontFamily,
  };
}
