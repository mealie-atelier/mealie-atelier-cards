/** Build step: writes the dark theme's green tint as variables the card can turn to the accent. */
import { hexToRgb, isTintColor, TINT_REFERENCE } from "../src/tint.mjs";

/**
 * Rules whose colors are not the dark theme's tint: the light theme, the printed page, the Week Dial
 * brand mark and the hero plate illustration keep their literal colors.
 */
export const TINT_EXEMPT = /\.light\b|data-theme="light"|print-paper|week-dial|\.plate\b/;
/** The accent itself is not a tint: where it appears as a literal it is a fallback of --at-accent. */
const ACCENT_LITERALS = new Set([TINT_REFERENCE.slice(1), "a2cdb3", "96c8a7"]);
const hex2 = (n) => n.toString(16).padStart(2, "0");
/**
 * Writes every green-tinted color of the dark theme as `rgb(var(--at-t-<hex>, r, g, b))`, alpha kept.
 * Without the variable (default accent, light theme) the fallback is the literal itself, so the
 * output looks exactly as before; the card sets the variables for another accent in dark mode.
 */
export function tintCss(css, keys) {
  let selector = "";
  let pending = "";
  const literal =
    /#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?\b|rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/g;
  return css
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.endsWith("{")) {
        selector = `${pending} ${trimmed}`;
        pending = "";
        return line;
      }
      // A selector is what stands between the end of the last rule or declaration and its brace.
      if (/[;{}]$/.test(trimmed)) pending = "";
      else pending += ` ${trimmed}`;
      if (TINT_EXEMPT.test(selector) || trimmed.startsWith("/*")) return line;
      return line.replace(literal, (match, hex, alphaHex, r, g, b, alpha) => {
        const rgb = hex ? hexToRgb(`#${hex}`) : [r, g, b].map(Number);
        const key = rgb.map(hex2).join("");
        if (ACCENT_LITERALS.has(key) || !isTintColor(rgb)) return match;
        keys.add(key);
        const fallback = rgb.join(", ");
        const a = alphaHex ? +(parseInt(alphaHex, 16) / 255).toFixed(3) : alpha;
        return a === undefined
          ? `rgb(var(--at-t-${key}, ${fallback}))`
          : `rgba(var(--at-t-${key}, ${fallback}), ${a})`;
      });
    })
    .join("\n");
}
