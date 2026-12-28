import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { noticeTarget } from '../src/agents/notices.ts'

const root = path.resolve(import.meta.dirname, '..')
const parse = (file: string) => ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

/** The text of each element that has this attribute, such as the row at the top of a page. */
function elements(file: string, attribute: string) {
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) && node.openingElement.getText().includes(attribute)) found.push(node.getText())
    ts.forEachChild(node, visit)
  }
  visit(parse(path.join(root, file)))
  return found
}

test('the bell is in the header of every screen', () => {
  for (const [file, header] of [
    ['src/Apps.tsx', 'style={styles.head}'], ['src/AppMarket.tsx', 'style={s.toolbar}'], ['src/apps/OpenApps.tsx', 'style={[styles.bar,'],
    ['src/board/Board.tsx', 'style={styles.actions}'], ['src/Me.tsx', 'style={me.back}'], ['src/Me.tsx', 'style={me.profile}'],
  ]) {
    const [row, ...more] = elements(file, header)
    assert.ok(row && !more.length, `${file} has one header`)
    assert.match(row, /<Bell\b/, file)
  }
  assert.match(fs.readFileSync(path.join(root, 'App.tsx'), 'utf8'), /headerStart=\{<Bell\b/)
})

test('Metro watches every folder the app takes sources from', () => {
  const { watchFolders } = createRequire(import.meta.url)('../metro.config.js') as { watchFolders: string[] }
  const seen = new Set<string>(), queue = [path.join(root, 'App.tsx')]
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const { fileName } of ts.preProcessFile(fs.readFileSync(file, 'utf8')).importedFiles) {
      if (!fileName.startsWith('.')) continue
      const base = path.resolve(path.dirname(file), fileName)
      const target = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map(end => base + end).find(name => /\.tsx?$/.test(name) && fs.existsSync(name))
      if (target) queue.push(target)
    }
  }
  const unseen = [...seen].filter(file => ![root, ...watchFolders].some(folder => file.startsWith(folder + path.sep)))
  assert.deepEqual(unseen.map(file => path.relative(root, file)), [])
})

test('a plugin sign-in opened from Settings takes the place of the sheet above it', () => {
  const names = ['showSettings', 'showSignIn'], found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? '')) found.push(node.getText())
    ts.forEachChild(node, visit)
  }
  visit(parse(path.join(root, 'App.tsx')))
  assert.equal(found.length, names.length)
  // The app's own functions, run on plain values in place of React's state.
  const opened = new Function(ts.transpile(`
    let tab = 'me', mePage = 'settings', section = 'agents', returnToChat = false
    const setTab = next => { tab = next }, setMePage = next => { mePage = next }, setSection = next => { section = next }, setReturnToChat = next => { returnToChat = next }
    const setAgentsFocus = () => {}, Keyboard = { dismiss() {} }
    ${found.join('\n')}
    showSignIn({ kind: 'server', id: 'plugin' })
    return { tab, mePage, section, returnToChat }`, { target: ts.ScriptTarget.ES2022 }))()
  assert.deepEqual(opened, { tab: 'me', mePage: 'settings', section: 'connections', returnToChat: true })
})

test('a tapped notification closes the sheets above the page it opens', () => {
  const names = ['showChat', 'showRequest', 'showSettings', 'showSignIn'], found: string[] = []
  let openNotice = ''
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? '')) found.push(node.getText())
    if (ts.isVariableDeclaration(node) && node.name.getText() === 'openNotice') openNotice = node.getText()
    ts.forEachChild(node, visit)
  }
  visit(parse(path.join(root, 'App.tsx')))
  assert.equal(found.length, names.length)
  // The app's own functions, run on plain values in place of React's state.
  const open = (key: string | null) => new Function('noticeTarget', 'key', ts.transpile(`
    let memoryOpen = true, kamiOpen = true, about = 'look', review = 'approval/one', session = 'other', tab = 'chat', reveal
    const setMemoryOpen = next => { memoryOpen = next }, setKamiOpen = next => { kamiOpen = next }, setAbout = next => { about = next }, setReview = next => { review = next }, setSession = next => { session = next }, setTab = next => { tab = next }, setReveal = next => { reveal = next }
    const setSection = () => {}, setMePage = () => {}, setReturnToChat = () => {}, setAgentsFocus = () => {}, showPane = () => {}
    const looking = {}, waiting = {}, Keyboard = { dismiss() {} }, useStable = work => work, whenWaiting = () => () => {}
    ${found.join('\n')}
    const ${openNotice}
    openNotice(key)
    return { memoryOpen, kamiOpen, about, review, session, tab, reveal }`, { target: ts.ScriptTarget.ES2022 }))(noticeTarget, key)
  assert.deepEqual(open('chat:main'), { memoryOpen: false, kamiOpen: false, about: undefined, review: '', session: 'main', tab: 'chat', reveal: undefined })
  assert.deepEqual(open('chat:main#msg-7#212'), { memoryOpen: false, kamiOpen: false, about: undefined, review: '', session: 'main', tab: 'chat', reveal: { chat: 'main', id: 'msg-7', seq: 212 } })
  for (const key of ['sign-in:agent:one', 'sign-in:server:plugin']) assert.deepEqual(open(key), { memoryOpen: false, kamiOpen: false, about: undefined, review: '', session: 'other', tab: 'me', reveal: undefined })
  const back = open(null)
  assert.deepEqual([back.memoryOpen, back.kamiOpen, back.about], [true, true, 'look'], 'coming back without a notification leaves the sheets open')
})

