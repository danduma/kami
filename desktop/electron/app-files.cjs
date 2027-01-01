const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { Readable } = require('node:stream')

// The files of mini apps on this computer. A build never changes, and its list gives the hash of each file, so a file
// that is here once is never downloaded again, whichever app or build asks for it. This is as in the phone app.
//
//   lists/<hash>.json   the files of one build, for one server and account
//   files/<sha256>      a whole file, .part while it is on its way
//
// The app carries the files of the mini apps that come with Kami (forge.config.cjs). Older or newer ones there do no harm.

const hash = value => crypto.createHash('sha256').update(value).digest('hex')
const isHash = value => typeof value === 'string' && /^[\da-f]{64}$/.test(value)
const day = 24 * 60 * 60 * 1000
const unused = 14 * day // How long a build stays that is not the app's newest.
const tooLarge = 100 * 1024 * 1024 // Of a build above this, only what its page asks for is kept.

// Kept the same as in AppFiles.kt and AppFiles.swift. A file of another kind comes from the server, which knows more.
const types = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json',
  wasm: 'application/wasm', txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8', xml: 'application/xml', vtt: 'text/vtt; charset=utf-8', pdf: 'application/pdf',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg',
  oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json',
}
const typeOf = name => types[path.extname(name).slice(1).toLowerCase()]

/** The server answered, and asking again would change nothing. */
class Refused extends Error {}

const diskFails = error => ['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS', 'EIO'].includes(error.code)

/** Settles like `promise`, unless the one who waits leaves first. The work itself goes on. */
function until(promise, signal) {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const leave = () => reject(new DOMException('Aborted', 'AbortError'))
    if (signal.aborted) return leave()
    signal.addEventListener('abort', leave, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave))
  })
}

