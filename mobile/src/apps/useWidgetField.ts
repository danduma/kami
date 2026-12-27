import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react'
import { Keyboard, TextInput, type View } from 'react-native'
import type { WidgetField } from './AppWidget'

/**
 * The field of a widget that the owner writes in. `writing` is true while the keyboard is there for it, and
 * `show` moves the chat until the field is between what floats over the top of `chat` (`above`) and the keyboard.
 */
export function useWidgetField(chat: RefObject<ComponentRef<typeof View> | null>, above: number, move: (by: number) => void) {
  const current = useRef<{ widget: object; field: WidgetField }>(undefined), [writing, setWriting] = useState(false)
  const look = useCallback(() => {
    // A page still names its field after the owner went on to one of Kami's.
    setWriting(Boolean(current.current) && Keyboard.isVisible() && !TextInput.State.currentlyFocusedInput())
  }, [])
  useEffect(() => {
    const listeners = [Keyboard.addListener('keyboardDidShow', look), Keyboard.addListener('keyboardDidHide', look)]
    return () => listeners.forEach(listener => listener.remove())
  }, [look])
  function show() {
    const field = current.current?.field
    if (!field) return
    chat.current?.measureInWindow((_x, top, _width, height) => field.page.measureInWindow((_px, page) => {
      const over = page + field.bottom + 16 - (top + height), under = top + above - (page + field.top)
      if (over > 0) move(over); else if (under > 0) move(-under)
    }))
  }
  const shown = useRef(show)
  shown.current = show
  const changed = useCallback((widget: object, field?: WidgetField) => {
    if (field) current.current = { widget, field }
    else if (current.current?.widget === widget) current.current = undefined
    look()
    if (field && Keyboard.isVisible()) shown.current()
  }, [look])
  return { writing, changed, show }
}