test('a request for an app is drafted in the Development topic, never in the main chat', async () => {
  const found: string[] = []
  const visit = (node: ts.Node) => { if (ts.isFunctionDeclaration(node) && ['ask', 'askForApp'].includes(node.name?.text ?? '')) found.push(node.getText()); ts.forEachChild(node, visit) }
  visit(parse(path.join(root, 'App.tsx')))
  const request = (development: () => Promise<{ sessionId: string }>) => new Function('topics', ts.transpile(`
    let session = 'other', outgoing, alert
    const setSession = next => { session = next }, setOutgoing = next => { outgoing = next }, showPane = () => {}, api = { mainSessionId: 'main' }
    const openingDevelopment = { current: false }, language = 'en', t = text => text, placeText = () => 'Make me an app that ', goals = [{ prompt: 'Help me' }]
    const Alert = { alert: (title, _text, buttons) => { alert = { title, buttons: buttons.map(button => button.text) } } }
    ${found.join('\n')}
    return askForApp('Make me an app that ').then(() => ({ session, outgoing, alert }))`, { target: ts.ScriptTarget.ES2022 }))({ development })
  assert.deepEqual(await request(async () => ({ sessionId: 'development' })), { session: 'development', alert: undefined,
    outgoing: { session: 'development', text: 'Make me an app that ', send: false, others: ['Make me an app that', 'Help me'] } })
  const failed = await request(async () => { throw Error('offline') })
  assert.deepEqual([failed.session, failed.outgoing, failed.alert.buttons[1]], ['other', undefined, 'Retry'])
  // Both places that offer an app.
  const app = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8')
  assert.match(app, /onAsk=\{text => void askForApp\(text\)\}/)
  assert.match(app, /if \(app\) void askForApp\(prompt\); else ask\(prompt\)/)
})

test('a run in progress blocks only another run of the task', () => {
  for (const [file, component, run, changes] of [
    ['src/Tasks.tsx', 'Button', '立即运行', ['暂停任务', '编辑任务', '删除任务']],
    ['src/cards/CardView.tsx', 'Action', 'Run now', ['Pause task', 'Edit task']],
  ] as const) {
    const disabled = new Map<string, string>()
    let held = 'false'
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText() === 'held' && node.initializer?.getText().includes('executionActive')) held = node.initializer.getText()
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText() === component) {
        const value = (name: string) => node.attributes.properties.find(row => ts.isJsxAttribute(row) && row.name.getText() === name)?.getText().slice(name.length + 2, -1)
        for (const label of [run, ...changes]) if (value('label')?.includes(`'${label}'`)) disabled.set(label, value('disabled') ?? 'false')
      }
      ts.forEachChild(node, visit)
    }
    visit(parse(path.join(root, file)))
    const locked = (label: string, executionActive: boolean, busy: boolean) =>
      Boolean(new Function('task', 'busy', 'limited', `const held = ${held}; return ${disabled.get(label)}`)({ executionActive }, busy, false))
    assert.equal(disabled.size, changes.length + 1, file)
    assert.equal(locked(run, true, false), true, file)
    for (const label of [run, ...changes]) {
      assert.equal(locked(label, false, false), false, label)
      assert.equal(locked(label, false, true), true, label)
    }
    for (const label of changes) assert.equal(locked(label, true, false), false, `${file}: ${label}`)
  }
})
