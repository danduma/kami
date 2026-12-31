import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TranscriptCache } from '../src/chat/transcriptCache.ts'
import { messageText } from '../src/chat/transcript.ts'
import { KeptChats } from '../src/chat/keptChats.ts'
import { flushKept, forgetKept, kept, keptChatDisk } from '../src/kept.ts'
import { loadRows, loadWork, type ServerLoad } from '../src/kami/load.ts'
import { WaitingList } from '../src/agents/waiting.ts'
import { ActivityManager } from '../src/kami/ActivityManager.ts'
import { TopicsManager, type KeptTopics } from '../src/topics/TopicsManager.ts'

/** The storage of a page, with room for `room` characters. */
function storage(room = Infinity) {
  const files = new Map<string, string>()
  const store = new Proxy({
    getItem: (key: string) => files.get(key) ?? null, removeItem: (key: string) => { files.delete(key) },
    setItem: (key: string, text: string) => {
      const used = [...files].reduce((sum, [name, value]) => sum + (name === key ? 0 : value.length), 0)
      if (used + text.length > room) throw Error('QuotaExceededError')
      files.set(key, text)
    },
  }, { ownKeys: () => [...files.keys()], getOwnPropertyDescriptor: (_target, key) => files.has(String(key)) ? { enumerable: true, configurable: true, value: files.get(String(key)) } : undefined })
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true })
  return files
}
const settle = async () => { for (let n = 0; n < 20; n++) await new Promise(resolve => setImmediate(resolve)) }
const row = (sessionId: string, more = {}) => ({ sessionId, title: sessionId, createdAt: '2026-12-01T10:00:00Z', unread: 0, ...more })

test('what was written is there at the next start, and gone after signing out', () => {
  const files = storage(), notes = kept<string[]>('mia', 'notes')
  notes.write(['a'])
  assert.deepEqual(notes.read(), ['a'], 'also before it is saved')
  flushKept()
  assert.deepEqual(kept('mia', 'notes').read(), ['a'])
  assert.equal(kept('other', 'notes').read(), undefined)
  kept('other', 'notes').write(['b']); flushKept()
  keptChatDisk('mia').write('one', 'text'); notes.write(['late'])
  forgetKept('mia'); flushKept()
  assert.equal(files.size, 1)
  assert.deepEqual(kept('other', 'notes').read(), ['b'])
})

test('the chats that were open last stay, and the oldest make way when the storage is full', () => {
  storage()
  const disk = keptChatDisk('mia')
  for (let n = 1; n <= 14; n++) disk.write('c' + n, 'text ' + n)
  assert.equal(disk.read('c2'), null); assert.equal(disk.read('c3'), 'text 3'); assert.equal(disk.read('c14'), 'text 14')
  const files = storage(1000), small = keptChatDisk('mia')
  small.write('old', 'x'.repeat(500)); small.write('new', 'y'.repeat(700))
  assert.equal(small.read('old'), null); assert.equal(small.read('new')?.length, 700)
  assert.throws(() => small.write('huge', 'z'.repeat(5000)))
  assert.equal([...files.keys()].some(key => key.endsWith('huge')), false)
})

test('a chat is on the screen before the server answers', () => {
  storage()
  const cache = new TranscriptCache(), chats = new KeptChats(keptChatDisk('mia'), 1)
  chats.follow(cache); cache.beginLoad('main')
  cache.finishLoad('main', { events: [{ seq: 1, type: 'user/message', data: { id: 'm1', blocks: [{ id: 'b', type: 'text', text: 'Good morning' }] } }], before: null, throughSeq: 1, queue: [], questions: [] })
  chats.flush(); chats.stop()
  assert.deepEqual(new KeptChats(keptChatDisk('mia')).read('main')?.messages.map(messageText), ['Good morning'])
})

