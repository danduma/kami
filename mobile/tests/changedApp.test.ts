import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChangedApp, type Choices, type Pages } from '../src/self/changedApp.ts'

const home = 'https://kami.example', other = 'https://other.example'
const pages = (version: string, native = 'n1'): Pages => ({ version, native, files: [{ path: 'index.bundle', sha256: 'a', size: 1 }] })
function phone(offers: Record<string, Pages | undefined | Error>, choices: Choices = { servers: {} }) {
  const did: string[] = [], at = { running: undefined as string | undefined, failed: undefined as string | undefined, occupied: false, choices, breaks: false }
  let server: string | undefined, anew = false
  const start = () => new ChangedApp({
    native: 'n1', load: () => at.choices, save: next => { at.choices = next }, occupied: () => at.occupied,
    offered: async server => { const offer = offers[server]; if (offer instanceof Error) throw offer; return offer },
    opener: {
      state: () => at, started: () => {},
      fetch: async (version, from) => { if (at.breaks) throw new Error('away'); did.push('fetch ' + version + ' ' + from) },
      use: async version => { did.push('use ' + version); at.running = version; anew = true; void now.check() }, leave: async () => { did.push('leave'); at.running = undefined; anew = true },
    },
  })
  let now = start()
  // Other pages start the whole app anew, and the old one does nothing more meanwhile.
  const then = async (looked: Promise<void>) => { await looked; await now.check(); while (anew) { anew = false; now = start(); await now.follow(server) } }
  const app = { get: () => now.get(), check: () => then(now.check()), choose: (on: boolean) => then(now.choose(on)), follow: (next: string) => { server = next; return then(now.follow(next)) } }
  return { app, at, did, offers }
}

test('changed pages open only after the owner allowed their server, and then follow it', async () => {
  const { app, at, did, offers } = phone({ [home]: pages('v1') })
  await app.follow(home)
  assert.deepEqual([app.get(), did], ['asked', []])
  await app.choose(true)
  assert.deepEqual(did, [`fetch v1 ${home}/v1/interface/phone/android`, 'use v1'])
  await app.check(); assert.equal(app.get(), 'shown')
  offers[home] = pages('v2'); await app.check(); assert.equal(at.running, 'v2')
  offers[home] = undefined; await app.check() // The owner went back.
  assert.deepEqual([app.get(), at.running], ['own', undefined])
})

test('a server that is away changes nothing, and turning them off opens the own pages', async () => {
  const { app, at, offers } = phone({ [home]: pages('v1') }, { servers: { [home]: true } })
  await app.follow(home); await app.check()
  offers[home] = new Error('away'); await app.check()
  assert.deepEqual([app.get(), at.running], ['shown', 'v1'])
  offers[home] = pages('v1'); await app.choose(false)
  assert.deepEqual([app.get(), at.running], ['off', undefined])
})

test('pages of one server never stay for an account on another one, even if that does not answer', async () => {
  const { app, at } = phone({ [home]: pages('v1'), [other]: new Error('away') }, { servers: { [home]: true } })
  await app.follow(home); assert.equal(at.running, 'v1')
  await app.follow(other); assert.equal(at.running, undefined)
})

test('pages for another build of the app, and those that did not start, are left alone', async () => {
  const { app, at, did } = phone({ [home]: pages('v1', 'n2') }, { servers: { [home]: true } })
  await app.follow(home); assert.deepEqual([app.get(), did], ['another', []])
  const second = phone({ [home]: pages('v1') }, { servers: { [home]: true } })
  second.at.failed = 'v1'; await second.app.follow(home)
  assert.deepEqual([second.app.get(), second.did], ['broken', []])
  second.offers[home] = pages('v2'); await second.app.check(); assert.equal(second.at.running, 'v2')
  assert.equal(at.running, undefined)
})

test('nothing is lost: the pages wait for a message being written, and a failed download is tried again', async () => {
  const { app, at, did } = phone({ [home]: pages('v1') }, { servers: { [home]: true } })
  at.occupied = true; await app.follow(home)
  assert.deepEqual([app.get(), at.running], ['waiting', undefined])
  at.occupied = false; at.breaks = true; await app.check(); assert.equal(app.get(), 'missing')
  at.breaks = false; await app.check()
  assert.deepEqual([at.running, did.at(-1)], ['v1', 'use v1'])
})

test('a request that fails right after the owner said yes is made again', async () => {
  const { app, at, offers } = phone({ [home]: pages('v1') })
  await app.follow(home); assert.equal(app.get(), 'asked')
  offers[home] = new Error('away'); await app.check(); assert.equal(app.get(), 'asked')
  await app.choose(true); assert.equal(app.get(), 'missing')
  offers[home] = pages('v1'); await app.check(); assert.equal(at.running, 'v1')
})
