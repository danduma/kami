import type { ChatDisk } from './chat/keptChats.ts'
import { platform } from './platform.ts'

/** The last state of something, on this device. It is shown at the next start until the server has answered. */
export type Kept<T> = { read(): T | undefined; write(value: T): void }

const version = 1, pause = 800
/** Another server can have an account of the same name. */
const folder = (account: string) => platform.storage + '-kept/' + platform.origin() + '/' + account + '/'
const waiting = new Map<string, { value: () => unknown; timer: ReturnType<typeof setTimeout> }>()

function save(key: string) {
  const entry = waiting.get(key)
  if (!entry) return
  clearTimeout(entry.timer); waiting.delete(key)
  try { localStorage.setItem(key, JSON.stringify({ version, value: entry.value() })) } catch { /* It is full or off. The next start waits for the server. */ }
}
/** Saves what is not saved yet, for when the page may end. */
export function flushKept() { for (const key of [...waiting.keys()]) save(key) }

/** `account` with '' keeps nothing. */
export function kept<T>(account: string, name: string): Kept<T> {
  const key = folder(account) + name
  return {
    read() {
      const next = waiting.get(key)
      if (next) return next.value() as T
      try { const saved = JSON.parse(localStorage.getItem(key) ?? 'null'); return saved?.version === version ? saved.value as T : undefined } catch { return undefined }
    },
    write(value) {
      clearTimeout(waiting.get(key)?.timer)
      waiting.set(key, { value: () => value, timer: setTimeout(() => save(key), pause) })
    },
  }
}

const mostChats = 12
/** The ends of the chats that were open last. The storage of a page is small, so the oldest make way. */
export function keptChatDisk(account: string): ChatDisk {
  const place = folder(account) + 'chat/', list = folder(account) + 'chats'
  const ids = (): string[] => { try { const saved = JSON.parse(localStorage.getItem(list) ?? '[]'); return Array.isArray(saved) ? saved : [] } catch { return [] } }
  const keep = (next: string[]) => localStorage.setItem(list, JSON.stringify(next))
  const drop = (id: string) => localStorage.removeItem(place + id)
  return {
    read: id => localStorage.getItem(place + id),
    write(id, text) {
      let next = [id, ...ids().filter(other => other !== id)]
      for (;;) {
        for (const old of next.splice(mostChats)) drop(old)
        try { localStorage.setItem(place + id, text); return keep(next) }
        catch (error) {
          const last = next.at(-1)
          if (!last || last === id) { drop(id); keep(next.filter(other => other !== id)); throw error }
          drop(last); next = next.slice(0, -1)
        }
      }
    },
    remove(id) { drop(id); keep(ids().filter(other => other !== id)) },
  }
}

/** Whoever signs out leaves nothing behind. */
export function forgetKept(account: string) {
  const own = folder(account)
  for (const [key, { timer }] of waiting) if (key.startsWith(own)) { clearTimeout(timer); waiting.delete(key) }
  try { for (const key of Object.keys(localStorage)) if (key.startsWith(own)) localStorage.removeItem(key) } catch { /* Nothing was kept. */ }
}
