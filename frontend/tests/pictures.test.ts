import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inTurn, smallPicture } from '../src/chat/pictures.ts'
import { liveCaption } from '../src/chat/liveCall.ts'

test('a small copy is asked for at any address of a picture', () => {
  assert.equal(smallPicture('/v1/documents/one/content', 1600), '/v1/documents/one/content?preview=1600')
  assert.equal(smallPicture('/v1/sessions/one/files/content?path=a.png', 640), '/v1/sessions/one/files/content?path=a.png&preview=640')
})

test('the message box shows the words of the person, and never those of Kami', () => {
  const live = { phase: 'live' as const, muted: false, working: false }
  assert.equal(liveCaption({ ...live, caption: { role: 'user', text: 'Buy milk', final: true } }), 'Buy milk')
  assert.equal(liveCaption({ ...live, caption: { role: 'assistant', text: 'On it', final: false } }), undefined)
  assert.equal(liveCaption(live), undefined)
})

test('pictures load two at a time, and one that is not needed any more lets the next one pass', async () => {
  const ends: (() => void)[] = [], begun: number[] = [], gone = new AbortController()
  const load = (id: number, signal?: AbortSignal) => inTurn(() => { begun.push(id); return new Promise<number>(resolve => ends.push(() => resolve(id))) }, signal)
  const settle = () => new Promise(resolve => setTimeout(resolve))
  const all = [load(1), load(2), load(3, gone.signal).catch(() => 'left'), load(4)]
  await settle(); assert.deepEqual(begun, [1, 2])
  gone.abort(); ends[0](); await settle(); assert.deepEqual(begun, [1, 2, 4])
  ends[1](); ends[2](); assert.deepEqual(await Promise.all(all), [1, 2, 'left', 4])
  const last = load(5); await settle(); assert.equal(begun.at(-1), 5); ends[3](); await last
})
