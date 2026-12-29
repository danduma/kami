// What a newcomer sees first, shared by the web and mobile apps: they say what Kami is for,
// choose the AI it thinks with, and give it a name, a look and a way to talk.
import type { BodyId, BotState } from '../bots/bits.ts'

export type Step = { id: 'kind' | 'ai' | 'yours' | 'start'; title: string; text: string; state: BotState }
export const steps: readonly Step[] = [
  { id: 'kind', title: 'Hi, I’m {name}!', text: 'What shall I help you with?', state: 'waiting' },
  { id: 'ai', title: 'Which AI should I use?', text: 'If you already pay for one, I can use it.', state: 'thinking' },
  { id: 'yours', title: 'Now make me yours', text: '', state: 'idle' },
  { id: 'start', title: 'What shall we do first?', text: 'Pick one and I’ll get the conversation going.', state: 'waiting' },
]
export const kinds = [
  { id: 'personal', title: 'My own life', text: 'Mail, days, trips, home and ideas' },
  { id: 'business', title: 'My business', text: 'Customers, invoices, money and the team' },
] as const
/** What Kami says on the screen of the AI once it has one, or while a program is still being installed. */
export function aiWords({ names, waiting }: { names: readonly string[]; waiting: boolean }, t: (text: string, values?: Record<string, string>) => string) {
  if (names.length) return { title: t('I can think with {name}!', { name: names[0] }), text: t('Add another, and I use it when one is used up.') }
  return waiting ? { title: t('Which AI should I use?'), text: t('You can go on while it gets ready.') } : undefined
}
export const starterShapes: BodyId[] = ['square', 'capsule', 'house', 'hex', 'bubble', 'shield', 'star', 'dome', 'clover', 'flower', 'cloud', 'heart']
export const firstShapes = 6
/** Ways to talk. `text` becomes the personality in the user's language, where they can edit it
 *  in Settings; none leaves Kami as it is. The samples all say the same thing. */
export const manners = [
  { id: 'balanced', label: 'Balanced', sample: 'Two of your meetings overlap on Tuesday. Shall I move the second one?', text: '' },
  { id: 'warm', label: 'Warm', sample: 'Tuesday looks full, and two meetings overlap. Don’t worry, I can find a better time for one of them.', text: 'Be warm, patient and encouraging. Notice how I’m doing and enjoy small wins with me, but stay honest.' },
  { id: 'direct', label: 'Direct', sample: 'Tuesday: two meetings clash. I’d move the second.', text: 'Be direct and brief. Start with the answer, skip the pleasantries, and tell me plainly when you disagree.' },
  { id: 'playful', label: 'Playful', sample: 'On Tuesday you’re in two meetings at once. Impressive! Shall I move one, or do we clone you?', text: 'Be playful and light-hearted, with a dry joke now and then. Be serious when the subject is.' },
  { id: 'formal', label: 'Formal', sample: 'Two of your meetings on Tuesday coincide. Would you like me to propose a new time for the second?', text: 'Be polite, precise and businesslike. Write full sentences, without jokes or emoji.' },
] as const
export type Manner = typeof manners[number]
export const mannerText = (manner: Manner, t: (key: string) => string) => manner.text && t(manner.text)
/** The way to talk that a personality text stands for, if the user has not written their own. */
export const mannerOf = (personality: string, t: (key: string) => string) => manners.find(manner => mannerText(manner, t) === personality.trim())
/** The prompt becomes a draft, so the user sends it. */
export const goals = [
  { id: 'business', label: 'Set up my business', prompt: 'Set up my business. Ask me for its name or website, look it up, and show me how you would run it.', body: 'house' },
  { id: 'app', label: 'Build me an app', prompt: 'Help me build a small app for myself. Ask me what it should do.', body: 'hex' },
  { id: 'goal', label: 'Set a goal', prompt: 'Help me set a goal and track it. Ask me what I want to achieve and by when.', body: 'star' },
  { id: 'topic', label: 'Make a topic', prompt: 'Help me set up a topic. Ask me what it is about and what comes next.', body: 'capsule' },
  { id: 'about', label: 'Learn my preferences', prompt: 'Learn my preferences. Ask me a few questions and remember the answers.', body: 'bubble' },
  { id: 'chat', label: 'Just look around', prompt: '', body: 'square' },
] as const satisfies readonly { id: string; label: string; prompt: string; body: BodyId }[]
export const appPrompt = goals.find(goal => goal.id === 'app')!.prompt
export const goalsFor = (business: boolean) => goals.filter(goal => goal.id !== (business ? 'goal' : 'business'))
/** A request for an app is drafted in the Development topic, any other in the main chat. */
export const asksForApp = (id?: string) => id === 'app'
/** Offered under the greeting of a chat that has not begun, as drafts too. */
export const startersFor = (business: boolean) => goalsFor(business).filter((goal): goal is Extract<typeof goals[number], { id: 'business' | 'app' | 'goal' | 'about' }> => goal.id !== 'topic' && goal.id !== 'chat')
/** Kami's own purple, the same in light and dark. */
export const PAINT = { main: '#7a3cc4', edge: '#59259a', on: '#ffffff', shine: '#ffffff40' }
