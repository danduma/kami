// A streamed answer in the real app, in a browser: it opens on a spring, line by line and never through a line, no word
// that is on the screen moves, the chat follows its end, and a small move up stops that. Kami's emoji lands on a message. The server plays the Host; no model is used.
// Run: node frontend/tests/rollingJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const { fakeHost, main, serve } = require('./agentsJourney.cjs')
const root = path.resolve(__dirname, '..')

const answer = `Here is what I found about **the three gardens** near the station, with [the opening hours](https://gardens.example/hours) that hold until the end of March, and a few words on each of them so that you can choose.

- **Rose garden**: small and quiet, best in June, and there is a café at the gate that opens at nine.
- **Water garden**: the longest walk of the three, about an hour, with a bridge that is closed after heavy rain.
- **Kitchen garden**: open on Sundays only.

| Garden | Hours | Price |
| --- | --- | --- |
| Rose | 9 to 18 | free |
| Water | 8 to 20 | 4 euros |

I would take the water garden on Saturday morning, because the forecast is dry and the bridge will be open. Shall I look up a train that arrives before ten?`

/** Sends an answer the way a model writes it: in small pieces, at an uneven pace. */
async function write(host, turn, text) {
  let revision = 0, index = 0
  const attemptId = 'attempt-' + turn, frame = data => host.tell('assistant-stream', { frame: { attemptId, revision: ++revision, turn, step: 1, ...data } }, main)
  host.add(main, 'turn/start', { turn })
  frame({ type: 'start', startedAfterSeq: 0 })
  for (const piece of text.match(/[\s\S]{1,5}/g)) {
    frame({ type: 'chunk', index: index++, chunk: { type: 'text-delta', index: 0, text: piece } })
    await new Promise(resolve => setTimeout(resolve, index % 25 ? 14 : 160))
  }
  host.add(main, 'assistant/message', { turn, step: 1, message: { id: 'rolled-' + turn, blocks: [{ id: 'rolled-text-' + turn, type: 'text', text }] } })
  host.add(main, 'turn/end', { turn, reason: { kind: 'completed' } })
}

