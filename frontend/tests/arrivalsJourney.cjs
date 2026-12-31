// Everything that can come into a chat, in the real app in a browser: a message of the owner, the dots, an agent that
// starts, works and ends, a request for approval that comes and goes, a sign-in and a longer message box. Nothing may jump:
// what is on the screen moves once, and swings back by a few pixels at most. The server plays the Host; no model is used.
// Run: node frontend/tests/arrivalsJourney.cjs [folder for screenshots]
// ARRIVALS_SLOW=6 slows the browser down so many times, and ARRIVALS_ONLY_LOOK=1 only reports.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const { fakeHost, main, serve } = require('./agentsJourney.cjs')
const root = path.resolve(__dirname, '..')

/** Notes in each frame where everything that can be seen in the chat stands. */
function watch() {
  const notes = window.notes = [], panel = document.querySelector('.transcript-scroll'), names = new WeakMap()
  let count = 0
  // Right before the frame is painted: a box that changes its size in each frame is looked at after all that the chat looks at.
  const box = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'position:fixed;visibility:hidden;height:1px;width:1px' }))
  let frame = 0
  new ResizeObserver(() => { if (frame) look(frame) }).observe(box)
  const next = () => requestAnimationFrame(now => { frame = now; box.style.width = box.style.width === '1px' ? '2px' : '1px' })
  const look = now => {
    if (window.notes !== notes) { box.remove(); return }
    const at = {}
    for (const item of document.querySelectorAll('.transcript :is(.message-blocks p, .user-message .message-blocks, .agent-task, .chat-card, .generation-row)')) {
      if (!names.has(item)) names.set(item, ++count + ' ' + (item.dataset.request ?? item.className) + ' ' + item.textContent.slice(0, 30))
      at[names.get(item)] = item.getBoundingClientRect().top
    }
    notes.push({ now, at, below: panel.scrollHeight - panel.scrollTop - panel.clientHeight })
    next()
  }
  next()
}
const swing = 8
/** The largest jump of one thing in one frame, beyond what a glide or something that grows does in that time, and how often things turned round. */
function judge(notes) {
  let jump = { px: 0 }, turns = 0
  const way = new Map(), turned = []
  for (let index = 1; index < notes.length; index++) {
    const time = Math.max(16, notes[index].now - notes[index - 1].now), most = 2 * Math.min(time, 50) + 3
    for (const [name, top] of Object.entries(notes[index].at)) {
      const before = notes[index - 1].at[name]
      if (before === undefined) continue
      const moved = top - before
      if (Math.abs(moved) > most && Math.abs(moved) > jump.px) jump = { px: Math.round(Math.abs(moved)), name, frame: index }
      // What comes swings a few pixels too far and settles. Only a longer way back is a turn.
      if (!moved) continue
      const now = notes[index].now, on = way.get(name)
      if (!on || now - on.at > 500) way.set(name, { sign: Math.sign(moved), from: before, peak: top, at: now })
      else if ((top - on.peak) * on.sign >= 0) { on.peak = top; on.at = now }
      else if (Math.abs(top - on.peak) > swing) {
        if (Math.abs(on.peak - on.from) > swing) { turns++; turned.push(name + ' ' + index) }
        way.set(name, { sign: -on.sign, from: on.peak, peak: top, at: now })
      }
    }
  }
  return { jump, turns, below: Math.round(Math.max(...notes.map(note => note.below))) }
}

