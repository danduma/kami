import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react'
import { Keyboard, TextInput, type ScrollView, type View } from 'react-native'
import type { AppShell } from '../../../frontend/src/apps/shell'
import type { WidgetField } from './AppWidget'

/**
 * The field of a widget that the owner writes in. `writing` is true while the keyboard is there for it, and
 * `show` moves the chat until the field is between what floats over the top of `chat` (`above`) and the keyboard.
 */
export function useWidgetField(chat: RefObject<ComponentRef<typeof View> | null>, scroll: RefObject<ComponentRef<typeof ScrollView> | null>, above: number) {
  const current = useRef<{ widget: AppShell; field: WidgetField }>(undefined), [writing, setWriting] = useState(false)
  const look = useCallback(() => {
    // A page still names its field after the owner went on to one of Kami's. A new build then need not wait longer.
    if (Keyboard.isVisible() && TextInput.State.currentlyFocusedInput()) current.current?.widget.left()
    setWriting(Boolean(current.current) && Keyboard.isVisible() && !TextInput.State.currentlyFocusedInput())
  }, [])
  useEffect(() => {
    const listeners = [Keyboard.addListener('keyboardDidShow', look), Keyboard.addListener('keyboardDidHide', look)]
    return () => listeners.forEach(listener => listener.remove())
  }, [look])
  function place() {
    const field = current.current?.field
    if (!field) return
    // Measured from the content itself: what the chat last said about its position can be old.
    const content = scroll.current?.getInnerViewRef() as ComponentRef<typeof View> | null | undefined
    content?.measureInWindow((_x, start) => chat.current?.measureInWindow((_cx, top, _width, height) => field.page.measureInWindow((_px, page) => {
      const over = page + field.bottom + 16 - (top + height), under = top + above - (page + field.top)
      const by = over > 0 ? over : under > 0 ? -under : 0
      if (by) scroll.current?.scrollTo({ y: top - start + by, animated: false })
    })))
  }
  const again = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(again.current), [])
  function show() {
    place()
    // The keyboard and the chat can still have been on their way.
    clearTimeout(again.current)
    again.current = setTimeout(() => { if (Keyboard.isVisible()) place() }, 250)
  }
  const shown = useRef(show)
  shown.current = show
  const changed = useCallback((widget: AppShell, field?: WidgetField) => {
    if (field) current.current = { widget, field }
    else if (current.current?.widget === widget) current.current = undefined
    look()
    if (field && Keyboard.isVisible()) shown.current()
  }, [look])
  return { writing, changed, show }
}
