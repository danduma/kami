import { Appearance } from 'react-native'
import { File, Paths } from 'expo-file-system'
import { reloadAppAsync } from 'expo'
import { accentBubble, ACCENTS, accentOf, strengthOf, type Accent } from '../../frontend/src/bots/accent'
import { COLOURS } from '../../frontend/src/bots/bits'
import { darkColor, SURFACES } from './darkColor'

export type ThemeChoice = 'system' | 'light' | 'dark'
const preference = new File(Paths.document, 'theme.txt')

function saved(): ThemeChoice {
  try {
    const value = preference.exists ? preference.textSync().trim() : ''
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch { return 'system' }
}

// Colours are fixed when the app starts, so styles can stay constants.
// Choosing another theme restarts the JavaScript app.
export const themeChoice = saved()
if (themeChoice !== 'system') Appearance.setColorScheme(themeChoice)
export const dark = themeChoice === 'dark' || themeChoice === 'system' && Appearance.getColorScheme() === 'dark'

/** Cards, buttons and fields. Everything else is turned around by tone. */
export const surfaces = SURFACES[dark ? 'dark' : 'light']

/** babel-theme-colors wraps every colour literal in the app with this. */
export const tone = (color: string) => dark ? darkColor(color) : color

/** The accent colour in the copy that this phone keeps of the open account, and how strong it is on the owner's messages. */
function savedAccent(): { accent: Accent; strength: number } {
  try { const kept = JSON.parse(new File(Paths.document, 'chief.txt').textSync()); return { accent: accentOf(kept.accent), strength: strengthOf(kept.accentStrength) } } catch { return { accent: '', strength: strengthOf(undefined) } }
}
/** Like the theme, both hold until the app starts again. */
const chosen = savedAccent()
export const accentChoice = chosen.accent
/** The owner's messages in an accent colour, and the words on them. */
export const ownBubble = (accent: Accent, strength: number) => accentBubble(accent, strength, dark ? 'dark' : 'light', { colour: COLOURS.sky[0], soft: ACCENTS.sky[dark ? 'dark' : 'light'].bubble })
export const { bubble: userBubble, words: userWords } = ownBubble(chosen.accent, chosen.strength)
export const accentPaint = accentChoice ? ACCENTS[accentChoice][dark ? 'dark' : 'light'] : undefined
/** A switch. Its knob is light in both themes: turned around it would be black, and lost on a dark page. */
export const switchPaint = dark
  ? { on: accentChoice ? ACCENTS[accentChoice].light.accent : '#8d929b', off: '#3d4047', knobOn: '#ffffff', knobOff: '#aeb2ba' }
  : { on: accentPaint?.accent ?? '#222427', off: '#d5d9e4', knobOn: '#ffffff', knobOff: '#ffffff' }
/** Starts the JavaScript app again if another colour or strength is kept by now. */
export function applyAccent() { const now = savedAccent(); if (now.accent !== chosen.accent || now.strength !== chosen.strength) void reloadAppAsync('Accent color changed') }

export function chooseTheme(next: ThemeChoice) {
  if (!preference.exists) preference.create()
  preference.write(next)
  Appearance.setColorScheme(next === 'system' ? 'unspecified' : next)
  void reloadAppAsync('Theme changed')
}
