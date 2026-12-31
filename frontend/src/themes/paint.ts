// The colours of a themed chat. A theme names one colour. Everything else follows from its hue at a
// fixed lightness, so that words are easy to read on every bubble, whoever made the theme.

export type ThemePaint = {
  /** Behind the chat, from the top left to the bottom right. */
  ground: [string, string]
  /** The lines of a pattern, and how much of them shows. */
  ink: string; inkOpacity: number
  /** The owner's messages with the words on them, and those of Kami. */
  bubble: string; words: string; kami: string
  accent: string; soft: string
}

const linear = (c: number) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
const gamma = (c: number) => c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055

/** Chroma, hue in radians, and lightness. A colour that cannot be read is grey. */
function tintOf(hex: string): [number, number, number] {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return [0, 0, .5]
  const [r, g, b] = [1, 3, 5].map(at => linear(parseInt(hex.slice(at, at + 2), 16) / 255))
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b)
  const a = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, d = .0259040371 * l + .7827717662 * m - .808675766 * s
  return [Math.hypot(a, d), Math.atan2(d, a), .2104542553 * l + .793617785 * m - .0040720468 * s]
}
function rgb(lightness: number, chroma: number, hue: number) {
  const a = chroma * Math.cos(hue), b = chroma * Math.sin(hue)
  const l = (lightness + .3963377774 * a + .2158037573 * b) ** 3, m = (lightness - .1055613458 * a - .0638541728 * b) ** 3, s = (lightness - .0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s]
}
/** The most colourful tone up to `chroma` that a screen can show at this lightness. */
function tone(lightness: number, chroma: number, hue: number) {
  let channels = rgb(lightness, chroma, hue)
  while (chroma > 0 && channels.some(c => c < -.0005 || c > 1.0005)) { chroma = Math.max(0, chroma - .004); channels = rgb(lightness, chroma, hue) }
  return '#' + channels.map(c => Math.round(gamma(Math.min(1, Math.max(0, c))) * 255).toString(16).padStart(2, '0')).join('')
}

const white = '#ffffff'
export function contrast(a: string, b: string) {
  const [x, y] = [a, b].map(hex => [.2126, .7152, .0722].reduce((sum, share, at) => sum + share * linear(parseInt(hex.slice(1 + at * 2, 3 + at * 2), 16) / 255), 0)).sort((x, y) => y - x)
  return (x + .05) / (y + .05)
}
/** A colour at its strongest. From orange to teal it is bright, with dark words on it. The others are as light as white words allow. */
function vivid(colour: string): [number, number, number] {
  const [chroma, turn, own] = tintOf(colour), strong = Math.min(.27, chroma * 2), degrees = (turn * 180 / Math.PI + 360) % 360
  // A screen shows little of a blue near cyan, so that one moves to the blue that it shows best.
  const hue = degrees > 235 && degrees < 258 ? 258 * Math.PI / 180 : turn
  if (chroma > .03 && degrees > 50 && degrees < 210) return [Math.max(.76, Math.min(.87, own)), strong, hue]
  let lightness = .68
  while (contrast(tone(lightness, strong, hue), white) < 4.5) lightness -= .005
  return [lightness, strong, hue]
}
/** The ground of the owner's messages, and the words on it. With strength 0 it is `soft`, and with 100 the colour at its strongest. */
export function bubblePaint(colour: string, soft: string, strength: number) {
  const [lightness, chroma, hue] = vivid(colour), [chroma0, , lightness0] = tintOf(soft), part = Math.max(0, Math.min(100, strength)) / 100
  const bubble = part ? tone(lightness0 + (lightness - lightness0) * part, chroma0 + (chroma - chroma0) * part, hue) : soft
  return { bubble, words: contrast(bubble, white) >= 4.5 ? white : contrast(bubble, '#1f1f24') >= 7 ? '#1f1f24' : '#060608' }
}

/** `strength` is how strong the owner likes the colour of the own messages. */
export function themePaint(colour: string, mode: 'light' | 'dark', strength = 100): ThemePaint {
  const [chroma, hue] = tintOf(colour), most = Math.min(1, chroma / .1) // Grey stays grey.
  const c = (lightness: number, amount: number, turn = 0) => tone(lightness, amount * most, hue + turn)
  return mode === 'light'
    ? { ground: [c(.955, .024), c(.915, .042, .35)], ink: c(.5, .1), inkOpacity: .2, ...bubblePaint(colour, c(.875, .085), strength), kami: '#ffffff', accent: c(.47, .13), soft: c(.95, .03) }
    : { ground: [c(.225, .018), c(.18, .022, .35)], ink: c(.8, .07), inkOpacity: .11, ...bubblePaint(colour, c(.4, .078), strength), kami: c(.27, .014), accent: c(.83, .09), soft: c(.32, .04) }
}