async function run(browser, port, host, width, shots) {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 700 } }), page = await context.newPage(), problems = [], found = []
  page.on('pageerror', error => problems.push(String(error)))
  await page.addInitScript(() => localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'qa', appAccess: 'x' })))
  // A busy computer: the chat must hold its end then too.
  if (process.env.ARRIVALS_SLOW) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.ARRIVALS_SLOW) })
  const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, width + '-' + name + '.png') }) }
  // The driver would move the chat to what it clicks.
  const press = target => target.evaluate(button => button.click())
  const step = async (name, act, time = 1300) => {
    await page.evaluate(watch); await page.waitForTimeout(60)
    await act(); await page.waitForTimeout(180); await shot(name + '-early'); await page.waitForTimeout(time); await page.waitForFunction(() => !document.querySelector('.growing, .rolling')); await shot(name)
    const result = judge(await page.evaluate(() => window.notes)); found.push({ name, ...result })
    console.log(width, name.padEnd(16), 'jump', String(result.jump.px).padStart(3), result.jump.name ?? '', '| turns', result.turns, '| below the end', result.below)
  }
  let turn = 20, ids = 0
  const say = text => host.add(main, 'assistant/message', { turn, step: ++ids, message: { id: 'said-' + ids, blocks: [{ id: 'said-text-' + ids, type: 'text', text }] } })
  try {
    for (let index = 0; index < 7; index++) host.say('An older answer, number ' + index + ', with a few words in it.')
    host.accounts.push({ account: { id: 'account-1', cli: 'codex', name: 'Codex', enabled: true, source: 'signed-in', createdAt: '2026-12-26T10:00:00Z' }, signedIn: true, quota: { known: false, blocked: false }, models: [] })
    await page.goto(`http://127.0.0.1:${port}/`)
    await page.getByText('number 6').waitFor(); await page.waitForTimeout(1800)
    const callId = 'call-start'
    await step('message', async () => { host.add(main, 'user/message', { id: 'ask', blocks: [{ id: 'ask-text', type: 'text', text: 'Please look into the trains to Lyon.' }] }) })
    await step('dots', async () => host.add(main, 'turn/start', { turn }))
    await step('agent', async () => {
      say('I’ll look into that.')
      host.add(main, 'assistant/message', { turn, step: ++ids, message: { id: 'calls', blocks: [{ id: callId, type: 'tool', name: 'subagent', callId }] } })
      host.add(main, 'tool/call', { turn, step: ids, call: { id: callId, name: 'subagent' }, callId })
      host.start('Researcher', 'Compare train fares to Lyon', 'webSearch: train fares Lyon')
      await new Promise(resolve => setTimeout(resolve, 30)); host.add(main, 'tool/result', { callId, status: 'succeeded' })
    }, 2200)
    await step('second-agent', async () => {
      host.add(main, 'assistant/message', { turn, step: ++ids, message: { id: 'calls-2', blocks: [{ id: 'call-2', type: 'tool', name: 'subagent', callId: 'call-2' }] } })
      host.add(main, 'tool/call', { turn, step: ids, call: { id: 'call-2', name: 'subagent' }, callId: 'call-2' })
      host.start('Writer', 'Write a plan for the weekend', 'Write: plan.md')
      await new Promise(resolve => setTimeout(resolve, 30)); host.add(main, 'tool/result', { callId: 'call-2', status: 'succeeded' })
    })
    await step('answer', async () => { say('They are both at work, and I will tell you what they find.'); host.add(main, 'turn/end', { turn, reason: { kind: 'completed' } }) }, 2200)
    await step('agent-asks', async () => host.update('Writer', { state: 'waiting', questions: [{ id: 'q', kind: 'question', title: 'Which day do you leave for the weekend?' }] }, 'waiting'))
    await step('agent-goes-on', async () => host.update('Writer', { state: 'running', questions: undefined, step: 'Write: plan.md' }))
    await step('agent-opens', async () => press(page.locator('.agent-line-main').last()))
    await step('agent-closes', async () => press(page.locator('.agent-line-main').last()))
    await step('agents-end', async () => { host.update('Writer', { state: 'completed', step: undefined }, 'completed'); host.update('Researcher', { state: 'completed', step: undefined }, 'completed') })
    await step('approval', async () => host.hold())
    await step('approval-gone', async () => press(page.getByRole('button', { name: 'Allow once' })))
    await step('longer-box', async () => page.getByRole('textbox').last().fill('One\nTwo\nThree\nFour'))
    await step('shorter-box', async () => page.getByRole('textbox').last().fill(''))
    assert.deepEqual(problems, [])
    if (process.env.ARRIVALS_ONLY_LOOK) return
    for (const { name, jump, turns, below } of found) {
      assert.equal(jump.px, 0, name + ': ' + jump.name + ' jumps')
      assert.equal(turns, 0, name + ': something moves back and forth')
      assert.ok(below <= 3, name + ': the chat follows its end')
    }
  } finally { await context.close() }
}

async function journey() {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-arrivals-journey-')), shots = process.argv[2], servers = []
  let browser
  try {
    if (shots) await fs.mkdir(shots, { recursive: true })
    const { build } = await import(pathToFileURL(path.join(await fs.realpath(path.join(root, 'node_modules')), 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root, build: { outDir: path.join(work, 'dist'), emptyOutDir: true, minify: false } })
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    await Promise.all([1280, 390].map(async width => {
      const host = fakeHost(), server = serve(host, path.join(work, 'dist'))
      servers.push(server)
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
      await run(browser, server.address().port, host, width, shots); console.log('arrivals journey passed at ' + width)
    }))
  } finally {
    await browser?.close(); servers.forEach(server => { server.closeAllConnections(); server.close() }); await fs.rm(work, { recursive: true, force: true })
  }
}
journey().catch(error => { console.error(error); process.exitCode = 1 })
