import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { VoiceLevels } from './voiceLevels'

/** The spoken conversation, as the message box shows it. There is one at a time. */
export type VoiceLine = {
  chat: string
  label: string
  pose: 'idle' | 'waiting' | 'thinking' | 'working'
  /** What is being said, or why it does not work. */
  caption?: string; problem?: boolean
  /** The person's voice, where the sound goes to the Host. */ levels?: VoiceLevels
  /** What the button with the microphone does: mute and unmute, begin to talk, end a turn, or nothing at the moment. */
  mic: 'on' | 'muted' | 'talk' | 'listening' | 'wait'
  press: () => void; end: () => void
}
let line: VoiceLine | undefined
const listeners = new Set<() => void>()
function show(next?: VoiceLine) { line = next; listeners.forEach(listener => listener()) }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
/** The conversation in this chat, if there is one. */
export function useVoiceLine(chat: string | undefined) {
  const now = () => line && line.chat === chat ? line : undefined
  return useSyncExternalStore(subscribe, now, now)
}
export function useOnCall(chat: string | undefined) {
  const now = () => Boolean(line && line.chat === chat)
  return useSyncExternalStore(subscribe, now, now)
}

/** Shows a conversation for as long as the component that has it is there. */
export function useShownLine(next: VoiceLine) {
  const { chat, label, pose, caption, problem, levels, mic } = next, calls = useRef(next)
  calls.current = next
  useLayoutEffect(() => {
    const press = () => calls.current.press(), end = () => calls.current.end()
    show({ chat, label, pose, caption, problem, levels, mic, press, end })
  }, [chat, label, pose, caption, problem, levels, mic])
  useLayoutEffect(() => () => { if (line?.chat === chat) show() }, [chat])
}

/** The names of the microphone's button. */
export const micLabels = { on: 'Mute microphone', muted: 'Mute microphone', talk: 'Tap to talk', listening: 'Listening…', wait: 'Mute microphone' } as const
