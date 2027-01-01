const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createAppFiles } = require('../electron/app-files.cjs')
const { gateway } = require('../electron/gateway.cjs')

const origin = 'http://localhost:8080', sha = value => crypto.createHash('sha256').update(value).digest('hex')
const script = 'console.log("garden")\n'.repeat(400), style = 'body { color: green }'
const build = name => sha(name)
const settled = async check => { for (let i = 0; i < 400; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)) } assert.fail('It did not happen') }

/** A server with apps, each build a set of files. `meet` may answer a request in another way. */
function server(builds) {
  const asked = []
  const it = {
    builds, asked, meet: undefined,
    files: () => asked.filter(request => request.url.includes('/files/')),
    fetch: async (url, options = {}) => {
      const { pathname } = new URL(url), headers = new Headers(options.headers), request = { url: pathname, range: headers.get('range'), user: headers.get('x-user-id'), credentials: options.credentials }
      asked.push(request)
      const other = await it.meet?.(request, options)
      if (other) return other
      const [, app, id, name] = /^\/v1\/apps\/([^/]+)\/(?:app\/[^/]+\/)?builds\/([^/]+)(?:\/files\/(.+))?$/.exec(pathname) ?? []
      const files = it.builds[app + '/' + id]
      if (!files) return new Response('{}', { status: 404 })
      if (!name) return Response.json({ id, files: Object.entries(files).map(([path, data]) => ({ path, size: Buffer.byteLength(data), sha256: sha(data) })) })
      const data = Buffer.from(files[decodeURIComponent(name)] ?? ''), from = Number(/^bytes=(\d+)-$/.exec(request.range ?? '')?.[1] ?? 0)
      return new Response(data.subarray(from), { status: request.range ? 206 : 200, headers: { 'X-From': 'server' } })
    },
  }
  return it
}
function setup(t, remote, options = {}) {
  const folder = options.folder ?? fs.mkdtempSync(path.join(os.tmpdir(), 'kami-app-files-'))
  if (!options.folder) t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const told = [], store = createAppFiles({ folder, fetchImpl: remote.fetch, pause: () => new Promise(resolve => setTimeout(resolve, 2)), tell: value => told.push(value), ...options })
  const run = gateway({ root: '/unused', getController: () => origin, appFiles: store, fetchImpl: remote.fetch })
  const get = (app, id, name, { access = 'key', ...init } = {}) => run(new Request(`kami://desktop/v1/apps/${app}/app/${access}/builds/${id}/files/${name}`, init))
  const keep = (apps, more) => store.keep({ origin, userId: 'alice', access: 'key', apps: apps.map(([app, id]) => ({ app, build: id })), ...more })
  return { folder, store, get, keep, told, whole: data => fs.existsSync(path.join(folder, 'files', sha(data))) }
}

test('apps are brought here before they are opened, and a page then needs no server', async t => {
  const one = build('one'), remote = server({ ['garden/' + one]: { 'assets/app.js': script, 'assets/app.css': style, 'my icon.svg': '<svg/>' } })
  const { get, keep, whole } = setup(t, remote)
  await keep([['garden', one]])
  assert.ok(whole(script) && whole(style))
  assert.ok(remote.asked.every(({ user, credentials }) => user === 'alice' && credentials === 'include'))
  remote.meet = () => { throw new Error('offline') }
  const response = await get('garden', one, 'assets/app.js')
  assert.equal(await response.text(), script)
  assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8')
  assert.equal(response.headers.get('access-control-allow-origin'), '*', 'the sandboxed frame has no origin')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('content-security-policy'), null, 'it would stop workers')
  const picture = await get('garden', one, 'my%20icon.svg')
  assert.equal(picture.headers.get('content-security-policy'), "sandbox; default-src 'none'")
  const part = await get('garden', one, 'assets/app.css', { headers: { Range: 'bytes=5-8' } })
  assert.equal(part.status, 206); assert.equal(await part.text(), style.slice(5, 9))
  assert.equal(part.headers.get('content-range'), `bytes 5-8/${style.length}`)
  assert.equal((await get('garden', one, 'assets/app.css', { headers: { Range: 'bytes=900-' } })).status, 416)
})

test('the next build brings only what differs, also after a new start', async t => {
  const one = build('one'), two = build('two'), remote = server({ ['garden/' + one]: { 'app.js': script, 'app.css': style }, ['garden/' + two]: { 'app.js': script, 'app.css': style + ' ' } })
  const first = setup(t, remote)
  await first.keep([['garden', one]])
  const before = remote.files().length, next = setup(t, remote, { folder: first.folder })
  await next.keep([['garden', two]])
  assert.deepEqual(remote.files().slice(before).map(({ url }) => url), [`/v1/apps/garden/builds/${two}/files/app.css`])
})

test('the files inside the app are used without a download', async t => {
  const one = build('one'), remote = server({ ['maps/' + one]: { 'map.js': script } }), ready = fs.mkdtempSync(path.join(os.tmpdir(), 'kami-ready-'))
  t.after(() => fs.rmSync(ready, { recursive: true, force: true }))
  fs.writeFileSync(path.join(ready, sha(script)), script)
  const { get, keep } = setup(t, remote, { ready })
  await keep([['maps', one]])
  assert.equal(await (await get('maps', one, 'map.js')).text(), script)
  assert.equal(remote.files().length, 0)
})

