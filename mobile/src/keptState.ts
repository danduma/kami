import type { Kept } from '../../frontend/src/kept.ts'

/** Read at once, so that a page is there when it draws for the first time. */
export type StateDisk = { read(name: string): string | null; write(name: string, text: string): void }

/** What the pages of one account showed last, on this phone. The app opens with it, and the server only brings it up to date. */
export class KeptState {
  private readonly known = new Map<string, unknown>()
  private readonly texts = new Map<string, string>()
  private readonly waiting = new Map<string, ReturnType<typeof setTimeout>>()
  /** The addresses whose answers a page begins with. */
  private readonly wanted = new Set<string>()
  private stopped = false
  private readonly disk: StateDisk
  private readonly pause: number
  constructor(disk: StateDisk, pause = 800) { this.disk = disk; this.pause = pause }

  kept<T>(name: string): Kept<T> { return { read: () => this.read<T>(name), write: value => this.write(name, value) } }

  /** What this address answered last. From now on its answers are kept. */
  last<T>(path: string): T | undefined { this.wanted.add(path); return this.read<T>('GET ' + path) }
  answered(path: string, value: unknown) { if (this.wanted.has(path)) this.write('GET ' + path, value) }

  /** Saves what is not saved yet, for when the app may end. */
  flush() { for (const name of [...this.waiting.keys()]) this.save(name) }
  /** The account is left for good. Nothing may be written after it was forgotten. */
  stop() { this.stopped = true; for (const timer of this.waiting.values()) clearTimeout(timer); this.waiting.clear() }

  private read<T>(name: string): T | undefined {
    if (this.known.has(name)) return this.known.get(name) as T
    let value: unknown
    try {
      const text = this.disk.read(name), saved = JSON.parse(text ?? 'null')
      if (saved?.version === 1) { value = saved.value; this.texts.set(name, text!) }
    } catch { /* A damaged copy is none. */ }
    this.known.set(name, value)
    return value as T
  }
  private write(name: string, value: unknown) {
    if (this.stopped) return
    this.known.set(name, value)
    if (!this.waiting.has(name)) this.waiting.set(name, setTimeout(() => this.save(name), this.pause))
  }
  private save(name: string) {
    clearTimeout(this.waiting.get(name)); this.waiting.delete(name)
    try {
      const text = JSON.stringify({ version: 1, value: this.known.get(name) })
      if (text === this.texts.get(name)) return
      this.disk.write(name, text); this.texts.set(name, text)
    } catch { /* The phone is full. The page then comes from the server. */ }
  }
}
