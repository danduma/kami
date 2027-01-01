const { readFile } = require('node:fs/promises')
const path = require('node:path')
const { answerWith } = require('./app-files.cjs')

const APP_ORIGIN = 'kami://desktop'
// App srcdoc frames inherit the shell policy before adding their own scoped
// policy. Permit local app resources without exposing any native capability.
const CSP = "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' blob: data:; connect-src 'self' blob: data:; worker-src 'self' blob: data:; object-src 'none'; frame-src 'self'; base-uri 'self'; form-action 'self'"

// Addresses that only this computer, the home network or a tailnet can reach.
function nearby(host) {
  if (['localhost', '[::1]'].includes(host) || /\.(local|ts\.net)$/.test(host) || !host.includes('.') && !host.startsWith('[')) return true
  const [a, b, c, d] = host.split('.').map(Number)
  return [a, b, c, d].every(Number.isInteger) && (a === 127 || a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b < 32 || a === 100 && b >= 64 && b < 128)
}

function controllerURL(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Enter a Controller URL.')
  let url
  try { url = new URL(value.trim()) } catch { throw new Error('Enter a valid Controller URL.') }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && nearby(url.hostname))) throw new Error('Use HTTPS, or HTTP in your own network.')
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Use the Controller origin without a path, credentials, query or fragment.')
  return url.origin
}

function externalURL(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8' }
const requestHeaders = ['accept', 'content-type', 'x-user-id', 'x-client-time-zone', 'x-client-app', 'x-kami-client', 'last-event-id', 'range', 'if-range', 'if-none-match', 'if-modified-since']
// net.fetch decodes HTTP compression; the upstream byte length may no longer
// describe the returned stream. Let the local protocol determine its length.
const responseHeaders = ['content-type', 'content-disposition', 'content-range', 'accept-ranges', 'x-harness-storage', 'x-harness-storage-source', 'etag', 'last-modified', 'cache-control', 'access-control-allow-origin']

// Cancelling a custom-protocol response must also close its upstream HTTP
// request. Otherwise abandoned SSE subscriptions consume the connection pool.
function forwardedBody(response, abort, detach) {
  if (!response.body) { detach(); return null }
  const reader = response.body.getReader()
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) { detach(); reader.releaseLock(); controller.close() }
        else controller.enqueue(value)
      } catch (error) { detach(); controller.error(error) }
    },
    async cancel(reason) {
      abort.abort(reason)
      detach()
      await reader.cancel(reason).catch(() => {})
    },
  })
}

// Published app files carry their own read-only key instead of the session.
const appResource = url => /^\/v1\/apps\/[^/]+\/app\/[^/]+\//.test(url.pathname) || url.searchParams.has('access')

/** Kami Apps run in frames and workers. Only the shell itself may use the signed-in account. */
function mayRequest(value, shell) {
  const url = new URL(value)
  return shell || url.protocol !== 'kami:' || !url.pathname.startsWith('/v1/') || appResource(url)
}

/** The version of Kami with pages that its owner changed, empty if this Controller has none, or nothing if it does not answer. */
async function changedInterface(controller, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(controllerURL(controller) + '/v1/interface', { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4000) })
    if (response.status >= 500) return undefined
    const { changed } = response.ok ? await response.json().catch(() => ({})) : {}
    return typeof changed === 'string' ? changed : ''
  } catch { return undefined }
}

/** A page or file from the Controller, for the owner who chose the changed interface. */
async function changedFile(controller, name, fetchImpl) {
  const response = await fetchImpl(controllerURL(controller) + (name === '/index.html' ? '/' : name), { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000) })
  if (!response.ok) { await response.body?.cancel(); throw new Error('The Controller has no ' + name) }
  return Buffer.from(await response.arrayBuffer())
}

/** A file of an app's page that is kept on this computer, or comes here now. Nothing if the Controller answers by itself. */
async function keptFile(appFiles, origin, url, request) {
  const [, app, access, build, name] = /^\/v1\/apps\/([^/]+)\/app\/([^/]+)\/builds\/([^/]+)\/files\/(.+)$/.exec(url.pathname) ?? []
  if (!name || !['GET', 'HEAD'].includes(request.method)) return undefined
  const asked = { origin, app: decodeURIComponent(app), access: decodeURIComponent(access), build: decodeURIComponent(build), name: decodeURIComponent(name) }
  // A film starts while it arrives.
  if (request.headers.has('range') && !appFiles.has(asked)) return undefined
  const file = await appFiles.file(asked, request.signal)
  return file && answerWith(file, request).catch(error => { console.warn(error.message); appFiles.lost(file.sha) })
}

