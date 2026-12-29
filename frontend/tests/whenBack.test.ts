import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TranscriptCache } from '../src/chat/transcriptCache.ts'
import { passing, whenBack } from '../src/chat/whenBack.ts'

const refused = (status: number) => Object.assign(Error('refused'), { status })
const tick = (time = 5) => new Promise(resolve => setTimeout(resolve, time))

test('a read waits for a server that is away, and asks once it is back', async () => {
  const cache = new TranscriptCache()
  let asked = 0, settled = false
  const reading = whenBack(async () => { asked++; if (cache.connecting) throw TypeError('Network request failed'); return 'chat' }, cache)
  void reading.finally(() => { settled = true })
  await tick()
  assert.deepEqual([asked, settled], [1, false], 'it does not ask while the server is away')
  cache.connection(false)
  assert.equal(await reading, 'chat')
  assert.equal(asked, 2)
})

test('a server that is there but still starts is asked again, for a while', async () => {
  const cache = new TranscriptCache()
  cache.connection(false)
  let asked = 0
  assert.equal(await whenBack(async () => { if (++asked < 3) throw refused(503); return 'ready' }, cache, { pause: 1 }), 'ready')
  asked = 0
  await assert.rejects(whenBack(async () => { asked++; throw refused(503) }, cache, { pause: 1, tries: 3 }), /refused/)
  assert.equal(asked, 3)
})

test('what the server refuses is said at once, also while the stream is away', async () => {
  let asked = 0
  await assert.rejects(whenBack(async () => { asked++; throw refused(404) }, new TranscriptCache()), /refused/)
  assert.equal(asked, 1)
  assert.deepEqual([400, 401, 403, 404, 409, 500].filter(status => passing(refused(status))), [])
})

test('the wait ends with its time, or when nobody waits any more', async () => {
  const cache = new TranscriptCache(), away = async () => { throw TypeError('away') }
  await assert.rejects(whenBack(away, cache, { patience: 5 }), /away/)
  const left = new AbortController(), reading = whenBack(away, cache, { signal: left.signal })
  await tick(); left.abort()
  await assert.rejects(reading, /away/)
})

test('a read that hangs since before the connection was lost is given up and repeated', async () => {
  const cache = new TranscriptCache()
  let asked = 0
  const reading = whenBack(signal => ++asked > 1 ? Promise.resolve('fresh')
    : new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(Error('aborted')))), cache, { grace: 5, pause: 1 })
  cache.connection(false)
  assert.equal(await reading, 'fresh')
})
