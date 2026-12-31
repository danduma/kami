import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'
import { useChief } from '../bots/chief.ts'
import { themePaint, type ThemePaint } from './paint.ts'
import { ThemesStore, type ChatTheme } from './store.ts'

// Without a provider no chat has a theme.
export const ThemesContext = createContext(new ThemesStore(async () => { throw Error('Themes unavailable') }))

/** The themes and choices, kept up to date. */
export function useChatThemes() {
  const themes = useContext(ThemesContext)
  useSyncExternalStore(themes.subscribe, themes.snapshot, themes.snapshot)
  return themes
}

export type Drawn = { paint: ThemePaint; theme?: ChatTheme }
/** What a chat is drawn with now, or nothing for the standard look. `topicChat` is the lasting chat of its topic. */
export function useChatLook(chat: string | undefined, topicChat: string | undefined, mode: 'light' | 'dark'): Drawn | undefined {
  const look = useChatThemes().look(chat ?? '', topicChat), colour = look?.colour, theme = look?.theme, { accentStrength } = useChief()
  return useMemo(() => colour ? { paint: themePaint(colour, mode, accentStrength), theme } : undefined, [colour, theme, mode, accentStrength])
}
