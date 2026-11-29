import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { themeCardClass, themeCardStyle, type ThemeCardBorder, type ThemeCardRecipe, type ThemeCardTokens } from "@/lib/theme-card-system";

type ThemeCardProps = HTMLAttributes<HTMLDivElement> & {
  recipe?: ThemeCardRecipe;
  border?: ThemeCardBorder;
  tokens?: ThemeCardTokens;
  children: ReactNode;
};

export default function ThemeCard({ recipe = "glass", border, tokens, className, style, children, ...props }: ThemeCardProps) {
  const cardStyle = { ...themeCardStyle(tokens), ...style } as CSSProperties;
  return <div {...props} className={themeCardClass(recipe, className)} data-card-border={border ?? tokens?.borderStyle ?? ""} style={cardStyle}>{children}</div>;
}
