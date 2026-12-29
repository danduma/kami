// What lies on what, by name. Both themes need clear steps here: white on white with a line
// around it works on paper, but turned around it is black on black. A field is sunk into its
// card and has an outline of at least 3:1, so that it looks like a place to type.
export const SURFACES = {
  light: { sheet: '#f7f7f8', card: '#ffffff', cardLine: '#e9eaec', line: '#e9eaec', wash: '#eff0f2', control: '#e6e8eb', onBubble: '#ffffff', field: '#ffffff', fieldLine: '#8c9198' },
  dark: { sheet: '#1b1c1f', card: '#292b30', cardLine: '#292b30', line: '#3f4249', wash: '#35383f', control: '#3d4047', onBubble: '#3d4047', field: '#111214', fieldLine: '#7a7f88' },
}

// Derives every other colour of the dark theme from the light one by turning lightness
// around and keeping the hue. White is the page itself, just above black.
function parse(color: string): [number, number, number, number] | undefined {
  if (color === 'white') return [255, 255, 255, 1]
  if (color === 'black') return [0, 0, 0, 1]
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color)?.[1]
  if (hex) {
    const full = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex
    const at = (i: number) => parseInt(full.slice(i, i + 2), 16)
    return [at(0), at(2), at(4), full.length === 8 ? Math.round(at(6) / 2.55) / 100 : 1]
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(color)
  return rgb ? [+rgb[1], +rgb[2], +rgb[3], rgb[4] === undefined ? 1 : +rgb[4]] : undefined
}

function darkLightness(l: number) {
  if (l >= .985) return .075 // Pages
  if (l >= .955) return .14 // Quiet surfaces
  if (l >= .8) return .15 + (.955 - l) * .85 // Bubbles, badges and lines
  return Math.min(.95, 1.02 - l * .75)
}

export function darkColor(color: string): string {
  const parsed = parse(color)
  if (!parsed) return color
  // A thin dark film dims the page behind a sheet in both themes.
  if (parsed[3] < .3 && parsed[0] < 40 && parsed[1] < 40 && parsed[2] < 40) return 'rgba(0,0,0,.55)'
  const [r, g, b] = parsed.map(value => value / 255), alpha = parsed[3]
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, span = max - min
  const s = span ? span / (1 - Math.abs(2 * l - 1)) : 0
  const hue = !span ? 0 : max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4
  const next = darkLightness(l), chroma = (1 - Math.abs(2 * next - 1)) * Math.min(s, .6), base = next - chroma / 2
  const x = chroma * (1 - Math.abs(hue % 2 - 1))
  const channels = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]][Math.floor(hue) % 6]
  return 'rgba(' + channels.map(value => Math.round((value + base) * 255)).join(',') + ',' + alpha + ')'
}
