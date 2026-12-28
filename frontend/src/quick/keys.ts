type Pressed = Pick<KeyboardEvent, 'code' | 'keyCode' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
const named: Record<string, string> = { Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/' }

/** What was pressed, as the desktop app writes it. Nothing yet while only ⌘ and the like are down, and false for keys that would be lost to other apps. */
export function pressedKeys(event: Pressed, mac: boolean): string | false | undefined {
  if (/^(Meta|Control|Alt|Shift|OS|Fn|CapsLock)/.test(event.code)) return undefined
  // macOS knows a letter by its place on the keyboard, the others by what is written on it.
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1], last = letter ? mac ? letter : String.fromCharCode(event.keyCode) : /^Digit(\d)$/.exec(event.code)?.[1] ?? (/^F\d+$/.test(event.code) ? event.code : named[event.code])
  if (!last || !(event.metaKey || event.ctrlKey || event.altKey || /^F\d/.test(last))) return false
  return [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && (mac ? 'Command' : 'Super'), last].filter(Boolean).join('+')
}
const signs: Record<string, string> = { Control: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘' }, arrows: Record<string, string> = { Up: '↑', Down: '↓', Left: '←', Right: '→' }
/** The keys as they are written on a Mac or on another computer. */
export function writtenKeys(shortcut: string, mac: boolean) {
  const parts = shortcut.split('+').map(part => arrows[part] ?? part)
  if (!mac) return parts.map(part => part === 'Control' ? 'Ctrl' : part === 'Super' ? 'Win' : part).join('+')
  const last = parts.pop()!
  return parts.map(part => signs[part] ?? part).join('') + (last.length > 1 && parts.length ? ' ' : '') + last
}
