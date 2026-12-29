// The Host of frontend/tests/agentsJourney.cjs for a phone: with a sign-in, and with a page of its own for
// the browser. Nothing here reaches an account, a model or an outside service.
// It is a process of its own, because the phone is inspected synchronously. Controls arrive as messages.
const http = require('node:http')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { fakeHost, main } = require('../../frontend/tests/agentsJourney.cjs')

// With `kami` it also has things that Kami did, and with `self` Kami can be changed.
const host = process.argv[2] === 'kami' ? require('../../frontend/tests/kamiSheetJourney.cjs').kamiHost() : process.argv[2] === 'self' ? require('../../frontend/tests/selfJourney.cjs').selfHost() : fakeHost(), user = 'marlo', token = 'synthetic-phone'
let origin = ''
// The pages that this Kami has for the phone, made by export-pages.cjs, while it runs a changed version.
const made = process.env.KAMI_PAGES
let pages
function changePages({ from, to, broken }) {
  const { native, files } = JSON.parse(fs.readFileSync(path.join(made, 'android.json'), 'utf8')), content = new Map(files.map(file => [file.path, fs.readFileSync(path.join(made, 'android', file.path))]))
  const script = content.get('index.bundle').toString()
  if (from && !script.includes(from)) throw new Error('The pages do not have: ' + from)
  content.set('index.bundle', Buffer.from(broken ? 'throw new Error("These pages are broken.")' : script.replaceAll(from, to)))
  const sha256 = data => crypto.createHash('sha256').update(data).digest('hex'), list = [...content].map(([name, data]) => ({ path: name, sha256: sha256(data), size: data.length }))
  pages = { content, offer: { version: sha256(JSON.stringify(list)), native, files: list } }
}
const page = '<!doctype html><meta name="viewport" content="width=device-width"><title>Test sign-in</title><h1>Test sign-in page</h1>'

function answer(method, url, body) {
  const at = url.pathname
  if (at === '/v1/session') return method === 'DELETE' ? [204] : { userId: body.userId, token, appAccess: '' }
  if (at === '/readyz') return {}
  if (at === '/v1/host') return { status: 'running' }
  if (at === '/v1/board/notices') return { latest: 0, notices: [] }
  const [, id] = /^\/v1\/agents\/sign-ins\/([^/]+)\/code$/.exec(at) ?? []
  if (id) { host.codes.push(body.code); return host.signIn(id, { state: 'checking' }, 'checking').signIn }
  const result = host.answer(method, url, body)
  // The browser of the phone must not look for the pages that the sign-ins name.
  for (const { signIn } of host.accounts) if (signIn?.url && !signIn.url.startsWith(origin)) signIn.url = origin + '/test-sign-in'
  return result
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  if (url.pathname === '/test-sign-in') { response.writeHead(200, { 'Content-Type': 'text/html' }).end(page); return }
  if (url.pathname.startsWith('/v1/interface')) {
    const file = pages?.content.get(url.pathname.slice('/v1/interface/phone/android/'.length)), changed = pages && host.running() !== 'factory'
    if (file) response.end(file)
    else response.setHeader('Content-Type', 'application/json').end(JSON.stringify({ changed: changed ? host.running() : '', ...(changed && { phone: { android: pages.offer } }) }))
    return
  }
  let text = ''; for await (const chunk of request) text += chunk
  const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
  if (!['/readyz', '/v1/session'].includes(url.pathname) && request.headers.authorization !== 'Bearer ' + token) { reply(401, { error: 'sign_in_required' }); return }
  if (url.pathname === '/v1/host/stream') { host.stream(request, response, url); return }
  const result = answer(request.method, url, /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined)
  if (Array.isArray(result) && typeof result[0] === 'number') reply(...result)
  else reply(200, result)
})

const controls = {
  /** The CLI is installed and shows its page, for Codex with a code to type there. */
  link: ({ id, userCode }) => host.signIn(id, { state: 'waiting', url: origin + '/test-sign-in', userCode }, 'link'),
  signedIn({ id }) {
    const account = host.signIn(id, { state: 'done' })
    Object.assign(account, { signedIn: true, quota: { known: true, plan: 'Plus', blocked: false, windows: [{ name: '5h', usedPercent: 38, resetsAt: new Date(Date.now() + 3600e3).toISOString() }] } })
    account.account.login = { name: 'me@example.invalid', plan: 'Plus' }
    host.signIn(id, {}, 'completed')
  },
  /** The researcher is told of another place, and has done much for it. */
  geneva: () => host.geneva(),
  /** Both tasks end, and Kami answers. */
  finish() { for (const { task } of host.tasks) host.update(task.job, { state: 'completed', step: undefined, helpers: undefined }, 'completed'); host.say('**Leave on Friday at 9.** The early train costs 40 euros, and the plan has room for lunch.\n\nShall I book it?') },
  /** A task in the main chat, and one that began in another. */
  work({ job, chat }) { host.accounts.length || host.accounts.push({ account: { id: 'codex-1', cli: 'codex', name: 'Codex', enabled: true, source: 'signed-in', createdAt: new Date().toISOString() }, signedIn: true, quota: { known: false, blocked: false }, models: [] }); host.start(job, 'Find a rain barrel', 'webSearch: rain barrel', {}); if (chat) host.tasks.at(-1).task.parent = chat },
  saved: () => host.saved, typed: () => host.typed(),
  hold: ({ more }) => host.hold(more), sent: () => host.sent, talk: () => { for (let line = 1; line < 25; line++) host.say('Bed ' + line + ' has water.') }, begin: () => host.begin(), permit: () => host.permit(),
  codes: () => host.codes, pages: change => changePages(change),
  step: ({ name }) => host.steps[name](), calls: () => host.calls,
}
process.on('message', message => { const result = controls[message.type](message); process.send({ result: ['calls', 'codes', 'saved', 'sent', 'typed'].includes(message.type) ? result : undefined }) })

server.listen(0, '127.0.0.1', () => { origin = 'http://127.0.0.1:' + server.address().port; console.log(origin) })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.closeAllConnections(); server.close(() => process.exit(0)) })
module.exports = { user, main }
