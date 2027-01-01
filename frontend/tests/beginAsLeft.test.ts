import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentsManager } from '../src/agents/AgentsManager.ts'
import { RoutesManager } from '../src/agents/RoutesManager.ts'
import { WaitingList } from '../src/agents/waiting.ts'
import { BoardState } from '../src/board/boardState.ts'
import { keptText, keptTranscript } from '../src/chat/keptChats.ts'
import { emptyTranscript, textMessage } from '../src/chat/transcript.ts'
import { PermissionsManager } from '../src/kami/permissions.ts'
import type { Kept } from '../src/kept.ts'
import { MemoryManager } from '../src/memory/MemoryManager.ts'

// The app opens with what was there last. The server answers later, and its answer then counts.
function copy<T>(value?: T): Kept<T> & { value?: T } { return { value, read() { return this.value }, write(next) { this.value = next } } }
const never = () => new Promise<never>(() => {})

test('Today and Plans begin with the last board, and an edit is in the copy too', async () => {
  const board = { goals: [{ id: 'g', title: 'Piano', done: false }], ideas: [], feed: [], media: [], running: true }, kept = copy(board as never)
  const state = new BoardState({ load: never } as never, { enabled: async () => true, turnOn: async () => {} }, kept)
  assert.equal(state.snapshot().board?.goals[0].title, 'Piano')
  assert.equal(state.snapshot().board?.running, false, 'an update from then is over')
  await state.change(now => ({ ...now, goals: [] }), async () => {})
  assert.deepEqual((kept.value as unknown as { goals: unknown[] }).goals, [])
})

test('the notes and the permissions begin with the last list', async () => {
  const rows = copy([{ path: 'a.md' }] as never), notes = new MemoryManager({ list: async () => [{ path: 'b.md' }] } as never, 0, rows)
  assert.ok(notes.loaded); assert.equal(notes.notes[0].path, 'a.md')
  await notes.refresh()
  assert.equal(notes.notes[0].path, 'b.md'); assert.deepEqual(rows.value, [{ path: 'b.md' }])
  assert.equal(new PermissionsManager({} as never, { permissions: [], typedYes: true }).get().typedYes, true)
})

test('what waited is there at once, and gone when the Host says so', async () => {
  const approval = { id: 'one', hash: 'h', chat: 'c', kind: 'agent.command', state: 'waiting', title: 'Publish the page' }, kept = copy({ approvals: [approval] } as never)
  const list = new WaitingList(async () => ({ approvals: [] }), kept)
  assert.equal(list.get().items.length, 1); assert.equal(list.get().read, 0)
  await list.refresh()
  assert.equal(list.get().items.length, 0); assert.deepEqual(kept.value, { approvals: [] })
})

test('the coding agents begin as they were, and the first answer counts whatever its version', () => {
  const snapshot = (signIn?: object) => ({ bootId: 'b', revision: 7, clis: [], accounts: [{ account: { id: 'a', cli: 'codex', enabled: true }, ready: true, ...(signIn && { signIn }) }] }) as never
  const manager = new AgentsManager({} as never, () => true).begin(snapshot({ id: 's', state: 'waiting' }), { bootId: 'b', revision: 7, tasks: [] } as never)
  assert.ok(manager.overview.loaded); assert.ok(manager.tasks.loaded)
  assert.equal(manager.signIn('s'), undefined, 'an old sign-in is not taken up')
  manager.takeSnapshot(snapshot({ id: 's', state: 'waiting' }))
  assert.equal(manager.signIn('s')?.id, 's')
  assert.equal(new AgentsManager({} as never, () => true).begin().overview.loaded, false)
})

test('the harness of a chat is known at once, without the questions of then', () => {
  const view = { options: [], chat: { questions: [{ id: 'q' }], preferred: { engine: 'native' } } } as never, asked: string[] = []
  const routes = new RoutesManager({} as never, () => true, chat => { asked.push(chat); return chat === 'c' ? view : undefined })
  assert.deepEqual(routes.view('c')?.chat?.questions, []); assert.equal(routes.view('c'), routes.view('c'))
  assert.equal(routes.view('other'), undefined)
  assert.deepEqual(asked.filter(chat => chat === 'c').length, 1)
})

test('a chat opens with its drafts and posts, and without the questions of then', () => {
  const said = { ...emptyTranscript(), messages: [textMessage('m', 'Hello')], waitingDrafts: [{ id: 'mail', hash: 'h' }], openPosts: [{ id: 'post' }], questions: [{ callId: 'ask' }] } as never
  const back = keptTranscript(keptText(said)!)!
  assert.deepEqual([back.waitingDrafts?.length, back.openPosts?.length, back.questions.length], [1, 1, 0])
  assert.equal('waitingDrafts' in keptTranscript(keptText({ ...emptyTranscript(), messages: [textMessage('m', 'Hello')] })!)!, false)
})