/** Notes in each frame how tall the answer is, how far the chat is from its end, and where each word that shows is. */
function watch() {
  const notes = window.notes = { frames: [], moved: [], cut: [] }, seen = new Map(), panel = document.querySelector('.transcript-scroll')
  const tick = now => {
    if (window.notes !== notes) return
    const article = [...document.querySelectorAll('.assistant-message')].at(-1), box = article?.querySelector('.roll')
    notes.frames.push({ at: now, height: box?.getBoundingClientRect().height ?? 0, below: panel.scrollHeight - panel.scrollTop - panel.clientHeight, rolling: box?.classList.contains('rolling') })
    // For its first moments the bubble grows as a whole, with its words.
    if (box && !box.firstElementChild.style.transform && (box.classList.contains('rolling') || seen.size)) {
      const top = box.getBoundingClientRect().top, edge = box.getBoundingClientRect().height, walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
      let place = 0
      for (let node; (node = walk.nextNode());) for (const { 0: word, index } of node.data.matchAll(/\S+/g)) {
        const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + word.length)
        const at = range.getBoundingClientRect(), y = Math.round(at.top - top), x = Math.round(at.left), key = place++
        // How much of the word shows: its line in the mask.
        const mid = (at.top + at.bottom) / 2 - top, mask = box.firstElementChild.style.maskImage, stops = [...mask.matchAll(/(#000|transparent|rgba?\([^)]*\))\s+([\d.]+)px(?:\s+([\d.]+)px)?/g)]
        const line = stops.slice(1, -1).find(([, , from, to]) => mid >= from && mid < to), shows = !stops.length || mid < stops[0][2] ? 1 : line ? Number(line[1].match(/[\d.]+\)$/)?.[0].slice(0, -1) ?? 1) : 0
        if (shows > .1 && at.bottom - top > edge + 1) notes.cut.push({ word, shows, by: at.bottom - top - edge })
        if (at.bottom - top > edge || !shows) continue
        const old = seen.get(key)
        // A column of a table can still get wider.
        if (old && (old.word !== word || Math.abs(old.y - y) > 1 || !node.parentElement.closest('table') && Math.abs(old.x - x) > 1)) notes.moved.push([old, { word, x, y }])
        seen.set(key, { word, x, y })
      }
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

async function run(browser, port, host, width, shots, part) {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 700 } }), page = await context.newPage(), problems = []
  page.on('pageerror', error => problems.push(String(error)))
  await page.addInitScript(() => localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'qa', appAccess: 'x' })))
  const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, width + '-' + name + '.png') }) }
  const finished = () => page.waitForFunction(() => !document.querySelector('.rolling, .generation-row'), undefined, { timeout: 15000 })
  try {
    if (part === 'reading') host.say(answer) // So that there is something to read back.
    await page.goto(`http://127.0.0.1:${port}/`)
    await page.getByText('What shall we do?').waitFor(); await page.waitForTimeout(700)
    if (part === 'answer') {
    await page.evaluate(watch)
    const written = write(host, 11, answer)
    for (let index = 0; index < 5; index++) { await page.waitForTimeout(450); await shot('rolling-' + index) }
    await written; await finished(); await shot('whole')
    const { frames: all, moved, cut } = await page.evaluate(() => window.notes), frames = all.slice(all.findIndex(frame => frame.rolling))
    const steps = frames.slice(1).map((frame, index) => frame.height - frames[index].height), rolling = steps.filter(step => step > .05)
    // By time and over three frames, because a busy computer leaves frames out.
    const fastest = Math.max(...frames.slice(3).map((frame, index) => 1000 * (frame.height - frames[index].height) / Math.max(48, frame.at - frames[index].at)))
    console.log(width, 'frames that grow', rolling.length, 'fastest', Math.round(fastest) + ' px/s', 'smallest', Math.min(...steps).toFixed(1), 'most below the end', Math.max(...frames.map(frame => frame.below)).toFixed(1), 'words that moved', moved.length, 'words cut', cut.length)
    assert.deepEqual(moved, [], 'a word that shows stays where it is')
    assert.deepEqual(cut, [], 'no line is ever cut')
    assert.ok(rolling.length > 40 && fastest < 2400, 'the answer grows in many small steps')
    let most = 0, back = 0
    for (const { height } of frames) { most = Math.max(most, height); back = Math.max(back, most - height) }
    console.log(width, 'swings back by', back.toFixed(1))
    assert.ok(back > .5 && back < 8, 'it swings back a little, and never more')
    assert.ok(Math.max(...frames.map(frame => frame.below)) <= 2, 'the chat follows its end')
    } else {
    // Reading back while an answer is written.
    const more = write(host, 12, answer)
    await page.waitForTimeout(1200)
    await page.mouse.move(width / 2, 300); await page.mouse.wheel(0, -40); await page.waitForTimeout(300)
    const before = await page.evaluate(() => document.querySelector('.transcript-scroll').scrollTop)
    await page.waitForTimeout(700)
    assert.equal(await page.evaluate(() => document.querySelector('.transcript-scroll').scrollTop), before, 'a small move up stops the chat')
    await more; await finished()

    // Kami's emoji lands on a message that is on the screen.
    const asked = { id: 'asked', blocks: [{ id: 'asked-text', type: 'text', text: 'We got the flat!' }] }
    await page.getByRole('button', { name: 'Back to latest' }).click()
    host.add(main, 'user/message', asked); await page.getByText('We got the flat!').waitFor(); await page.waitForTimeout(900); await page.waitForFunction(() => !document.querySelector('.growing'))
    const tall = () => page.evaluate(() => document.querySelector('.transcript').offsetHeight), height = await tall()
    host.tell('chat.marks', { marks: { asked: { kami: '🥳' } } }, main)
    await page.locator('.message-reaction.lands').waitFor(); await page.waitForTimeout(260); await shot('reaction')
    assert.equal(await tall(), height, 'a reaction moves nothing')
    await page.waitForTimeout(900); await shot('reaction-after')

    // Without motion the words are simply there.
    await page.emulateMedia({ reducedMotion: 'reduce' }); await page.evaluate(watch)
    const still = write(host, 13, 'Short and still.'); await page.getByText('Short and still.').waitFor(); await still; await finished()
    assert.ok(!(await page.evaluate(() => window.notes.frames.some(frame => frame.rolling))))
    }
    assert.deepEqual(problems, [])
  } finally { await context.close() }
}

async function journey() {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-rolling-journey-')), shots = process.argv[2], servers = []
  let browser
  try {
    if (shots) await fs.mkdir(shots, { recursive: true })
    const { build } = await import(pathToFileURL(path.join(await fs.realpath(path.join(root, 'node_modules')), 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root, build: { outDir: path.join(work, 'dist'), emptyOutDir: true, minify: false } })
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    // Each part has a server and a page of its own, so they go side by side.
    const runs = await Promise.allSettled([1280, 390].flatMap(width => ['answer', 'reading'].map(part => [width, part])).map(async ([width, part]) => {
      const host = fakeHost(), server = serve(host, path.join(work, 'dist'))
      servers.push(server)
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
      await run(browser, server.address().port, host, width, shots, part); console.log('rolling journey passed at ' + width + ', ' + part)
    }))
    for (const { status, reason } of runs) if (status === 'rejected') throw reason
  } finally {
    await browser?.close(); servers.forEach(server => { server.closeAllConnections(); server.close() }); await fs.rm(work, { recursive: true, force: true })
  }
}
journey().catch(error => { console.error(error); process.exitCode = 1 })
