import { useEffect, useSyncExternalStore } from 'react'

/** How many widgets keep their page after they left the screen, counting those on it. */
const kept = 3

/** Which widgets run. All that are on the screen do, and the ones seen last keep what they show. */
export class LiveWidgets {
  /** From the one seen longest ago to the newest. */
  private seen: object[] = []
  private visible = new Set<object>()
  private listeners = new Set<() => void>()
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  runs(widget: object) {
    const spare = kept - this.visible.size
    return this.visible.has(widget) || spare > 0 && this.seen.filter(other => !this.visible.has(other)).slice(-spare).includes(widget)
  }
  look(widget: object, visible: boolean) {
    if (visible === this.visible.has(widget)) return
    if (visible) this.visible.add(widget); else this.visible.delete(widget)
    this.forgetPlace(widget)
    this.seen.push(widget)
    this.tell()
  }
  leave(widget: object) {
    this.visible.delete(widget); this.forgetPlace(widget)
    this.tell()
  }
  private forgetPlace(widget: object) { this.seen = this.seen.filter(other => other !== widget) }
  private tell() { this.listeners.forEach(listener => listener()) }
}

export const liveWidgets = new LiveWidgets()

/** `widget` is any object that stays the same as long as the widget is in the chat. */
export function useLiveWidget(widget: object, visible: boolean, widgets = liveWidgets) {
  useEffect(() => widgets.look(widget, visible), [widgets, widget, visible])
  useEffect(() => () => widgets.leave(widget), [widgets, widget])
  return useSyncExternalStore(widgets.subscribe, () => widgets.runs(widget))
}
