import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { ScrollView, type GestureResponderEvent, type ScrollViewProps } from 'react-native'

export const WorkspaceGestureBlockContext = createContext<(change: number) => void>(() => {})
/** An onTouchStart for content that is dragged sideways, which keeps the drag from opening the list of chats. */
export const KeepSwipeContext = createContext<(event: GestureResponderEvent) => void>(() => {})

/** For what lies over the workspace: React hands its touches to the workspace too. */
export function useBlockWorkspaceGestures(active = true) {
  const block = useContext(WorkspaceGestureBlockContext)
  useEffect(() => { if (!active) return; block(1); return () => block(-1) }, [active, block])
}

/** A row that scrolls sideways in a chat. It keeps swipes only while it has more than fits. */
export function SideScroll({ onLayout, onContentSizeChange, ...props }: Omit<ScrollViewProps, 'horizontal' | 'scrollEnabled' | 'onTouchStart'>) {
  const keepSwipe = useContext(KeepSwipeContext)
  const size = useRef({ width: 0, content: 0 }), [scrolls, setScrolls] = useState(true)
  const measure = () => { const { width, content } = size.current; if (width && content) setScrolls(content > width + 1) }
  return <ScrollView {...props} horizontal scrollEnabled={scrolls} onTouchStart={scrolls ? keepSwipe : undefined}
    onLayout={event => { size.current.width = event.nativeEvent.layout.width; measure(); onLayout?.(event) }}
    onContentSizeChange={(width, height) => { size.current.content = width; measure(); onContentSizeChange?.(width, height) }} />
}
