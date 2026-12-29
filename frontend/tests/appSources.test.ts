import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'
import { AppCache, type AppStorage } from '../src/apps/cache.ts'
import { handleAppMessage, isRecordMethod, type AppRequest } from '../src/apps/bridge.ts'
import type { SourceSnapshot } from '../src/apps/sources.ts'

const runtime = readFileSync(new URL('../../internal/apps/runtime.go', import.meta.url), 'utf8').split('const bridgeJS = `')[1].split('`')[0]
type Row = { collection: string; id: string; value: any; deleted: boolean; position: number; updatedAt: string }

/** A Host with two linked apps, a page that uses the link, and a connection that can be cut. */
function setup(kept: Map<string, SourceSnapshot> = new Map()) {
  const host = { rows: new Map<string, Row>(), online: true, refuse: '', paths: [] as string[], position: 0 }
  const network: AppRequest = async <T>(path: string, options?: RequestInit) => {
    host.paths.push((options?.method ?? 'GET') + ' ' + path)
    if (!host.online) throw Error('offline')
    if (host.refuse) throw Object.assign(Error('refused'), { status: 403, details: { error: host.refuse } })
    const url = new URL(path, 'https://kami.invalid')
    if (url.pathname === '/v1/apps') return [] as T
    if (url.pathname.endsWith('/connect')) return { pending: true, approval: { id: 'card' } } as T
    if (options?.method === 'POST') {
      const { changes } = JSON.parse(String(options.body))
      return { results: changes.map((c: any) => {
        const old = host.rows.get(c.id)
        const row = { collection: c.collection, id: c.id, value: { ...old?.value, ...c.value }, deleted: false, position: ++host.position, updatedAt: 'now' }
        host.rows.set(c.id, row)
        return { record: row }
      }) } as T
    }
    const [, collection, id] = url.pathname.split('/records/')[1].match(/^([^/]+)(?:\/(.+))?$/)!
    if (id) return structuredClone(host.rows.get(id)) as T
    return { source: 'travel-id', records: structuredClone([...host.rows.values()].filter(r => r.collection === collection)) } as T
  }
  const storage: AppStorage = { read: async () => undefined, write: async () => {}, remove: async () => {},
    records: { read: async () => undefined, write: async () => {}, remove: async () => {} },
    sources: { read: async id => structuredClone(kept.get(id)), write: async (id, value) => { kept.set(id, value) }, remove: async id => { kept.delete(id) } } }
  const cache = new AppCache(network, storage)
  let receive: (e: any) => void = () => {}
  const parent: any = {}, window: any = { parent, addEventListener: (_: string, fn: any) => { receive = fn } }
  const post = (data: unknown) => receive({ source: parent, data })
  parent.postMessage = (message: any) => { assert.ok(isRecordMethod(message)); void handleAppMessage(message, 'budget', cache.pageRequest('budget')).then(reply => post(reply && JSON.parse(JSON.stringify(reply)))) }
  vm.runInNewContext(runtime, { window, crypto, Uint8Array, setTimeout, clearTimeout })
  cache.sources('budget').watch(source => post({ channel: 'kami-app-source-changed', source }))
  host.rows.set('lisbon', { collection: 'trips', id: 'lisbon', value: { city: 'Lisbon', cost: 420 }, deleted: false, position: 1, updatedAt: 'then' })
  return { host, cache, kept, trips: window.kami.linked('travel').collection('trips'), linked: window.kami.linked('travel') }
}
const until = async (done: () => boolean) => { for (let n = 0; !done(); n++) { assert.ok(n < 500, 'nothing happened'); await new Promise(r => setTimeout(r, 2)) } }

test('a page reads another app through the Host and hears of its changes', async () => {
  const { host, cache, trips } = setup()
  const heard: number[][] = [], stop = trips.watch({ where: { cost: { gt: 1 } }, orderBy: '-cost', limit: 5 }, (rows: Row[]) => heard.push(rows.map(r => r.value.cost)))
  await until(() => heard.length === 1)
  assert.equal(decodeURIComponent(host.paths[0]), 'GET /v1/apps/budget/linked/travel/records/trips?where={"cost":{"gt":1}}&orderBy=-cost&limit=5')
  host.rows.get('lisbon')!.value.cost = 500
  cache.changed({ app: 'unrelated', build: 'x', position: 9 })
  cache.changed({ app: 'travel-id', build: 'x', position: 2 })
  await until(() => heard.length === 2)
  assert.deepEqual(heard, [[420], [500]])
  stop()
})

test('the last answers stay for offline use, with the changes that wait', async () => {
  const first = setup()
  assert.equal((await first.trips.list())[0].value.cost, 420)
  first.host.online = false
  assert.equal((await first.trips.patch('lisbon', { cost: 450 })).value.city, 'Lisbon')
  await first.trips.put({ city: 'Porto', cost: 90 }, 'porto')
  assert.deepEqual((await first.trips.list()).map((r: Row) => r.value.cost), [450, 90])
  assert.equal((await first.cache.unsent('budget').status()).pending, 2)

  // The app was closed. It opens again without a connection, and then there is one.
  const again = setup(first.kept)
  again.host.online = false
  assert.deepEqual((await again.trips.list()).map((r: Row) => r.value.cost), [450, 90])
  again.host.online = true
  await again.cache.sources('budget').sync()
  assert.equal(again.host.rows.get('lisbon')!.value.cost, 450)
  assert.equal(again.host.rows.get('porto')!.value.city, 'Porto')
  assert.equal((await again.cache.unsent('budget').status()).pending, 0)
})

