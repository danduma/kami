// The colours of the app. They stand apart from ui.tsx, which shows Kami: what Kami's picture needs would otherwise be read before it is there.
import { ACCENTS } from '../../frontend/src/bots/accent'
import { accentPaint, dark, surfaces } from './theme'

export const ink = '#17191c'
export const muted = '#70747a'
export const quiet = '#81858a'
export const line = surfaces.line
export const edge = surfaces.line
export const glass = surfaces.card
export const accent = accentPaint?.accent ?? '#222427'
export const wash = surfaces.wash
/** The ground and outline of everything that is typed into. */
export const fieldLook = { backgroundColor: surfaces.field, borderWidth: 1, borderColor: surfaces.fieldLine }
export const accentSoft = accentPaint?.soft ?? wash
export const danger = '#a54343'
export const success = '#3e6a52'
export const warning = '#88601f'
export const standardBubble = dark ? ACCENTS.sky.dark.bubble : '#cce4fc'
export { userBubble, userWords } from './theme'
