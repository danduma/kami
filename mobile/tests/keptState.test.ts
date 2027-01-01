import assert from 'node:assert/strict'
import { test } from 'node:test'
import { KeptState } from '../src/keptState.ts'

function memory() {
  const files = new Map<string, string>(), writes: string[] = []
  return { files, writes, disk: { read: (name: string) => files.get(name) ?? null, write: (name: string, text: string) => { writes.push(name); files.set(name, text) } } }
}

test('what a page showed is there at once when the app starts again', () => {
  const { disk } = memory(), state = new KeptState(disk)
  assert.equal(state.last('/v1/board'), undefined)
  state.answered('/v1/board', { goals: ['piano'] })
  state.kept('place').write({ chat: 'trip' })
  state.flush()
  const next = new KeptState(disk)
  assert.deepEqual(next.last('/v1/board'), { goals: ['piano'] })
  assert.deepEqual(next.kept('place').read(), { chat: 'trip' })
})

test('only the answers that a page begins with are kept, and the same one is written once', () => {
  const { files, writes, disk } = memory(), state = new KeptState(disk)
  state.answered('/v1/sessions?limit=100', []); state.flush()
  assert.equal(files.size, 0)
  state.last('/v1/board')
  for (const _ of [1, 2, 3]) { state.answered('/v1/board', { goals: [] }); state.flush() }
  assert.equal(writes.length, 1)
  const next = new KeptState(disk)
  next.last('/v1/board'); next.answered('/v1/board', { goals: [] }); next.flush()
  assert.equal(writes.length, 1, 'the same answer after a start is not written again')
})

test('it writes by itself a moment later, and never after the account was forgotten', async () => {
  const { files, disk } = memory(), state = new KeptState(disk, 1), wait = () => new Promise(resolve => setTimeout(resolve, 10))
  state.kept('a').write(1); await wait()
  assert.equal(files.size, 1)
  state.kept('b').write(2); state.stop(); await wait(); state.kept('c').write(3); state.flush(); await wait()
  assert.equal(files.size, 1)
})

test('a damaged copy is none, and a full phone is no error', () => {
  for (const text of ['', '{', '{"version":2,"value":1}', 'null']) assert.equal(new KeptState({ read: () => text, write() {} }).last('/v1/board'), undefined)
  const full = new KeptState({ read: () => null, write() { throw Error('full') } })
  full.kept('a').write(1); full.flush()
  assert.equal(full.kept('a').read(), 1)
})