test('a download goes on after its page was closed, and from where it broke off', async t => {
  const one = build('one'), remote = server({ ['garden/' + one]: { 'app.js': script } }), size = script.length, most = Math.ceil(size * .8)
  let release, broken = 0
  const closed = new Promise(resolve => { release = resolve })
  remote.meet = async ({ url, range }) => {
    if (!url.includes('/files/') || range) return undefined
    await closed; broken++
    return new Response(new ReadableStream({ pull(controller) { if (!this.sent) { this.sent = true; controller.enqueue(Buffer.from(script.slice(0, most))) } else controller.error(new Error('net::ERR_CONNECTION_RESET')) } }))
  }
  const { get, keep, whole } = setup(t, remote)
  void keep([['garden', one]])
  const page = new AbortController(), waiting = get('garden', one, 'app.js', { signal: page.signal })
  await settled(() => remote.files().length)
  page.abort(); await assert.rejects(waiting, { name: 'AbortError' })
  release()
  await settled(() => whole(script))
  assert.equal(broken, 1)
  assert.deepEqual(remote.files().map(({ range }) => range), [null, `bytes=${most}-`])
})

test('a page waits while the server is away, and hears how much has arrived', async t => {
  const one = build('one'), remote = server({ ['garden/' + one]: { 'app.js': script, 'app.css': style } })
  let away = true
  remote.meet = ({ url }) => { if (away && url.endsWith('app.js')) throw new Error('net::ERR_INTERNET_DISCONNECTED') }
  const { store, get, keep, told } = setup(t, remote)
  void keep([['garden', one]])
  const waiting = get('garden', one, 'app.js')
  await settled(() => store.arrival('garden', one)?.waiting)
  assert.equal(store.arrival('garden', one).total, script.length + style.length)
  await settled(() => told.some(({ app, arrival }) => app === 'garden' && arrival?.waiting))
  away = false
  assert.equal(await (await waiting).text(), script)
  await settled(() => !store.arrival('garden', one) && told.at(-1).arrival === undefined)
})

test('a damaged file never reaches a page, and the server answers itself if it sends no other', async t => {
  const one = build('one'), remote = server({ ['garden/' + one]: { 'app.js': script } }), bad = script.replace('garden', 'gorden')
  let times = 1
  remote.meet = ({ url }) => url.includes('/files/') && times-- > 0 ? new Response(bad) : undefined
  const first = setup(t, remote)
  await first.keep([['garden', one]])
  assert.equal(await (await first.get('garden', one, 'app.js')).text(), script)
  const always = setup(t, remote)
  times = 2
  await always.keep([['garden', one]])
  assert.equal(always.whole(script), false)
  assert.equal(await (await always.get('garden', one, 'app.js')).text(), script)
  assert.match(remote.asked.at(-1).url, /\/app\/key\//)
})

test('only the key of an account opens its files, and another server gets none of them', async t => {
  const one = build('one'), remote = server({ ['garden/' + one]: { 'app.js': script } })
  const { store, get, keep } = setup(t, remote)
  await keep([['garden', one]])
  await get('garden', one, 'app.js', { access: 'guess' })
  assert.match(remote.asked.at(-1).url, /\/app\/guess\//, 'the server decides')
  assert.equal(await store.file({ origin: 'https://other.example', access: 'key', app: 'garden', build: one, name: 'app.js' }), undefined)
  store.leave()
  assert.equal(await store.file({ origin, access: 'key', app: 'garden', build: one, name: 'app.js' }), undefined)
})

test('what the server refuses is asked for once, and it gives the answer', async t => {
  const remote = server({}), { get, keep } = setup(t, remote)
  await keep([['garden', build('gone')]])
  assert.equal((await get('garden', build('gone'), 'app.js')).status, 404)
  assert.equal(remote.asked.length, 2)
})

test('signing out removes the files of that account alone', async t => {
  const one = build('one'), two = build('two'), remote = server({ ['garden/' + one]: { 'app.js': script }, ['money/' + two]: { 'app.js': script + ' ', 'app.css': style } })
  const { store, keep, whole, folder } = setup(t, remote)
  await keep([['garden', one]])
  await keep([['money', two]], { userId: 'bob', access: 'other' })
  store.forget('alice')
  assert.equal(whole(script), false)
  assert.ok(whole(script + ' ') && whole(style))
  assert.equal(fs.readdirSync(path.join(folder, 'lists')).length, 1)
})

test('an old build stays for two weeks, and what it shares stays longer', async t => {
  const one = build('one'), two = build('two'), remote = server({ ['garden/' + one]: { 'app.js': script, 'app.css': style }, ['garden/' + two]: { 'app.js': script + ' ', 'app.css': style } })
  let time = Date.now()
  const { keep, whole } = setup(t, remote, { now: () => time })
  await keep([['garden', one]]); await keep([['garden', two]])
  assert.ok(whole(script))
  time += 15 * 24 * 60 * 60 * 1000
  await keep([['garden', two]])
  assert.equal(whole(script), false)
  assert.ok(whole(style) && whole(script + ' '))
})

test('a film starts from the server while its file is not here', async t => {
  const one = build('one'), remote = server({ ['garden/' + one]: { 'film.mp4': script } }), { store, get, keep } = setup(t, remote)
  remote.meet = ({ url }) => url.includes('/builds/') && !url.includes('/app/') ? new Promise(() => {}) : undefined
  void keep([['garden', one]])
  const response = await get('garden', one, 'film.mp4', { headers: { Range: 'bytes=0-' } })
  assert.equal(response.status, 206)
  assert.match(remote.asked.at(-1).url, /\/app\/key\//)
  store.leave()
})

test('a file removed from the disk comes from the server again', async t => {
  const one = build('one'), remote = server({ ['garden/' + one]: { 'app.js': script } }), { get, keep, folder } = setup(t, remote)
  await keep([['garden', one]])
  fs.rmSync(path.join(folder, 'files'), { recursive: true })
  assert.equal(await (await get('garden', one, 'app.js')).text(), script)
  assert.equal(await (await get('garden', one, 'app.js')).text(), script)
})
