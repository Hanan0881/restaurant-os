"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import { COLOR_FIELDS, CSS_FONT_NAMES, isSupportedThemeColor, normalizeCustomTheme, type RestaurantTheme, type ThemeFont } from "@/lib/restaurant-themes";
import { useRestaurantTheme } from "@/components/restaurant-theme-context";
import SettingsAccordion from "@/components/settings-accordion";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPalette } from "@fortawesome/free-solid-svg-icons";

type ThemeStyle = CSSProperties & Record<`--${string}`, string>;
const fieldLabels: Record<(typeof COLOR_FIELDS)[number], string> = {
  primary: "Primary", secondary: "Secondary", background: "Background", surface: "Panel surface", surfaceRaised: "Raised surface", text: "Primary text", muted: "Muted text", accent: "Accent", border: "Border", button: "Button", buttonText: "Button text", hover: "Button hover", focus: "Focus ring",
};

function parsedRgb(color: string) {
  const probe = document.createElement("span");
  probe.style.color = color;
  document.body.append(probe);
  const normalized = getComputedStyle(probe).color;
  probe.remove();
  const channels = normalized.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  return channels?.length === 3 ? channels : null;
}

function contrast(a: string, b: string) {
  const rgbA = parsedRgb(a);
  const rgbB = parsedRgb(b);
  if (!rgbA || !rgbB) return 0;
  const luminance = ([r, g, b]: number[]) => [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const values = [luminance(rgbA), luminance(rgbB)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function Preview({ theme }: { theme: RestaurantTheme }) {
  const previewFont = theme.font === "system" ? "Arial, sans-serif" : theme.font === "Courier New" ? '"Courier New", monospace' : `"${theme.font}", ${theme.font === "Georgia" || theme.font === "Times New Roman" ? "serif" : "sans-serif"}`;
  const style = { ...({ "--preview-primary": theme.primary, "--preview-secondary": theme.secondary, "--preview-bg": theme.background, "--preview-surface": theme.surfaceRaised, "--preview-text": theme.text, "--preview-muted": theme.muted, "--preview-accent": theme.accent, "--preview-border": theme.border, "--preview-button": theme.button, "--preview-button-text": theme.buttonText, "--preview-hover": theme.hover, "--preview-focus": theme.focus, "--preview-font": previewFont } as ThemeStyle) };
  return <div className="theme-preview overflow-hidden rounded-2xl border p-4" style={style}>
    <div className="flex min-h-56 overflow-hidden rounded-xl border" style={{ borderColor: "var(--preview-border)", color: "var(--preview-text)", background: "var(--preview-bg)", fontFamily: "var(--preview-font)" }}>
      <aside className="hidden w-36 shrink-0 space-y-2 border-r p-3 sm:block" style={{ background: "var(--preview-surface)", borderColor: "var(--preview-border)" }}>
        <div className="mb-3 rounded-lg px-2 py-2 text-xs font-bold" style={{ background: "var(--preview-primary)", color: "var(--preview-button-text)" }}>Restaurant OS</div>
        {[["Dashboard", true], ["Orders", false], ["Menu", false], ["Inventory", false]].map(([label, selected]) => <div key={String(label)} className="rounded-lg px-2 py-1.5 text-xs" style={{ background: selected ? "color-mix(in srgb, var(--preview-accent) 14%, transparent)" : "transparent", color: selected ? "var(--preview-accent)" : "var(--preview-muted)" }}>{label}</div>)}
      </aside>
      <div className="min-w-0 flex-1 p-4">
        <div className="mb-3 flex items-center justify-between gap-2"><div><p className="text-[10px] uppercase tracking-widest" style={{ color: "var(--preview-muted)" }}>Workspace</p><h3 className="font-bold">Today at a glance</h3></div><button type="button" className="theme-preview-button rounded-lg px-3 py-2 text-xs font-semibold transition" style={{ background: "var(--preview-button)", color: "var(--preview-button-text)" }}>New order</button></div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border p-3" style={{ background: "var(--preview-surface)", borderColor: "var(--preview-border)" }}><p className="text-xs" style={{ color: "var(--preview-muted)" }}>Today’s sales</p><p className="text-lg font-bold">Rs 24,850</p></div>
          <div className="rounded-lg border p-3" style={{ background: "var(--preview-surface)", borderColor: "var(--preview-border)" }}><label className="mb-1 block text-xs" style={{ color: "var(--preview-muted)" }}>Search orders</label><input placeholder="Order number" className="w-full rounded-md border px-2 py-1.5 text-xs outline-none focus:ring-2" style={{ background: "var(--preview-bg)", borderColor: "var(--preview-border)", color: "var(--preview-text)", "--tw-ring-color": "var(--preview-focus)" } as CSSProperties} /></div>
          <div className="theme-preview-order rounded-lg border p-3 transition sm:col-span-2" style={{ background: "var(--preview-surface)", borderColor: "var(--preview-border)" }}><div className="flex justify-between gap-2"><span className="text-sm font-semibold">Order #1042 · Table 4</span><span className="rounded-full px-2 py-0.5 text-xs font-semibold" style={{ background: "color-mix(in srgb, var(--preview-accent) 15%, transparent)", color: "var(--preview-accent)" }}>Preparing</span></div><p className="mt-1 text-xs" style={{ color: "var(--preview-muted)" }}>2 items · Rs 1,250</p></div>
        </div>
        <p className="mt-2 text-[10px]" style={{ color: "var(--preview-muted)" }}>Hover the button and order card to preview interactions.</p>
      </div>
    </div>
  </div>;
}

export default function RestaurantThemeStudio() {
  const { activeTheme, themes, tenantReady, scope, setActiveTheme, saveCustomTheme } = useRestaurantTheme();
  const [name, setName] = useState("");
  const [font, setFont] = useState<ThemeFont>("system");
  const [colors, setColors] = useState<Record<(typeof COLOR_FIELDS)[number], string>>({ primary: "#44413A", secondary: "#A8A398", background: "#F4F3EF", surface: "#FFFFFF", surfaceRaised: "#FFFFFF", text: "#24231F", muted: "#65635D", accent: "#626A62", border: "#D8D6CF", button: "#44413A", buttonText: "#FFFFFF", hover: "#302F2A", focus: "#626A62" });
  const [error, setError] = useState("");
  const paletteContrast = Math.min(contrast(colors.text, colors.background), contrast(colors.text, colors.surface), contrast(colors.text, colors.surfaceRaised), contrast(colors.buttonText, colors.button));

  function createTheme(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const next = normalizeCustomTheme(name, colors, font);
    if (!next) { setError("Enter a theme name and valid HEX or CSS color names for every color."); return; }
    if (paletteContrast < 4.5) { setError("Text must contrast with the backgrounds, and button text must contrast with the button color, by at least 4.5:1. Adjust the colors and try again."); return; }
    saveCustomTheme(next);
    setName("");
  }

  return <SettingsAccordion title="Theme Studio" description={scope?.kind === "platform" ? "Choose a standalone Super Admin dashboard theme. Your preference is saved in this browser." : "Choose a dashboard theme or create a safe custom palette. Themes are saved per restaurant in this browser."} icon={<FontAwesomeIcon icon={faPalette} />} watermark={<FontAwesomeIcon icon={faPalette} className="h-full w-full" />}>
    <label className="mb-3 block text-sm font-medium">Dashboard theme
      <select value={activeTheme.id} onChange={(event) => setActiveTheme(event.target.value)} className="mt-2 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--surface-raised)] px-3 py-2.5 sm:max-w-sm" disabled={!tenantReady}>
        {themes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    {!tenantReady && <p className="mb-3 text-xs text-[var(--muted)]">Loading dashboard theme…</p>}
    <Preview theme={activeTheme} />
    <form onSubmit={createTheme} className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <h3 className="font-semibold sm:col-span-2 lg:col-span-3">Create custom theme</h3>
      <label className="text-sm">Theme name<input maxLength={40} required value={name} onChange={(event) => setName(event.target.value)} placeholder="My restaurant theme" className="mt-1 w-full rounded-lg border border-[var(--theme-border)] bg-[var(--surface-raised)] px-3 py-2" /></label>
      <label className="text-sm">Font<select value={font} onChange={(event) => setFont(event.target.value as ThemeFont)} className="mt-1 w-full rounded-lg border border-[var(--theme-border)] bg-[var(--surface-raised)] px-3 py-2">{CSS_FONT_NAMES.map((fontName) => <option key={fontName} value={fontName}>{fontName === "system" ? "System sans-serif" : fontName}</option>)}</select><span className="mt-1 block text-xs text-[var(--muted)]">Only built-in font families are allowed.</span></label>
      {COLOR_FIELDS.map((field) => <label key={field} className="text-sm">{fieldLabels[field]} color<input value={colors[field]} onChange={(event) => setColors((current) => ({ ...current, [field]: event.target.value }))} placeholder="#RRGGBB or CSS color name" className="mt-1 w-full rounded-lg border border-[var(--theme-border)] bg-[var(--surface-raised)] px-3 py-2" aria-invalid={!isSupportedThemeColor(colors[field])} /></label>)}
      <p className="text-xs text-[var(--muted)] sm:col-span-2 lg:col-span-3">Minimum text contrast: {Number.isFinite(paletteContrast) ? `${paletteContrast.toFixed(2)}:1` : "checking"} (4.5:1 required).</p>
      {error && <p role="alert" className="text-sm text-red-700 sm:col-span-2 lg:col-span-3">{error}</p>}
      <button disabled={!tenantReady} className="rounded-xl px-4 py-2.5 text-sm font-semibold transition hover:brightness-110 disabled:opacity-50 sm:col-span-2 lg:col-span-3" style={{ background: "var(--theme-button)", color: "var(--theme-button-text)" }}>Save and preview custom theme</button>
    </form>
  </SettingsAccordion>;
}