test('a page gets the refusal, and what it may not read any more is forgotten', async () => {
  const { host, trips, cache, kept } = setup()
  await trips.list()
  host.refuse = 'app_link_read_only'
  await assert.rejects(trips.patch('lisbon', { cost: 1 }), { code: 'app_link_read_only' })
  assert.equal((await cache.unsent('budget').status()).pending, 0)
  host.refuse = 'app_link_off'
  await assert.rejects(trips.list(), { code: 'app_link_off' })
  host.refuse = ''; host.online = false
  await assert.rejects(trips.list())
  assert.deepEqual(kept.get('budget')!.answers, [])
})

test('a change that is refused after a time offline waits for the owner and holds up nothing', async () => {
  const { host, trips, cache } = setup()
  host.online = false
  await trips.put({ cost: 1 }, 'a')
  host.online = true; host.refuse = 'app_link_read_only'
  await cache.unsent('budget').sync().catch(() => {})
  host.refuse = ''
  await trips.put({ cost: 2 }, 'b')
  assert.equal(host.rows.get('b')!.value.cost, 2)
  assert.deepEqual(await cache.unsent('budget').status(), { pending: 1, refused: 1, error: 'app_link_read_only', approval: undefined })
  await cache.unsent('budget').discardRefused()
  assert.equal((await cache.unsent('budget').status()).pending, 0)
})

test('a page asks for a link and cannot reach anything else through it', async () => {
  const { cache, linked, host } = setup()
  assert.deepEqual({ ...(await linked.connect({ app: 'Travel Journal', collections: ['trips'] })) }.pending, true)
  const before = host.paths.length
  for (const source of [['linked', '../links'], ['links', 'travel'], ['linked', ''], 'linked/travel']) {
    const reply = await handleAppMessage({ channel: 'kami-app', id: '1', method: 'source.read', args: { source, path: ['records', 'x'] } }, 'budget', cache.pageRequest('budget'))
    assert.ok(reply?.error, String(source))
  }
  const preview = await handleAppMessage({ channel: 'kami-app', id: '1', method: 'source.write', args: { source: ['linked', 'travel'], changes: [] } }, 'budget', cache.pageRequest('budget', true), true)
  assert.equal(preview?.code, 'read_only')
  assert.equal(host.paths.length, before)
})

test('a page uses a shared database: pages, sums, commands, and why something does not fit', async () => {
  const calls: string[] = [], changed: unknown[] = []
  const network: AppRequest = async <T>(path: string, options?: RequestInit) => {
    calls.push([options?.method ?? 'GET', decodeURIComponent(path.replace('/v1/apps/budget', '')), options?.body && Object.keys(JSON.parse(String(options.body))).join()].filter(Boolean).join(' '))
    if (path.includes('/commands/')) return { output: { number: '001' } } as T
    if (path.includes('/sum/')) return { groups: [{ currency: 'EUR', sum: 5, count: 1 }] } as T
    if (options?.method === 'POST') throw Object.assign(Error('bad'), { status: 400, details: { error: 'shared_record_invalid', field: 'price', reason: 'expects whole cents' } })
    return { records: [{ collection: 'things', id: 'a', value: { name: 'Tea' }, deleted: false, position: 1, updatedAt: '' }], total: 7 } as T
  }
  const cache = new AppCache(network, { read: async () => undefined, write: async () => {}, remove: async () => {} })
  let receive: (e: any) => void = () => {}
  const parent: any = {}, window: any = { parent, addEventListener: (_: string, fn: any) => { receive = fn } }
  parent.postMessage = (message: any) => { void handleAppMessage(message, 'budget', cache.pageRequest('budget')).then(reply => receive({ source: parent, data: JSON.parse(JSON.stringify(reply)) })) }
  vm.runInNewContext(runtime, { window, crypto, Uint8Array, setTimeout, clearTimeout })
  cache.sources('budget').watch(source => receive({ source: parent, data: { channel: 'kami-app-source-changed', source } }))
  const home = window.kami.shared('home'), things = home.collection('things')
  assert.equal((await things.page({ where: { price: { gt: 1 } }, limit: 1 })).total, 7)
  assert.equal((await things.search('te'))[0].id, 'a')
  assert.equal((await things.sum('price', { by: ['state', 'month'] }))[0].sum, 5)
  assert.equal((await home.run('issue', { id: 'a' })).number, '001')
  await assert.rejects(things.put({ price: 1 }), (error: any) => error.code === 'shared_record_invalid' && error.field === 'price' && error.message === 'expects whole cents')
  assert.deepEqual(calls, ['GET /shared/home/records/things?where={"price":{"gt":1}}&limit=1', 'GET /shared/home/records/things?limit=50&q=te',
    'GET /shared/home/sum/things?field=price&by=state,month', 'POST /shared/home/commands/issue once,input', 'POST /shared/home/records changes'])
  const stop = things.watchPage({}, (page: any) => changed.push(page.total))
  await until(() => changed.length === 1)
  cache.sharedChanged({ name: 'office', position: 3 }); cache.sharedChanged({ name: 'home', position: 4 })
  await until(() => changed.length === 2)
  stop()
})
