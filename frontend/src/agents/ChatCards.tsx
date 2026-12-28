import { useMemo } from 'react'
import { Grow } from '../chat/Grow'
import type { Message, Transcript } from '../chat/transcript'
import { SignInCard } from './SignInSteps'
import { TaskCard } from './TaskCard'
import { useChatWork } from './useChatWork'

/** The cards of what the agents do for one chat, each where its reply started it. */
export function useAgentCards(chat: string, replies: readonly Message[], results: Transcript['toolResults'], activeTurn: number | null, known: readonly Message[], answering: boolean) {
  const work = useChatWork(chat, replies, results, activeTurn, known, answering)
  return useMemo(() => {
    const card = (id: string) => ({ key: id, node: <TaskCard id={id} /> })
    return {
      after: (message: string) => work.signIns.get(message)?.map(id => <Grow key={id}><SignInCard account={id} /></Grow>),
      inside: (message: string) => work.tasks.has(message), at: work.at, folds: work.folds, card,
      last: work.last.map(card), count: work.count,
    }
  }, [work])
}