test('the list of chats begins as it was, and the server has the last word', async () => {
  storage()
  const topic = { slug: 'garden', title: 'Garden', sessionId: 'garden-chat', path: '', archived: false, unread: 2 }
  kept<KeptTopics>('mia', 'topics').write({ topics: [topic], rows: [row('a'), row('gone')], order: {} })
  const asked: string[] = []
  let answer!: () => void
  const wait = new Promise<void>(resolve => { answer = resolve })
  const manager = new TopicsManager(async <T>(path: string) => {
    asked.push(path); await wait
    return (path.startsWith('/v1/topics') ? { topics: [{ ...topic, unread: 0 }] } : { sessions: [row('a'), row('new')] }) as T
  }, 0, kept('mia', 'topics'))
  assert.deepEqual([manager.loaded, manager.title('garden'), manager.unread('garden-chat'), manager.side().map(row => row.sessionId)], [true, 'Garden', 2, ['a', 'gone']])
  assert.equal(manager.topicOf('unknown'), undefined, 'an old list does not know every chat')
  const events = new TranscriptCache(), stop = manager.start(events)
  events.connection(false) // The stream opens while the first list is on its way.
  await settle()
  assert.equal(asked.length, 2, 'that list is not thrown away')
  answer(); await settle()
  assert.deepEqual([manager.side().map(row => row.sessionId), manager.unread('garden-chat'), manager.topicOf('unknown')], [['a', 'new'], 0, ''])
  assert.equal(asked.length, 4, 'what happened meanwhile is read once more')
  assert.deepEqual(kept<KeptTopics>('mia', 'topics').read()?.rows.map(row => row.sessionId), ['a', 'new'])
  stop()
})

test('what Kami did is there from the last time', () => {
  storage()
  const entry = { id: 'e', kind: 'task' as const, at: 1, title: 'Read the plan', state: 'done' as const }
  kept('mia', 'activity').write({ entries: [entry], schedules: [] })
  const list = new ActivityManager({} as never, kept('mia', 'activity')).get()
  assert.deepEqual([list.loaded, list.planned, list.entries], [true, true, [entry]])
})

test('the load of the server says what it runs short of and what takes the memory', () => {
  const GB = 2 ** 30, load: ServerLoad = { state: 'full', memory: { used: 4.9 * GB, total: 5.3 * GB }, disk: { used: 12 * GB, total: 30 * GB }, cpu: .356, cores: 4,
    work: [{ kind: 'agent', count: 1, memory: .5 * GB }, { kind: 'browser', count: 5, memory: 2.9 * GB }, { kind: 'kami', count: 3, memory: .2 * GB }] }
  assert.deepEqual(loadRows(load, 'en').map(({ label, text, tight }) => [label, text, tight]), [['Memory', '4.9\u00a0GB of 5.3\u00a0GB', true], ['Processor', '36%', false], ['Storage', '12\u00a0GB of 30\u00a0GB', false]])
  assert.deepEqual(loadWork(load, 'en').map(({ label, text }) => label + ' ' + text), ['5 browsers 2.9\u00a0GB', '1 agent 0.5\u00a0GB', 'Kami itself 0.2\u00a0GB'])
  assert.equal(loadWork(load, 'de')[0].label, '5 Browser')
})

test('on a slow line the first answer is shown, also when more happens before it comes', async () => {
  const answers: ((title: string) => void)[] = [], pages: ((title: string) => void)[] = []
  const waiting = new WaitingList(() => new Promise(resolve => answers.push(title => resolve({ approvals: [], signIns: [{ kind: 'connection', id: title, name: title }] }))))
  const activity = new ActivityManager({ page: () => new Promise(resolve => pages.push(title => resolve({ entries: [{ id: title, kind: 'task', at: 1, title, state: 'done' }] }))), schedules: async () => [] } as never)
  for (let n = 0; n < 3; n++) { void waiting.refresh(); void activity.refresh() }
  const shown = () => [waiting.get().items.map(item => item.title).join(), activity.get().entries[0]?.title]
  answers[1]('second'); pages[1]('second'); await settle()
  assert.deepEqual(shown(), ['second', 'second'])
  answers[0]('first'); pages[0]('first'); await settle()
  assert.deepEqual(shown(), ['second', 'second'], 'an older answer does not take its place')
  answers[2]('third'); pages[2]('third'); await settle()
  assert.equal(shown()[0], 'third'); assert.equal(waiting.get().read, 3); assert.ok(activity.get().entries.some(entry => entry.title === 'third'))
})
