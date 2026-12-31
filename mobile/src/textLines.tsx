import { createContext, useContext, useEffect, useRef, type ComponentRef, type ReactNode } from 'react'
import { Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import type { Line } from '../../frontend/src/chat/glide'

type Part = { view: ComponentRef<typeof View>; /** Where its lines end, from its own top. A piece has one end. */ ends: number[]; piece: boolean }

/** Where the lines of a bubble end, so that it can open to the end of one. */
export class TextLines {
  box: { current: ComponentRef<typeof View> | null } = { current: null }
  private parts = new Map<object, Part>()
  private changed: () => void
  constructor(changed: () => void) { this.changed = changed }

  set(key: object, part: Part) { this.parts.set(key, part); this.changed() }
  delete(key: object) { this.parts.delete(key) }
  /** From the top of the bubble. */
  ends(): Line[] {
    const box = this.box.current, lines: Line[] = []
    if (box) for (const { view, ends, piece } of this.parts.values()) view.measureLayout(box, (_left, top) => { for (const end of ends) lines.push({ bottom: top + end, ...(piece && { piece }) }) }, () => {})
    return lines.sort((a, b) => a.bottom - b.bottom)
  }
}
export const LinesContext = createContext<TextLines | undefined>(undefined)

/** Words that say where their lines end. */
export function LinedText({ style, children }: { style?: StyleProp<TextStyle>; children: ReactNode }) {
  const lines = useContext(LinesContext), view = useRef<ComponentRef<typeof Text>>(null), key = useRef({}).current
  useEffect(() => () => lines?.delete(key), [lines, key])
  return <Text ref={view} style={style} onTextLayout={lines && (({ nativeEvent }) => { if (view.current) lines.set(key, { view: view.current as Part['view'], ends: nativeEvent.lines.map(line => line.y + line.height), piece: false }) })}>{children}</Text>
}

/** A table or a block of code: it shows as a whole, whatever stands in it. */
export function LinedPiece({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const lines = useContext(LinesContext), view = useRef<ComponentRef<typeof View>>(null), key = useRef({}).current
  useEffect(() => () => lines?.delete(key), [lines, key])
  return <View ref={view} collapsable={false} style={style} onLayout={lines && (({ nativeEvent }) => { if (view.current) lines.set(key, { view: view.current, ends: [nativeEvent.layout.height], piece: true }) })}><LinesContext.Provider value={undefined}>{children}</LinesContext.Provider></View>
}