/** `tell` hears how much of an app that was opened has arrived. */
function createAppFiles({ folder, ready, fetchImpl = fetch, tell = () => {}, pause = ms => new Promise(resolve => setTimeout(resolve, ms)), silence = 30_000, now = Date.now }) {
  const lists = path.join(folder, 'lists'), files = path.join(folder, 'files')
  const accounts = new Map() // By the key that opens its app files: { origin, userId, access, apps, abort }.
  const entries = new Map(), flights = new Map(), refused = new Set(), whole = new Map(), arrived = new Map()
  const opened = [] // The builds that were opened, the newest first.
  const asked = new Set() // What a page waits for.
  let working, again = false, telling
  const away = new Set() // Downloads that wait for the connection.

  const place = sha => path.join(files, sha)
  /** Where a file is, in this app or on the disk. */
  function here(sha) {
    if (whole.has(sha)) return whole.get(sha)
    const found = [ready && path.join(ready, sha), place(sha)].find(file => file && fs.existsSync(file))
    if (found) whole.set(sha, found)
    return found
  }
  const nameOf = (account, app, build) => hash(JSON.stringify([account.origin, account.userId, app, build]))
  const address = (account, app, build) => account.origin + '/v1/apps/' + encodeURIComponent(app) + '/builds/' + encodeURIComponent(build)

  async function ask(account, url, signal, range) {
    const headers = new Headers({ 'X-User-ID': account.userId, Origin: account.origin, 'X-Kami-Controller-Origin': account.origin })
    if (range) headers.set('Range', 'bytes=' + range + '-')
    const response = await fetchImpl(url, { headers, signal, redirect: 'manual', credentials: 'include', cache: 'no-store' })
    if (response.ok) return response
    await response.body?.cancel().catch(() => {})
    if (response.status < 500 && ![408, 425, 429].includes(response.status)) throw new Refused('The server answered ' + response.status)
    throw new Error('The server answered ' + response.status)
  }

  /** Does something once at a time, and again and again while the server is out of reach. Gives nothing if it was refused. */
  function once(key, account, work) {
    if (flights.has(key)) return flights.get(key)
    const flight = (async () => {
      for (let tries = 1; !account.abort.signal.aborted; tries++) {
        try { return await work(tries) } catch (error) {
          if (account.abort.signal.aborted) break
          if (error instanceof Refused || diskFails(error)) { refused.add(key); break }
          away.add(key); announce()
          await until(pause(Math.min(1000 * 2 ** (tries - 1), 15_000)), account.abort.signal).catch(() => {})
        }
      }
    })().finally(() => { flights.delete(key); away.delete(key); announce() })
    flights.set(key, flight)
    return flight
  }

  /** The files of a build. */
  function list(account, app, build) {
    const name = nameOf(account, app, build)
    if (entries.has(name)) return Promise.resolve(entries.get(name))
    if (refused.has(name)) return Promise.resolve(undefined)
    return once(name, account, async () => {
      const file = path.join(lists, name + '.json')
      let entry
      try {
        entry = JSON.parse(fs.readFileSync(file, 'utf8'))
        fs.utimesSync(file, now() / 1000, now() / 1000)
      } catch { /* It is not here yet. */ }
      if (!entry) {
        const stop = AbortSignal.any([account.abort.signal, AbortSignal.timeout(silence)])
        const value = await (await ask(account, address(account, app, build), stop)).json()
        const named = Array.isArray(value?.files) && value.files.every(file => typeof file.path === 'string' && isHash(file.sha256) && Number.isSafeInteger(file.size) && file.size >= 0)
        if (!named) throw new Refused('This is no list of files')
        entry = { origin: account.origin, userId: account.userId, app, build, files: value.files.map(({ path, size, sha256 }) => ({ path, size, sha256 })) }
        fs.mkdirSync(lists, { recursive: true })
        fs.writeFileSync(file + '.new', JSON.stringify(entry), { mode: 0o600 }); fs.renameSync(file + '.new', file)
      }
      entries.set(name, entry)
      return entry
    })
  }

  /** Downloads a file, or the rest of it. It goes on when the page that asked for it is closed. */
  function bring(account, entry, file) {
    const { sha256: sha, size } = file, found = here(sha)
    if (found) return Promise.resolve(found)
    if (refused.has(sha)) return Promise.resolve(undefined)
    const part = place(sha) + '.part'
    let wrong = 0
    return once(sha, account, async tries => {
      fs.mkdirSync(files, { recursive: true })
      let have = fs.statSync(part, { throwIfNoEntry: false })?.size ?? 0
      // The server compresses only whole files. So a small beginning is not worth the rest in full, unless it broke off again.
      if (have > size || have < size && have < size * .6 && tries < 3) have = 0
      if (have < size || !size) {
        const stop = new AbortController(), signal = AbortSignal.any([account.abort.signal, stop.signal])
        let timer
        const wait = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(new Error('Nothing arrives')), silence) }
        wait()
        let handle
        try {
          const response = await ask(account, address(account, entry.app, entry.build) + '/files/' + file.path.split('/').map(encodeURIComponent).join('/'), signal, have)
          if (response.status !== 206) have = 0
          handle = await fs.promises.open(part, have ? 'a' : 'w', 0o600)
          for await (const chunk of response.body ?? []) {
            wait()
            await handle.write(chunk)
            have += chunk.length
            away.delete(sha); arrived.set(sha, have); announce()
            if (have > size) break
          }
        } finally { clearTimeout(timer); await handle?.close() }
        if (have < size) throw new Error('The download broke off')
      }
      if (have !== size || hash(await fs.promises.readFile(part)) !== sha) {
        fs.rmSync(part, { force: true }); arrived.delete(sha)
        if (++wrong > 1) throw new Refused('The server sends another file')
        throw new Error('The file is damaged')
      }
      fs.renameSync(part, place(sha))
      arrived.delete(sha); whole.set(sha, place(sha))
      return place(sha)
    })
  }

  /** How much of a build is here. Nothing if that is not known, or all is here. */
  function arrival(app, build) {
    for (const entry of entries.values()) {
      if (entry.app !== app || entry.build !== build) continue
      const wanted = [...new Map(entry.files.map(file => [file.sha256, file.size]))]
      const total = wanted.reduce((sum, [, size]) => sum + size, 0)
      const loaded = wanted.reduce((sum, [sha, size]) => sum + (here(sha) ? size : Math.min(size, arrived.get(sha) ?? 0)), 0)
      return loaded < total ? { loaded, total, waiting: wanted.some(([sha]) => away.has(sha)) } : undefined
    }
    const open = opened.find(open => open.app === app && open.build === build)
    return open && away.has(nameOf(open.account, app, build)) ? { loaded: 0, total: 0, waiting: true } : undefined
  }
  function announce() {
    if (telling || !opened.length) return
    telling = setTimeout(() => {
      telling = undefined
      for (const { app, build } of opened) tell({ app, build, arrival: arrival(app, build) })
    }, 250)
    telling.unref?.()
  }

  /** What is still missing: first of the apps that were opened, then of the others in their order. */
  function missing() {
    const all = [...opened, ...[...accounts.values()].flatMap(account => account.apps.map(app => ({ account, ...app })))]
    for (const { account, app, build } of all) {
      const name = nameOf(account, app, build), entry = entries.get(name)
      if (!entry) { if (!refused.has(name)) return () => list(account, app, build); continue }
      if (entry.files.reduce((sum, file) => sum + file.size, 0) > tooLarge) continue
      const file = entry.files.find(file => !here(file.sha256) && !refused.has(file.sha256))
      if (file) return () => bring(account, entry, file)
    }
    return undefined
  }
  /** One file after the other, and none while a page waits for its own. */
  function work() {
    if (working) { again = true; return working }
    return working = (async () => {
      do {
        again = false
        for (let next = missing(); next; next = missing()) {
          while (asked.size) await Promise.allSettled([...asked])
          await next()
        }
      } while (again)
      tidy()
    })().catch(error => console.warn('The mini apps could not be kept: ' + error.message)).finally(() => { working = undefined })
  }

  /** Removes builds that no app uses any more, and then the files that no build has. */
  function tidy(gone = () => false) {
    const now_ = now(), used = new Set()
    const current = new Set([...accounts.values()].flatMap(account => account.apps.map(({ app, build }) => nameOf(account, app, build))))
    const names = folder => { try { return fs.readdirSync(folder) } catch { return [] } }
    for (const file of names(lists)) {
      const name = file.replace(/\.json$/, ''), full = path.join(lists, file)
      try {
        const entry = JSON.parse(fs.readFileSync(full, 'utf8'))
        if (!gone(entry) && (current.has(name) || entries.has(name) && opened.some(open => nameOf(open.account, open.app, open.build) === name) || now_ - fs.statSync(full).mtimeMs < unused)) {
          for (const { sha256 } of entry.files) used.add(sha256)
          continue
        }
      } catch { /* A broken list is of no use. */ }
      fs.rmSync(full, { force: true }); entries.delete(name)
    }
    for (const file of names(files)) {
      const sha = file.replace(/\.part$/, '')
      if (used.has(sha) || flights.has(sha)) continue
      fs.rmSync(path.join(files, file), { force: true }); whole.delete(sha); arrived.delete(sha)
    }
  }

  function leave(account) {
    account.abort.abort()
    accounts.delete(account.access)
    for (let i = opened.length - 1; i >= 0; i--) if (opened[i].account === account) opened.splice(i, 1)
  }

  return {
    /** The mini apps of an account, as the pages know them. Their files are brought here in the background. */
    keep({ origin, userId, access, apps }) {
      if (![origin, userId, access].every(value => typeof value === 'string' && value) || !Array.isArray(apps)) throw new Error('Unknown apps')
      for (const other of accounts.values()) if (other.origin !== origin || other.userId === userId && other.access !== access) leave(other)
      const account = accounts.get(access) ?? { origin, userId, access, abort: new AbortController() }
      account.apps = apps.filter(({ app, build }) => typeof app === 'string' && typeof build === 'string' && app && build).map(({ app, build }) => ({ app, build }))
      accounts.set(access, account)
      refused.clear()
      return work()
    },
    /** After signing out. */
    forget(userId) {
      for (const account of accounts.values()) if (account.userId === userId) leave(account)
      tidy(entry => entry.userId === userId)
    },
    /** Another server is used from now on. */
    leave() { for (const account of [...accounts.values()]) leave(account) },
    arrival,
    /** A file of an app's page: where it is, once it is here. Nothing if the server has to answer that itself. */
    async file({ origin, access, app, build, name }, signal) {
      const account = accounts.get(access), type = typeOf(name)
      if (!account || account.origin !== origin || !type) return undefined
      const look = async () => {
        if (opened[0]?.app !== app || opened[0]?.build !== build) {
          const before = opened.findIndex(open => open.app === app && open.build === build)
          if (before >= 0) opened.splice(before, 1)
          opened.unshift({ account, app, build }); opened.length = Math.min(opened.length, 5)
          void work()
        }
        const entry = await list(account, app, build), file = entry?.files.find(file => file.path === name)
        const at = file && await bring(account, entry, file)
        return at && { at, type, size: file.size, sha: file.sha256 }
      }
      const looking = look()
      asked.add(looking); void looking.finally(() => asked.delete(looking)).catch(() => {})
      return until(looking, signal)
    },
    /** A file is gone from the disk after all. */
    lost(sha) { whole.delete(sha) },
    /** Whether a file is here already, so that a part of a film need not wait for the whole. */
    has({ origin, access, app, build, name }) {
      const account = accounts.get(access), file = account?.origin === origin && entries.get(nameOf(account, app, build))?.files.find(file => file.path === name)
      return !!file && !!here(file.sha256)
    },
  }
}

// A page that a browser could open by itself must not run as part of Kami. See isolateDocument in internal/apps/builds_http.go.
const documents = ['text/html', 'image/svg+xml', 'application/xml']

/** Answers like the Host does (sendBuildFile), with a file that is on this computer. */
async function answerWith({ at, type, size, sha }, request) {
  const headers = new Headers({
    'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=31536000, immutable', ETag: `"${sha}"`,
  })
  if (documents.includes(type.split(';')[0])) headers.set('Content-Security-Policy', "sandbox; default-src 'none'")
  let start = 0, end = size - 1, status = 200
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '')
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])) } else start = Math.max(0, size - Number(range[2]))
    if (start > end) { headers.set('Content-Range', 'bytes */' + size); return new Response(null, { status: 416, headers }) }
    status = 206
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  headers.set('Content-Length', String(end - start + 1))
  if (request.method === 'HEAD') return new Response(null, { status, headers })
  const body = end - start < 4 * 1024 * 1024 && size < 16 * 1024 * 1024 ? (await fs.promises.readFile(at)).subarray(start, end + 1) : Readable.toWeb(fs.createReadStream(at, { start, end }))
  return new Response(body, { status, headers })
}

module.exports = { answerWith, createAppFiles }
