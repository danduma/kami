// The streets come from OpenFreeMap, which draws them from OpenStreetMap. A page cannot reach the internet, so
// every part goes through app.fetch, under the address `ofm://`. Only what is on the screen is asked for.
import { app } from '@kami/apps'
import maplibre from 'maplibre-gl'

const home = 'https://tiles.openfreemap.org/', day = 24 * 3600_000
type Part = { url: string; at: number; data: ArrayBuffer }

// Parts are kept on the device where the page has a place of its own, as on the phone, and otherwise while it is open.
const memory = new Map<string, Part>(), most = 700
const opened = new Promise<IDBDatabase | null>(done => {
  try {
    const request = indexedDB.open('map-parts', 1)
    request.onupgradeneeded = () => { request.result.createObjectStore('parts', { keyPath: 'url' }).createIndex('at', 'at') }
    request.onsuccess = () => { done(request.result); void tidy(request.result) }
    request.onerror = request.onblocked = () => done(null)
  } catch { done(null) }
})
const answer = <T>(request: IDBRequest<T>) => new Promise<T | undefined>(done => { request.onsuccess = () => done(request.result); request.onerror = () => done(undefined) })
/** The oldest go when there are too many. */
async function tidy(base: IDBDatabase) {
  try {
    const parts = base.transaction('parts', 'readwrite').objectStore('parts'), extra = (await answer(parts.count()) ?? 0) - most
    if (extra <= 0) return
    const cursor = parts.index('at').openCursor(); let left = extra + 100
    cursor.onsuccess = () => { if (cursor.result && left-- > 0) { cursor.result.delete(); cursor.result.continue() } }
  } catch { /* It is only a store of copies. */ }
}
async function kept(url: string) {
  const base = memory.has(url) ? null : await opened
  try { return memory.get(url) ?? (base ? await answer<Part | undefined>(base.transaction('parts').objectStore('parts').get(url)) : undefined) } catch { return undefined }
}
async function keep(part: Part) {
  if (memory.size > 400) memory.delete(memory.keys().next().value!)
  memory.set(part.url, part)
  try { (await opened)?.transaction('parts', 'readwrite').objectStore('parts').put(part) } catch { /* As above. */ }
}

// A few at a time, the newest first: what was asked for before a quick move is often no longer on the screen.
const waiting: (() => void)[] = []
let busy = 0
async function turn<T>(work: () => Promise<T>) {
  if (busy >= 6) await new Promise<void>(go => waiting.push(go))
  busy++
  try { return await work() } finally { busy--; waiting.pop()?.() }
}

async function load(url: string, stopped: () => boolean): Promise<ArrayBuffer> {
  const age = url === home + 'planet' ? day : 30 * day, old = await kept(url)
  if (old && Date.now() - old.at < age) return old.data
  try {
    return await turn(async () => {
      if (stopped()) throw new DOMException('', 'AbortError')
      const response = await app.fetch(url) as Response
      // The sea and the desert have no tile.
      if (!response.ok && response.status !== 404) throw Error('The map server answered ' + response.status)
      const data = response.ok && response.status !== 204 ? await response.arrayBuffer() : new ArrayBuffer(0)
      void keep({ url, at: Date.now(), data })
      return data
    })
  } catch (error) { if (old) return old.data; throw error }
}

let ready = false
export function useTiles() {
  if (ready) return
  ready = true
  maplibre.addProtocol('ofm', async (request, abort) => {
    const data = await load(home + request.url.slice('ofm://'.length), () => abort.signal.aborted)
    if (request.type !== 'json') return { data: data.slice(0) }
    const about = JSON.parse(new TextDecoder().decode(data))
    about.tiles = about.tiles.map((url: string) => url.replace(home, 'ofm://'))
    return { data: about }
  })
}

const pictures = new Map<string, Promise<string>>()
/** A photo of a place as an address that the page may show. */
export function picture(url: string) {
  const known = pictures.get(url) ?? turn(async () => {
    const response = await app.fetch(url) as Response, type = response.headers.get('content-type') ?? ''
    if (!response.ok || !/^image\/(jpeg|png|webp|avif|gif)/.test(type)) throw Error('No picture')
    return URL.createObjectURL(await response.blob())
  })
  pictures.set(url, known)
  return known
}
