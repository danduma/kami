import { platform } from '../platform.ts'

const apple = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform)
export type Shortcut = 'search' | 'sidebar' | 'panel'
const letters: Record<Shortcut, { code: string; alt?: boolean }> = { search: { code: 'KeyK' }, sidebar: { code: 'KeyB' }, panel: { code: 'KeyB', alt: true } }

/** How the keys are written on this computer. */
export function shortcutLabel(shortcut: Shortcut) {
  const { code, alt } = letters[shortcut], letter = code.slice(3)
  return apple ? (alt ? '⌥' : '') + '⌘' + letter : 'Ctrl+' + (alt ? 'Alt+' : '') + letter
}
type Pressed = Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
/** The key counts by its place, since ⌥ changes the letter that it writes. `writing` is a field with formats of its own, where B makes text bold. */
export function shortcutOf(event: Pressed, writing: boolean, mac = apple): Shortcut | undefined {
  if (event.shiftKey || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return
  const found = (Object.keys(letters) as Shortcut[]).find(name => letters[name].code === event.code && Boolean(letters[name].alt) === event.altKey)
  return writing && found === 'sidebar' ? undefined : found
}

/** Preferences of the shell that stay on this device. */
export function remembered(name: string, otherwise: boolean) {
  try { const value = localStorage.getItem(platform.storage + '-' + name); return value === null ? otherwise : value === 'true' } catch { return otherwise }
}
export function remember(name: string, value: boolean) { try { localStorage.setItem(platform.storage + '-' + name, String(value)) } catch { /* It lasts until the page closes. */ } }
