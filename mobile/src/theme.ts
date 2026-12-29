import { Appearance } from 'react-native'
import { File, Paths } from 'expo-file-system'
import { reloadAppAsync } from 'expo'
import { ACCENTS, accentOf, type Accent } from '../../frontend/src/bots/accent'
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

/** The accent colour in the copy that this phone keeps of the open account. */
function savedAccent(): Accent {
  try { return accentOf(JSON.parse(new File(Paths.document, 'chief.txt').textSync()).accent) } catch { return '' }
}
/** Like the theme, it holds until the app starts again. */
export const accentChoice = savedAccent()
export const accentPaint = accentChoice ? ACCENTS[accentChoice][dark ? 'dark' : 'light'] : undefined
/** Starts the JavaScript app again if another colour is kept by now. */
export function applyAccent() { if (savedAccent() !== accentChoice) void reloadAppAsync('Accent color changed') }

export function chooseTheme(next: ThemeChoice) {
  if (!preference.exists) preference.create()
  preference.write(next)
  Appearance.setColorScheme(next === 'system' ? 'unspecified' : next)
  void reloadAppAsync('Theme changed')
}
