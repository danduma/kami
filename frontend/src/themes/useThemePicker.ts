import { useEffect, useState } from 'react'
import { COLOURS, type ColourId } from '../bots/bits.ts'
import { colourIds, colourNames } from '../bots/looks.ts'
import { standard, type ChatTheme, type ThemeChoice } from './store.ts'
import { useChatThemes } from './useChatThemes.ts'
import type { ThemeWord } from './words.ts'

export const themeColours = colourIds.map((id: ColourId) => ({ colour: COLOURS[id][0], name: colourNames[id] }))
/** The tiles that are no theme: no look at all, and that of the topic. */
export type PlainTile = 'standard' | 'likeTopic'

/** Choosing a look: everything touched shows in the chat at once, and counts once it is applied. */
export function useThemePicker(chat: string, topicChat: string | undefined, close: () => void) {
  const themes = useChatThemes(), [busy, setBusy] = useState(false), [failed, setFailed] = useState<ThemeWord>()
  useEffect(() => () => themes.leave(chat), [themes, chat])
  const saved = themes.chosen(chat) ?? { theme: '' }, choice = themes.trying?.chat === chat ? themes.trying.choice : saved
  const inherited = themes.inherited(chat, topicChat), theme = themes.view?.themes.find(theme => theme.slug === choice.theme)
  const none = !theme && (choice.theme === standard || !choice.color)
  const tile: PlainTile | undefined = !none ? undefined : inherited && !choice.theme ? 'likeTopic' : 'standard'
  const pick = (next: ThemeChoice) => { setFailed(undefined); themes.try(chat, next) }
  const run = async (work: () => Promise<unknown>, problem: ThemeWord) => {
    if (busy) return
    setBusy(true); setFailed(undefined)
    try { await work(); return true } catch { setFailed(problem) } finally { setBusy(false) }
  }
  return {
    list: themes.view?.themes ?? [], theme, tile, inherited, colour: theme || !none ? choice.color : undefined, busy, failed,
    tiles: (inherited ? ['likeTopic', 'standard'] : ['standard']) as PlainTile[],
    changed: choice.theme !== saved.theme || (choice.color ?? '') !== (saved.color ?? ''),
    pickTile: (tile: PlainTile) => pick({ theme: tile === 'standard' && inherited ? standard : '' }),
    pickTheme: (theme: ChatTheme) => pick({ theme: theme.slug }),
    /** Without a colour the theme has its own again. */
    pickColour: (colour?: string) => pick({ theme: theme?.slug ?? '', ...(colour && { color: colour }) }),
    add: (picture: () => Promise<BodyInit | undefined>, name: string) => run(async () => {
      const body = await picture()
      if (body) themes.try(chat, { theme: (await themes.add(body, name)).slug })
    }, 'badPicture'),
    remove: () => run(async () => { if (theme) { await themes.remove(theme.slug); themes.leave(chat) } }, 'failed'),
    apply: async () => { if (await run(() => themes.choose(chat, choice), 'failed')) close() },
  }
}
