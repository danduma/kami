import { splitReplies } from '../chat/replies.ts'
import type { Message, Transcript } from '../chat/transcript.ts'

type Made = { id: string; createdAt?: string }

/** Finds the place of cards for things that a tool made. The history does not say which call made
 *  what, but the Host's clock does: a task is made while the call that starts it is running.
 *  `at` has them by the block of that call, and `last` are those that no loaded reply made. */
export function placeCards(items: readonly Made[], replies: readonly Message[], results: Transcript['toolResults'], activeTurn: number | null, tool?: string) {
  const after = new Map<string, string[]>(), at = new Map<string, string[]>(), last: string[] = []
  if (!items.length) return { after, at, last }
  const calls = replies.flatMap(message => message.role !== 'assistant' ? [] : message.blocks.flatMap(block => {
    const result = block.type === 'tool' && (!tool || block.name === tool) ? results[block.callId] : undefined
    if (result?.startedAt === undefined) return []
    // Without an end the call is still running, or its turn broke off.
    return [{ message: message.id, block: block.id, from: result.startedAt, to: result.endedAt ?? (message.turn === activeTurn ? Infinity : result.startedAt) }]
  }))
  for (const { id, createdAt } of items) {
    const made = Date.parse(createdAt ?? ''), call = calls.find(({ from, to }) => made >= from && made <= to)
    if (!call) { last.push(id); continue }
    add(after, call.message, id); add(at, call.block, id)
  }
  return { after, at, last }
}
const add = (map: Map<string, string[]>, key: string, id: string) => { const ids = map.get(key); if (ids) ids.push(id); else map.set(key, [id]) }

const shortWords = 220
/** "I'll look through your mail" says nothing once the answer is there. These are the texts of that kind,
 *  with whether they fold away now. An answer of the turn that is still `running` does not count yet, so that
 *  nothing folds while words come in below it. */
export function foldWords(replies: readonly Message[], at: ReadonlyMap<string, readonly string[]>, active: ReadonlySet<string>, running?: number | null) {
  const folds = new Map<string, boolean>()
  let answered = false // By something further down.
  for (let index = replies.length - 1; index >= 0; index--) {
    const { role, blocks, turn } = replies[index], done = running == null || turn !== running
    if (role !== 'assistant') continue
    const has = (block: Message['blocks'][number]) => block.type === 'text' && !!splitReplies(block.text).text.trim()
    const begun = blocks.findIndex(block => at.has(block.id)), before = blocks.slice(0, Math.max(0, begun)).filter(has)
    const [only] = before, text = only?.type === 'text' ? only.text.trim() : ''
    // More than one short line can hold something that the answer does not repeat.
    if (before.length === 1 && text.length <= shortWords && !text.includes('\n')) {
      const tasks = blocks.flatMap(block => at.get(block.id) ?? [])
      folds.set(only.id, (answered || done && blocks.slice(begun).some(has)) && !tasks.some(id => active.has(id)))
    }
    answered ||= done && blocks.some(has)
  }
  return folds
}
