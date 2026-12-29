import { useEffect, useState } from 'react'
import { File, Paths } from 'expo-file-system'
import { sha256 } from 'js-sha256'

/** What is unfolded in the list of chats. `shown` is the chat, with its topic, that was last unfolded for. */
type Open = { topics: string[]; archived: boolean; shown?: string }
const fileOf = (account: string) => new File(Paths.document, 'open-topics-' + sha256(account) + '.json')
function read(account: string): Open {
  try {
    const saved = JSON.parse(fileOf(account).textSync()) as Partial<Open> | null
    return { topics: Array.isArray(saved?.topics) ? saved.topics.filter(slug => typeof slug === 'string') : [], archived: saved?.archived === true, shown: typeof saved?.shown === 'string' ? saved.shown : undefined }
  } catch { return { topics: [], archived: false } }
}
export function forgetOpenTopics(account: string) { try { fileOf(account).delete() } catch { /* Nothing was kept. */ } }

/** Keeps the list as the user left it: it is taken down each time it closes. */
export function useOpenTopics(account: string) {
  const [open, setOpen] = useState(() => read(account))
  useEffect(() => { try { fileOf(account).write(JSON.stringify(open)) } catch { /* They fold again the next time. */ } }, [account, open])
  return {
    ...open,
    toggle: (slug: string) => setOpen(now => ({ ...now, topics: now.topics.includes(slug) ? now.topics.filter(other => other !== slug) : [...now.topics, slug] })),
    /** Unfolds a topic, for a chat that was gone to or dragged into it. */
    unfold: (slug?: string, shown?: string) => setOpen(now => ({ ...now, shown: shown ?? now.shown, topics: !slug || now.topics.includes(slug) ? now.topics : [...now.topics, slug] })),
    toggleArchived: () => setOpen(now => ({ ...now, archived: !now.archived })),
  }
}
