import { useMemo, useRef, useState } from 'react'
import type { Message, Transcript } from '../chat/transcript'
import { foldWords, placeCards } from './placeCards'
import { useAccounts, useTasks } from './useAgents'

/** What the agents do for one chat, by the reply that started it. An agent that is given more work has another line
 *  where that was asked for, so these are pieces of tasks. `last` are those that stand at the end.
 *  `replies` are as far as they are shown, `known` is all that has come, and `answering` says that words still come in. */
export function useChatWork(chat: string, replies: readonly Message[], results: Transcript['toolResults'], activeTurn: number | null, known: readonly Message[], answering: boolean) {
  const { rows } = useTasks(), { accounts } = useAccounts()
  const shown = useRef(new Set<string>()), [opened] = useState(Date.now)
  const tasks = useMemo(() => rows.flatMap(row => row.pieces).filter(piece => piece.chats.includes(chat)), [rows, chat])
  return useMemo(() => {
    const work = placeCards(tasks, replies, results, activeTurn), signIns = placeCards(accounts.map(row => ({ id: row.id, createdAt: row.signInAt })), replies, results, activeTurn, 'agent_account')
    // What an earlier part of the history began is shown at the end while it runs, and stays there once somebody may be reading it.
    // One that the reply of this moment has just begun waits for its place there, and would only jump from the end to it.
    const placed = placeCards(tasks, known, results, activeTurn).at, coming = new Set([...placed.values()].flat())
    const waits = (row: typeof tasks[number]) => coming.has(row.id) || activeTurn !== null && Date.parse(row.createdAt) > opened
    const last = tasks.filter(row => work.last.includes(row.id) && (shown.current.has(row.id) || row.active && !waits(row))).map(row => row.id)
    last.forEach(id => shown.current.add(id))
    const folds = foldWords(replies, work.at, new Set(tasks.filter(row => row.active).map(row => row.id)),
      activeTurn ?? (answering ? replies.filter(message => message.role === 'assistant').at(-1)?.turn : null))
    return { tasks: work.after, at: work.at, folds, signIns: signIns.after, last, count: tasks.length }
  }, [tasks, accounts, replies, results, activeTurn, known, answering, opened])
}
