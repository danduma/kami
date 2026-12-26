// The message box during a recording: the picture of the voice, then stop, send and cancel. The Host is simulated and no
// sound leaves the computer. Run: CHROME_PATH=… node frontend/tests/dictationJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..')

/** A second of a wavering tone, then a second of silence, again and again. */
function voice(seconds = 10, rate = 48000) {
  const data = Buffer.alloc(44 + seconds * rate * 2)
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22)
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(data.length - 44, 40)
  for (let i = 0; i < seconds * rate; i++) {
    const at = i / rate
    if (Math.floor(at) % 2 === 0) data.writeInt16LE(Math.round(9000 * (0.35 + 0.65 * Math.abs(Math.sin(at * 9))) * Math.sin(at * 1400)), 44 + i * 2)
  }
  return data
}

const page = `import React,{useRef} from 'react';import {createRoot} from 'react-dom/client';import {LocaleProvider} from '${root}/frontend/src/locale.tsx';import {Composer} from '${root}/frontend/src/chat/Composer.tsx';import '${root}/frontend/src/styles/app.css';
window.sent=[];window.problems=[];const deliver=async text=>{window.sent.push(text);return true},problem=text=>{if(text)window.problems.push(text)},nothing=()=>{};
function Journey(){const box=useRef(null),handle=useRef(null);return <LocaleProvider><div style={{padding:16,maxWidth:760}}><Composer handle={handle} input={box} draftKey="qa/1" blocked={false} submitting={false} generating={false} stopping={false} deliver={deliver} stop={nothing} onProblem={problem} onResize={nothing}/></div></LocaleProvider>}
createRoot(document.getElementById('root')).render(<Journey/>)`

async function journey(tab, address, shots) {
  const errors = [], heard = []
  let source = 'chatgpt', words = 'Buy milk.', fails = false
  tab.on('pageerror', error => errors.push(error.message)); tab.setDefaultTimeout(10000)
  await tab.route('**/v1/speech/**', async route => {
    const url = route.request().url()
    if (url.includes('/settings')) return route.fulfill({ json: { source, localUrl: '', hasApiKey: false, chatgpt: true, models: [] } })
    if (url.includes('/prepare')) return route.fulfill({ status: 202 })
    heard.push(route.request().postDataBuffer().length)
    await new Promise(resolve => setTimeout(resolve, 600))
    const update = fails ? { text: '', final: false, error: 'network' } : { text: words, final: true }
    await route.fulfill({ body: JSON.stringify(update) + '\n' }).catch(() => {})
  })
  await tab.goto(address)
  const button = name => tab.getByRole('button', { name, exact: true }), box = tab.locator('#message'), wave = tab.locator('canvas.waveform')
  const shot = name => shots && tab.screenshot({ path: path.join(shots, name + '.png') })
  const record = async ms => { await button('Dictate').click(); await wave.waitFor(); await tab.waitForTimeout(ms) }
  const over = () => wave.waitFor({ state: 'detached' })
  // How much is drawn in each of ten slices, from left to right.
  const slices = () => wave.evaluate(canvas => {
    const { width, height } = canvas, { data } = canvas.getContext('2d').getImageData(0, 0, width, height), sums = Array(10).fill(0)
    for (let i = 3; i < data.length; i += 4) sums[Math.min(9, Math.floor((i >> 2) % width / width * 10))] += data[i]
    return sums.map(sum => Math.round(sum / 255))
  })

  await record(4500); assert.equal(await box.isHidden(), true); await shot('recording')
  const first = await slices(); await tab.waitForTimeout(300); const second = await slices()
  assert.ok(Math.max(...first) > 3 * Math.min(...first), 'voice and silence look different: ' + first)
  assert.notDeepEqual(first, second, 'the picture moves')
  await button('Stop dictation').click(); await button('Transcribing…').waitFor(); await shot('transcribing'); await over()
  assert.equal(await box.inputValue(), 'Buy milk.'); await shot('text')
  assert.equal(await box.evaluate(node => node === document.activeElement), true, 'the box has the focus again')
  assert.ok(heard[0] > 4 * 32000, 'the whole recording was sent: ' + heard[0])

  // Send waits for the words, and sends once.
  await box.fill(''); await record(500); await button('Send message').click()
  await tab.waitForFunction(() => window.sent.length === 1 && !document.querySelector('#message').value)
  assert.deepEqual(await tab.evaluate(() => window.sent), ['Buy milk.'])

  // Cancel sends nothing anywhere.
  const before = heard.length
  await record(500); await button('Cancel').click(); await over(); await tab.waitForTimeout(800)
  assert.equal(await box.inputValue(), ''); assert.equal(heard.length, before)

  // A failure takes the bar away and says why. An earlier Send does not come back later.
  fails = true; await record(300); await button('Send message').click(); await over()
  assert.deepEqual(await tab.evaluate(() => window.problems), ['Your Host could not reach the speech service. Check its connection and try again.'])
  fails = false; await record(300); await button('Stop dictation').click(); await over(); await tab.waitForTimeout(300)
  assert.equal(await tab.evaluate(() => window.sent.length), 1); await box.fill('')

  // Words that come during the recording show above the picture.
  source = 'local'; words = 'Piece.'
  await record(0); await tab.waitForFunction(() => document.querySelector('#message').value === 'Piece.')
  assert.equal(await box.isVisible(), true); await shot('pieces')
  await button('Cancel').click(); await over(); assert.equal(await box.inputValue(), '')
  assert.deepEqual(errors, [])
}

async function main() {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-dictation-'))
  let browser, server
  try {
    await fs.writeFile(path.join(work, 'voice.wav'), voice())
    await fs.writeFile(path.join(work, 'index.html'), '<html><head><meta name="viewport" content="width=device-width"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(path.join(work, 'entry.tsx'), page)
    const { build, preview } = await import(pathToFileURL(path.join(root, 'frontend/node_modules/vite/dist/node/index.js')))
    const modules = name => path.join(root, 'frontend/node_modules', name)
    const config = { configFile: false, logLevel: 'error', root: work, resolve: { alias: { 'react-dom': modules('react-dom'), react: modules('react') } }, build: { outDir: path.join(work, 'dist') }, preview: { host: '127.0.0.1', port: 0 } }
    await build(config); server = await preview(config)
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }),
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + path.join(work, 'voice.wav')] })
    // Chrome on Android does not use its own recogniser.
    const context = await browser.newContext({ permissions: ['microphone'], locale: 'en-US', viewport: { width: 412, height: 500 }, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36' })
    await journey(await context.newPage(), server.resolvedUrls.local[0], process.argv[2])
    console.log('PASS dictation: the picture follows the voice; stop, send, cancel, failure and words in pieces')
  } finally {
    await browser?.close()
    if (server) { server.httpServer.closeAllConnections(); await new Promise(resolve => server.httpServer.close(resolve)) }
    await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
