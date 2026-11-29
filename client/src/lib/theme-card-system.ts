export type ThemeCardBorder = "gradient" | "neon" | "rail" | "hud" | "minimal";
export type ThemeCardRecipe = "glass" | "hero" | "metric" | "list" | "detail" | "status";

export type ThemeCardTokens = {
  radius?: number;
  borderWidth?: number;
  glow?: number;
  borderStyle?: ThemeCardBorder;
  sheen?: boolean;
  density?: "compact" | "comfortable" | "spacious";
};

const BORDER_STYLES: ThemeCardBorder[] = ["gradient", "neon", "rail", "hud", "minimal"];
const RECIPES: ThemeCardRecipe[] = ["glass", "hero", "metric", "list", "detail", "status"];

export function normalizeThemeCardTokens(value: unknown): ThemeCardTokens {
  if (!value || typeof value !== "object") return {};
  const source = value as Record<string, unknown>;
  const borderStyle = String(source.borderStyle ?? source.border_style ?? "");
  const density = String(source.density ?? "");
  return {
    radius: Number.isFinite(Number(source.radius)) ? Number(source.radius) : undefined,
    borderWidth: Number.isFinite(Number(source.borderWidth ?? source.border_width)) ? Number(source.borderWidth ?? source.border_width) : undefined,
    glow: Number.isFinite(Number(source.glow)) ? Number(source.glow) : undefined,
    borderStyle: BORDER_STYLES.includes(borderStyle as ThemeCardBorder) ? borderStyle as ThemeCardBorder : undefined,
    sheen: typeof source.sheen === "boolean" ? source.sheen : undefined,
    density: density === "compact" || density === "spacious" || density === "comfortable" ? density : undefined,
  };
}

export function themeCardClass(recipe: ThemeCardRecipe = "glass", className = "") {
  const safeRecipe = RECIPES.includes(recipe) ? recipe : "glass";
  return ["theme-card", `theme-card--${safeRecipe}`, className].filter(Boolean).join(" ");
}

export function themeCardStyle(tokens: ThemeCardTokens = {}) {
  return {
    ...(tokens.radius !== undefined ? { "--card-radius": `${tokens.radius}px` } : {}),
    ...(tokens.borderWidth !== undefined ? { "--card-border-width": `${tokens.borderWidth}px` } : {}),
    ...(tokens.glow !== undefined ? { "--card-glow-size": `${tokens.glow}px` } : {}),
  } as React.CSSProperties;
}
