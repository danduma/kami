/** What the live stream knows about the server. `TranscriptCache` is one. */
export type Connection = { connecting: boolean; subscribe(key: '@connection', listener: () => void): () => void }

/** For what comes before the stream: it only asks again, a few times. */
export const noStream: Connection = { connecting: false, subscribe: () => () => {} }

/** The server was not reached, or is still starting. Asking again helps, and there is nothing to tell the owner. */
export function passing(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status !== 'number' || [408, 425, 429, 502, 503, 504].includes(status)
}

type Options = {
  signal?: AbortSignal | null
  /** How long it waits for the server, in milliseconds. */
  patience?: number
  /** How often it asks a server that is there. */
  tries?: number
  /** The first pause between two tries, and how long a read may go on after the server came back. */
  pause?: number; grace?: number
}

/** For the reads of any page. An update takes about a minute, and a restart of Docker some more. Then the page may say that something is wrong. */
export const pagePatience = { patience: 180_000, tries: 2 }
export const isRead = (options?: { method?: string }) => !options?.method || options.method === 'GET'

/** Resolves when the server is back, when the time is over, or when nobody waits any more. */
export function back(connection: Connection, time: number, signal?: AbortSignal | null) {
  return new Promise<void>(resolve => {
    const done = () => { stop(); clearTimeout(timer); signal?.removeEventListener('abort', done); resolve() }
    const stop = connection.subscribe('@connection', () => { if (!connection.connecting) done() })
    const timer = Number.isFinite(time) ? setTimeout(done, time) : undefined
    signal?.addEventListener('abort', done)
  })
}
export function rest(time: number, signal?: AbortSignal | null) {
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve() }
    const timer = setTimeout(done, time)
    signal?.addEventListener('abort', done)
  })
}

/** Reads from the server. While it is away, for example for an update, this waits for it instead of failing.
 *  Only for what may be asked twice. What the server refuses, and what still fails once it is there, is thrown. */
export async function whenBack<T>(read: (signal: AbortSignal) => Promise<T>, connection: Connection, { signal, patience = Infinity, tries = 4, pause = 500, grace = 3000 }: Options = {}): Promise<T> {
  const until = Date.now() + patience
  for (let failed = 0; ;) {
    const own = new AbortController(), leave = () => own.abort()
    let late: ReturnType<typeof setTimeout> | undefined
    // A read from before the connection was lost may never end.
    const stop = connection.subscribe('@connection', () => { clearTimeout(late); if (!connection.connecting) late = setTimeout(leave, grace) })
    if (signal?.aborted) leave()
    signal?.addEventListener('abort', leave)
    try { return await read(own.signal) }
    catch (error) {
      if (signal?.aborted || !passing(error)) throw error
      if (connection.connecting) {
        const time = until - Date.now()
        if (time > 0) await back(connection, time, signal)
        if (connection.connecting) throw error
      } else if (++failed >= tries) throw error
      else await rest(Math.min(pause * 2 ** (failed - 1), 5000), signal)
      if (signal?.aborted) throw error
    } finally { stop(); clearTimeout(late); signal?.removeEventListener('abort', leave) }
  }
}
