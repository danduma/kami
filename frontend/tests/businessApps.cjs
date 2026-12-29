// Opens the Apps of a business in a browser, over the invented print shop of tests/business with the real commands.
// `open` gives a page of one App. It is used by businessAppsJourney.cjs, and by hand:
//   node frontend/tests/businessApps.cjs <folder for pictures> [app …]
const { execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..')

const light = { canvas: '#ffffff', surface: '#f8f8fa', raised: '#f3f3f6', ink: '#202024', muted: '#74747d', line: '#eaeaf0', accent: '#7863be', accentSoft: '#f0ebfc', button: '#202024', buttonText: '#ffffff', danger: '#b5404d', dangerSoft: '#fff0f1' }
const dark = { canvas: '#141416', surface: '#1b1b1e', raised: '#222226', ink: '#ececf1', muted: '#a0a0aa', line: '#303037', accent: '#baa8f2', accentSoft: '#30293f', button: '#eeedf4', buttonText: '#202024', danger: '#ef929b', dangerSoft: '#382329' }

/** The invented shop as a program of its own, with the finished pages of the Apps in `pages`. */
async function startShop({ empty = false, build = true } = {}) {
  const work = path.join(root, 'work/tmp/business-apps'), pages = path.join(work, 'pages')
  await fs.mkdir(pages, { recursive: true })
  if (build) execFileSync(process.execPath, [root + '/build/apps/ready.mjs', root + '/extensions/apps', pages], { stdio: ['ignore', 'ignore', 'inherit'] })
  const program = path.join(work, 'shop')
  if (build) execFileSync('go', ['build', '-o', program, './tests/business'], { cwd: root, stdio: 'inherit' })
  const shop = spawn(program, [pages, ...(empty ? ['empty'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] })
  const address = await new Promise((done, fail) => { shop.stdout.once('data', data => done(String(data).trim())); shop.once('exit', code => fail(Error('The shop ended with ' + code))) })
  return { address, pages, stop: () => shop.kill() }
}

async function businessApps(options) {
  const { address, stop } = await startShop(options)
  const { environmentScript, shellSDKScript } = await import(pathToFileURL(root + '/build/apps/sdk/shell.ts'))
  const runtime = (await fs.readFile(root + '/internal/apps/runtime.go', 'utf8')).split('const bridgeJS = `')[1].split('`')[0]
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
  const errors = [], open = new Set()
  const request = async (app, where, options) => {
    const answer = await fetch(`${address}/data/${app}/${where}`, options), body = await answer.json()
    if (!answer.ok) throw Object.assign(Error(body.reason ?? body.error), { code: body.error, reason: body.reason })
    return body
  }
  const json = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  async function page(app, { input = null, place = 'page', width = 390, height = 844, theme = 'light', language = 'en', files = [], tools = {} } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, deviceScaleFactor: 1 }), view = await context.newPage(), said = [], answers = [], own = []
    view.setDefaultTimeout(6000)
    view.on('pageerror', error => errors.push(`${app}: ${error}`)); view.on('console', message => { if (message.type() === 'error') errors.push(`${app}: ${message.text()}`) })
    const reply = async ({ method, args }) => {
      if (method === 'source.read') {
        const query = new URLSearchParams()
        for (const [key, value] of Object.entries(args.options ?? {})) if (value !== undefined && value !== null) query.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
        return request(app, args.path.map(encodeURIComponent).join('/') + '?' + query)
      }
      if (method === 'source.write') { const done = await request(app, 'records', json({ changes: args.changes })); changed(); return done }
      if (method === 'source.send') {
        if (args.path[0] === 'keep') { const file = files.find(one => one.name === args.body.assetId); return request(app, 'files?name=' + encodeURIComponent(file.name), { method: 'POST', headers: { 'Content-Type': file.mime }, body: file.data }) }
        const done = await request(app, args.path.map(encodeURIComponent).join('/'), json(args.body)); changed(); return done
      }
      // The few records of its own, in memory.
      if (method === 'records.list') return own.filter(record => record.collection === args.collection)
      if (method === 'records.mutate') { const made = args.changes.map(change => ({ collection: change.collection, id: change.id, value: change.value ?? {} })); own.push(...made); await view.evaluate(() => window.kamiReceive({ channel: 'kami-app-records-changed' })); return made }
      if (method === 'tools.call') return { text: await (tools[args.name] ?? (() => '{}'))(args.arguments) }
      said.push([method, args])
      if (['ui.confirm', 'ui.prompt', 'ui.sheet', 'ui.alert'].includes(method)) return answers.length ? answers.shift() : method === 'ui.confirm' ? true : null
      if (method === 'chat.send') return 'sent'
      return null
    }
    await view.exposeFunction('kamiHost', async text => {
      const message = JSON.parse(text)
      let value = null, error
      try { value = await reply(message) } catch (failed) { error = failed }
      await view.evaluate(answer => window.kamiReceive(answer), { channel: 'kami-app-result', id: message.id, value, ...(error && { error: error.message, code: error.code, reason: error.reason }) }).catch(() => {})
    })
    const changed = () => { for (const other of open) void other.evaluate(() => window.kamiReceive({ channel: 'kami-app-source-changed' })).catch(() => {}) }
    const environment = { dark: theme === 'dark', colors: theme === 'dark' ? dark : light, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, textScale: 1, language, reducedMotion: true }
    await view.addInitScript(`window.ReactNativeWebView={postMessage:text=>{window.kamiHost(text)}};${runtime}
      window.kami.tools={call:async(name,args={})=>(await window.kami.__call('tools.call',{name,arguments:args})).text,list:async()=>[]};
      window.kami.tile={set:async text=>{await window.kami.__call('tile.set',{text})}};
      window.kami.assets={key:a=>a?.file??a?.assetId??a,url:a=>${JSON.stringify(address)}+'/data/${app}/files/'+(a?.file??a),get:async a=>({id:a,name:String(a),status:'ready',mime:''}),thumbnail:async()=>'',open:async a=>{await window.kami.__call('assets.open',{a})},download:async a=>{await window.kami.__call('assets.download',{a})},pick:async()=>{const next=${JSON.stringify(files.map(file => file.name))}[window.picked=(window.picked??-1)+1];return next?{assetId:next}:null},text:t=>t};
      ${environmentScript(environment, { place, input })}${shellSDKScript}`)
    await view.goto(`${address}/apps/${app}/page/index.html`)
    open.add(view)
    return { page: view, said, answers, close: () => { open.delete(view); return context.close() }, shot: (folder, name) => view.screenshot({ path: path.join(folder, name + '.png') }) }
  }
  return { page, errors, address, close: async () => { stop(); await browser.close() } }
}
module.exports = { businessApps, startShop, root }

if (require.main === module) void (async () => {
  const [folder, ...names] = process.argv.slice(2), shop = await businessApps()
  await fs.mkdir(folder, { recursive: true })
  try {
    for (const name of names) for (const [at, options] of Object.entries({ phone: {}, dark: { theme: 'dark', language: 'de' }, desk: { width: 1280, height: 860 } })) {
      const view = await shop.page(name, options)
      await view.page.locator('.k-page,.b-split').waitFor(); await view.page.waitForTimeout(500)
      await view.shot(folder, `${name}-${at}`)
      await view.close()
    }
    console.log(shop.errors.join('\n') || 'no errors')
  } finally { await shop.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
