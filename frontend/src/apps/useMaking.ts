import { useTasks } from '../agents/useAgents'
import type { AppRow } from './bridge'

// Between the creation of an app and the start of its agent.
const starting = 2 * 60_000

/** What an app without a build yet is at: an agent makes it, or nobody is at it. */
export function useMaking(app?: AppRow): 'making' | 'resting' | undefined {
  const { rows, loaded } = useTasks()
  if (!app || app.published) return
  const works = !loaded || rows.some(row => row.active && app.chat && row.chats.includes(app.chat))
  return works || Date.now() - Date.parse(app.updatedAt) < starting ? 'making' : 'resting'
}
