import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseNewKind, saveNewKind } from '../src/accounts/kind.ts'

test('the kind of a new account is saved once its Host runs, and again if that failed', async () => {
  const kept = new Map<string, string>(), sent: unknown[] = []
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) }, removeItem: (key: string) => { kept.delete(key) } }
  let down = true
  const request = async <T,>(path: string, init?: RequestInit) => {
    if (down) throw new Error('unavailable')
    sent.push([path, init?.method, init?.body])
    return { kind: 'business' } as T
  }
  chooseNewKind('firm', 'business', storage); chooseNewKind('olive', 'personal', storage)
  await assert.rejects(saveNewKind('firm', request, storage))
  down = false
  await saveNewKind('olive', request, storage)
  await saveNewKind('firm', request, storage)
  await saveNewKind('firm', request, storage)
  assert.deepEqual(sent, [['/v1/settings/account', 'PUT', '{"kind":"business"}']])
})
