import { stepWords, type ActivityIcon } from '../agents/activity.ts'
import { splitReplies } from './replies.ts'
import type { Block, Message, ToolBlock, Transcript } from './transcript.ts'

type Translate = (text: string, values?: Record<string, string | number>) => string
export type WorkRow = { key: string; icon: ActivityIcon; text: string; times: number; failed: boolean } | { key: string; said: string }
export type Work = {
  /** The tool that the line stands after. */ after: string
  /** What was done, in a few words each, and how long it took. */ words: string[]; milliseconds: number
  /** All of it, in its order. */ rows: WorkRow[]
  /** Texts that only said what comes next. They stand in the line. */ folds: ReadonlyMap<string, boolean> }

// What these made stands in the chat itself.
const shown = /^(show_app|show_map|app|show_card|publish|generateimage|readimage|ask_user_question)$/
const words = (block: Block) => block.type === 'text' ? splitReplies(block.text).text.trim() : ''
/** "I'll look at your calendar" says nothing once the answer is there. A text with a number, a question, a link or
 *  anything marked may say more, and stays. */
const onlySaysWhatComes = (text: string) => text.length <= 220 && !/[\n?？\d*`[\]|]|:\/\//.test(text)

/** The work behind one reply. There is none before something is said after it, or the reply has ended. */
export function workOf(message: Message, results: Transcript['toolResults'], running: boolean, t: Translate): Work | undefined {
  const { blocks } = message, step = (block: ToolBlock) => shown.test(block.name) ? undefined : stepWords(block.name + ': ' + JSON.stringify(block.uses ?? {}), false, t)
  const steps = blocks.flatMap((block, index) => { const what = block.type === 'tool' && step(block); return what ? [{ index, block: block as ToolBlock, what }] : [] })
  if (!steps.length) return
  const first = steps[0], last = steps.at(-1)!, answer = blocks.reduce((at, block, index) => words(block) ? index : at, -1)
  if (running && answer < first.index) return
  const folds = new Map<string, boolean>(), rows: WorkRow[] = []
  let from = Infinity, to = 0
  for (const [index, block] of blocks.entries()) {
    const said = words(block)
    if (said && index < last.index && index < answer && onlySaysWhatComes(said)) { folds.set(block.id, !running); if (!running) rows.push({ key: block.id, said }) }
    const found = steps.find(item => item.index === index)
    if (!found) continue
    const result = results[found.block.callId], failed = result?.status === 'failed' || result?.status === 'cancelled', before = rows.at(-1)
    if (result?.startedAt && result.endedAt) { from = Math.min(from, result.startedAt); to = Math.max(to, result.endedAt) }
    if (before && 'icon' in before && before.text === found.what.text && before.failed === failed) before.times++
    else rows.push({ key: block.id, icon: found.what.icon, text: found.what.text, times: 1, failed })
  }
  const did = rows.flatMap(row => 'icon' in row ? [row] : []), good = did.filter(row => !row.failed)
  return { after: first.block.id, words: [...new Set((good.length ? good : did).map(row => row.text))], milliseconds: to > from ? to - from : 0, rows, folds }
}
/** "12 sec". Nothing for less than a second, or for work that waited for somebody. */
export function workTime(milliseconds: number, language: string) {
  const seconds = Math.round(milliseconds / 1000)
  if (seconds < 1 || seconds >= 3600) return ''
  return new Intl.NumberFormat(language, { style: 'unit', unit: seconds < 60 ? 'second' : 'minute', unitDisplay: 'short' }).format(seconds < 60 ? seconds : Math.round(seconds / 60))
}
