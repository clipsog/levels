/** Color shade utilities for generating lighter/darker variants of base colors,
 * used by the pie chart's detailed view to represent sub-categories. */

/** Parse a hex color string (e.g. '#3ddc7a' or '3ddc7a') into { r, g, b }. */
export function parseHex(hex: string): { r: number; g: number; b: number } {
  const h = hex.replace('#', '')
  if (h.length === 3) {
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
    }
  }
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  }
}

/** Format { r, g, b } back into a hex color string. */
export function formatHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => n.toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

/** Lighten a color by a factor (0 = original, 1 = white). */
export function lighten(hex: string, factor: number): string {
  const { r, g, b } = parseHex(hex)
  return formatHex(
    Math.round(r + (255 - r) * factor),
    Math.round(g + (255 - g) * factor),
    Math.round(b + (255 - b) * factor),
  )
}

/** Darken a color by a factor (0 = original, 1 = black). */
export function darken(hex: string, factor: number): string {
  const { r, g, b } = parseHex(hex)
  return formatHex(
    Math.round(r * (1 - factor)),
    Math.round(g * (1 - factor)),
    Math.round(b * (1 - factor)),
  )
}

/** Generate a palette of shades for a base color.
 * Returns shades from lightest to darkest (count entries).
 * Example: generateShades('#3ddc7a', 3) => ['#a7f3d0', '#3ddc7a', '#15805d'] */
export function generateShades(hex: string, count: number): string[] {
  if (count === 1) return [hex]
  const shades: string[] = []
  for (let i = 0; i < count; i++) {
    // Map i -> lightness factor: 0=lightest, count-1=darkest
    const t = i / (count - 1)
    if (t <= 0.5) {
      // Lighten toward white
      shades.push(lighten(hex, 0.5 - t))
    } else {
      // Darken toward black
      shades.push(darken(hex, (t - 0.5) * 2))
    }
  }
  return shades
}
