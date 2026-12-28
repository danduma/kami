import type { Language } from '../i18n/languages.cjs'

// The words of the wide screen, kept with it like shellText and placeText.
const en = {
  openSidebar: 'Show sidebar', closeSidebar: 'Hide sidebar', search: 'Search or jump to', chats: 'Chats and topics', goTo: 'Go to', actions: 'Actions', askThis: 'Ask {name}: “{text}”',
  more: 'More',
  resizePanel: 'Resize side panel', openPanel: 'Show side panel', closePanel: 'Hide side panel', panel: 'Side panel', atWork: 'At work', closeTab: 'Close {name}', fullPage: 'Open as a page',
  askAbout: 'Ask {name}', changedNow: 'This document was just changed.', keepChange: 'Keep',
  activeTasks: 'Active tasks', review: 'Review', answer: 'Answer', signIn: 'Sign in', less: 'Show less', nothingWaits: 'Nothing is waiting for you.', nothingRuns: 'Nothing is running right now.', nothingPlanned: 'Nothing is scheduled.', justDone: 'Just finished',
}
export type DeskKey = keyof typeof en
const copy: Partial<Record<Language, Record<DeskKey, string>>> = { en }
export function deskText(language: Language | string, key: DeskKey, values: Record<string, string | number> = {}) {
  return ((copy[language as Language] ?? en)[key]).replace(/\{(\w+)\}/g, (found, name) => String(values[name] ?? found))
}
