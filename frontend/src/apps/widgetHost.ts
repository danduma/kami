import { createContext, useMemo } from 'react'
import type { AppLook } from './environment.ts'
import type { AppChat, ShellState } from './shell.ts'

/** What an app was opened with from a widget. */
export type AppFrom = { chat: string; input?: unknown }

/** The chat around the widgets of apps. */
export type WidgetHost = {
  chat: string
  /** The chat is on the screen. */
  active: boolean
  /** Says it as the owner. False if it could not be sent. */
  send: (text: string) => Promise<boolean>
  /** Adds it to what is in the message box. */
  fill: (text: string) => void
  open: (app: string, from: AppFrom) => void
  /** A widget has another height, so the end of the chat may have moved. */
  grown: () => void
}
export const WidgetContext = createContext<WidgetHost | undefined>(undefined)

/** What a page may say in its chat. An app from the market only writes into the message box. */
export const appChat = (host: Pick<WidgetHost, 'chat' | 'send' | 'fill'>, market: boolean): AppChat => ({
  id: host.chat,
  send: async text => {
    if (market) { host.fill(text); return 'filled' }
    return await host.send(text) ? 'sent' : 'unavailable'
  },
})

/** A widget ends here, as a part of the chat's height, and offers the rest on the full screen. */
export const widgetPart = .7
const startHeight = 240

/** The last heights, so that a chat opens without moving. The oldest ones go first. */
export class WidgetHeights {
  private heights: Map<string, number>
  private save: (text: string) => void
  constructor(saved: string | null | undefined, save: (text: string) => void) {
    this.save = save
    let entries: [string, number][] = []
    try { entries = JSON.parse(saved || '[]') } catch { /* They are measured again. */ }
    this.heights = new Map(entries)
  }
  get(place: string) { return this.heights.get(place) }
  set(place: string, height: number) {
    if (this.heights.get(place) === height) return
    this.heights.delete(place); this.heights.set(place, height)
    for (const old of [...this.heights.keys()].slice(0, -300)) this.heights.delete(old)
    this.save(JSON.stringify([...this.heights]))
  }
}

/** The height of the page in a widget, and how much of it the chat shows. */
export function widgetSize(measured: number | undefined, kept: number | undefined, look: AppLook | undefined, chatHeight: number) {
  const page = measured ?? kept ?? look?.widget?.height ?? startHeight, most = Math.round(chatHeight * widgetPart)
  return { height: Math.min(page, most), cut: page > most }
}

/** Why the card around a widget has to do without it, if it has to. */
export type WidgetProblem = { message: string; detail: string }
export function useWidgetProblem(state: ShellState, entry: { error: boolean; view?: unknown }, deleted: boolean): WidgetProblem | undefined {
  const { message, detail } = state.problem ?? {}
  return useMemo(() => message !== undefined ? { message, detail: detail ?? '' }
    : deleted ? { message: 'app_deleted', detail: '' }
      : entry.error && !entry.view ? { message: 'app_unavailable', detail: '' } : undefined, [message, detail, deleted, entry.error, entry.view])
}

/** For the card around a widget. */
export type WidgetEvents = {
  /** The page called `app.ui.saving`. */
  onSaving?: (saving: boolean) => void
  /** The page reported an error, stopped, or cannot be opened. Without a problem, all is well again. */
  onProblem?: (problem?: WidgetProblem) => void
}