/** `usesChanged` says whether the pages come from the Controller. Otherwise they are the app's own copy. */
function gateway({ root, getController, usesChanged = () => false, appFiles, fetchImpl = fetch }) {
  return async request => {
    try {
      const url = new URL(request.url)
      if (url.protocol !== 'kami:' || url.host !== 'desktop') return new Response('Forbidden', { status: 403 })
      const pluginAsset = url.pathname.startsWith('/assets/plugins/')
      if (url.pathname.startsWith('/v1/') || pluginAsset) {
        if (pluginAsset && !['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 })
        const target = getController()
        if (!target) return Response.json({ error: 'Configure a Controller first.' }, { status: 503 })
        const origin = controllerURL(target)
        // Nothing else waits here: a request that is cancelled at once must still reach the Controller's side.
        const kept = appFiles && appResource(url) && await keptFile(appFiles, origin, url, request)
        if (kept) return kept
        const headers = new Headers()
        for (const key of requestHeaders) if (request.headers.has(key)) headers.set(key, request.headers.get(key))
        // The selected Controller, not the internal app origin, owns OAuth callbacks.
        headers.set('Origin', origin)
        headers.set('X-Kami-Controller-Origin', origin)
        const method = request.method
        const abort = new AbortController()
        const relay = () => abort.abort(request.signal.reason)
        const detach = () => request.signal.removeEventListener('abort', relay)
        if (request.signal.aborted) relay()
        else request.signal.addEventListener('abort', relay, { once: true })
        let response
        try {
          response = await fetchImpl(origin + url.pathname + url.search, {
            method, headers, signal: abort.signal, redirect: 'manual',
            // Electron keeps the session cookie; the renderer never sees it.
            credentials: appResource(url) ? 'omit' : 'include',
            ...(!['GET', 'HEAD'].includes(method) ? { body: request.body, duplex: 'half' } : {}),
          })
        } catch (error) { detach(); throw error }
        // Never let an API redirect navigate the renderer or leak account headers.
        if (response.status >= 300 && response.status < 400 && response.status !== 304) {
          await response.body?.cancel()
          detach()
          return Response.json({ error: 'Controller redirected the API request. Check its address or gateway authentication.' }, { status: 502 })
        }
        const appFile = /^\/v1\/apps\/[^/]+\/app\/[^/]+\//.test(url.pathname)
        const returned = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        // Preserve the Host's document sandbox for directly opened app HTML/SVG.
        // Leave worker/module resources free of the shell's document policy.
        if (appFile) {
          if (response.headers.has('content-security-policy')) returned.set('Content-Security-Policy', response.headers.get('content-security-policy'))
        } else returned.set('Content-Security-Policy', CSP)
        for (const key of responseHeaders) if (response.headers.has(key)) returned.set(key, response.headers.get(key))
        // Preserve the body as a stream: buffering it would break SSE playback.
        return new Response(forwardedBody(response, abort, detach), { status: response.status, headers: returned })
      }
      if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 })
      let name = decodeURIComponent(url.pathname)
      if (name.includes('\0') || name.includes('\\')) return new Response('Forbidden', { status: 403 })
      if (name === '/' || /^\/(?:(?:chat|apps)\/[\da-f-]{36}|settings\/(?:speech|models|personality|web-search|image-generation|proactive|companion|connections|channels|agents|phone|language|changes)|quick|tasks|apps|documents|memory|plugins|feed|ideas|goals|library)$/.test(name)) name = '/index.html'
      const file = path.resolve(root, '.' + name)
      if (!file.startsWith(path.resolve(root) + path.sep)) return new Response('Forbidden', { status: 403 })
      const changed = usesChanged() && await changedFile(getController(), name, fetchImpl).catch(error => { console.warn(error.message); return undefined })
      const data = changed || await readFile(file)
      return new Response(request.method === 'HEAD' ? null : data, { headers: {
        'Content-Type': types[path.extname(file)] || 'application/octet-stream',
        'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache',
      } })
    } catch (error) {
      if (error.name === 'AbortError') throw error
      return Response.json({ error: error.code === 'ENOENT' ? 'Not found' : 'Controller unavailable. Check its address and connection.' }, { status: error.code === 'ENOENT' ? 404 : 502 })
    }
  }
}

module.exports = { APP_ORIGIN, CSP, changedInterface, controllerURL, externalURL, gateway, mayRequest }
