// Dark theme tint: the dark surfaces carry a faint hue. With the default sage accent that hue is the
// brand's green; with any other accent the same palette turns to the accent's hue, so a card set to
// periwinkle is not blue on green. Shared by the build (which finds the tinted colors) and the bundle
// (which turns them at runtime). Pure functions, no DOM.

/** The default accent; its OKLCH hue is the reference every tinted color is turned from. */
export const TINT_REFERENCE = "#9dcbb2";

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** sRGB bytes to OKLCH [L, C, h in degrees]. */
export function rgbToOklch([r, g, b]) {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

/** OKLCH to linear sRGB, unclamped (values outside 0..1 are out of gamut). */
function oklchToLinear([L, C, h]) {
  const A = C * Math.cos((h * Math.PI) / 180);
  const B = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH to sRGB bytes; chroma is reduced until the color fits sRGB, lightness and hue stay. */
export function oklchToRgb([L, C, h]) {
  let chroma = C;
  let lin = oklchToLinear([L, chroma, h]);
  for (let i = 0; i < 24 && lin.some((v) => v < -1e-4 || v > 1 + 1e-4); i += 1) {
    chroma *= 0.9;
    lin = oklchToLinear([L, chroma, h]);
  }
  return lin.map((v) =>
    Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, v))))) * 255),
  );
}

export const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * A color belongs to the green tint when it is faintly to clearly green or teal: these are the dark
 * surfaces, lines, overlays and muted inks. Saturated or other hues (food, warnings) are not.
 */
export function isTintColor(rgb) {
  const [, C, h] = rgbToOklch(rgb);
  return C > 0.006 && C < 0.09 && h > 105 && h < 200;
}

/**
 * The tint for an accent: the hue turn from the reference and how much of the chroma survives.
 * A muted accent (a grey, a stone) gives an almost neutral dark theme; the brand sage changes nothing.
 */
export function tintShift(accentHex) {
  const [, refC, refH] = rgbToOklch(hexToRgb(TINT_REFERENCE));
  const [, C, h] = rgbToOklch(hexToRgb(accentHex));
  const turn = h - refH;
  // Below the reference chroma the tint fades with the accent; above it, it stays as it is.
  const keep = Math.min(1, C / refC);
  return { turn, keep };
}

/** Turns one tinted color to the accent's hue. Returns "r, g, b". */
export function tintColor(rgb, shift) {
  const [L, C, h] = rgbToOklch(rgb);
  return oklchToRgb([L, C * shift.keep, (h + shift.turn + 360) % 360]).join(", ");
}

/** CSS declarations that turn every tinted color, or "" for the reference accent. */
export function tintDeclarations(accentHex, keys) {
  if (!/^#[0-9a-fA-F]{6}$/.test(accentHex || "")) return "";
  if (accentHex.toLowerCase() === TINT_REFERENCE) return "";
  const shift = tintShift(accentHex);
  return keys.map((key) => `--at-t-${key}:${tintColor(hexToRgb(`#${key}`), shift)};`).join("");
}
