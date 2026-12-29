import type { AppType } from './bridge'

const icons = { dashboard: 'dashboard', travel: 'map', shopping: 'cart', reading: 'book', work: 'briefcase', finance: 'wallet', health: 'heart', game: 'chess', other: 'layers' } as const satisfies Record<AppType, string>
/** What an App can name as `icon` in its kami.json, beside those above. */
const named = ['people', 'receipt', 'bank', 'message', 'megaphone', 'building', 'share', ...Object.values(icons)] as const

export function appIconName(type?: string, icon?: string): typeof named[number] {
  return named.find(name => name === icon) ?? (type && Object.hasOwn(icons, type) ? icons[type as AppType] : icons.other)
}
