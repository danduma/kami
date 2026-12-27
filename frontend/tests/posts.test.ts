import assert from 'node:assert/strict'
import test from 'node:test'
import { canPost, postChanged, postForm, postLabel, savePost, type PostCalls, type PostForm, type SavedPost } from '../src/chat/cards/post.ts'

const target = (service: string, more = {}) => ({ connection: service, service, network: service.toUpperCase(), name: 'Ana', handle: '@ana', avatar: false, on: true, own: false, text: 'Hi', parts: [], length: 2, limit: 300, pictures: [], state: 'waiting' as const, ...more })
const post = (more = {}): SavedPost => ({ id: 'p', hash: 'h1', state: 'waiting', text: 'Hi', pictures: [], targets: [target('a'), target('b', { own: true, text: 'Yo' })], ...more })
const t = (text: string, values: Record<string, string | number> = {}) => text.replace(/\{(\w+)\}/g, (_, name) => String(values[name]))

/** A Host that keeps one post. */
function host(now: SavedPost) {
  const answers: [string, boolean][] = []
  const calls: PostCalls = {
    read: async () => now,
    edit: async (_id: string, form: PostForm) => {
      if (form.hash !== now.hash) return { post: now, old: true }
      now = { ...now, text: form.text, hash: now.hash + '+' }
      return { post: now, old: false }
    },
    answer: async (_id, hash, allow) => { if (hash !== now.hash) throw Error('request_changed'); answers.push([hash, allow]) },
    settle: async () => {},
  }
  return { calls, answers, change: (next: SavedPost) => { now = next } }
}

test('a form keeps which texts are the network’s own', () => {
  assert.deepEqual(postForm(post()).targets, [{ connection: 'a', on: true, text: null }, { connection: 'b', on: true, text: 'Yo' }])
})

test('the button names the networks, and waits while one has a problem', () => {
  assert.equal(postLabel(post(), t), 'Post to A, B')
  assert.equal(postLabel(post({ targets: ['a', 'b', 'c', 'd'].map(name => target(name)) }), t), 'Post to 4 networks')
  assert.ok(canPost(post()))
  assert.ok(!canPost(post({ targets: [target('a', { problem: { text: 'x' } }), target('b')] })))
  assert.ok(canPost(post({ targets: [target('a', { problem: { text: 'x' }, on: false }), target('b')] })))
  assert.ok(!canPost(post({ targets: [target('a', { on: false })] })))
})

test('Post sends the version that was just saved', async () => {
  const { calls, answers } = host(post())
  const done = await savePost(post(), { ...postForm(post()), text: 'Hello' }, calls, true)
  assert.deepEqual(answers, [['h1+', true]])
  assert.equal(done.post?.text, 'Hello')
  assert.equal(done.form, undefined)
})

test('what Kami changed meanwhile is neither sent nor overwritten unseen', async () => {
  const { calls, answers, change } = host(post())
  change(post({ text: 'By Kami', hash: 'h9' }))
  const first = await savePost(post(), { ...postForm(post()), text: 'Mine' }, calls, true)
  assert.deepEqual([first.error, first.form?.text, first.form?.hash, first.post?.text], [postChanged, 'Mine', 'h9', 'By Kami'])
  assert.deepEqual(answers, [])
  await savePost(first.post!, first.form!, calls, true)
  assert.deepEqual(answers, [['h9+', true]])
})

test('a post with a problem is saved but not sent, and a lost connection keeps the text', async () => {
  const { calls, answers } = host(post({ targets: [target('a', { problem: { text: 'x' } })] }))
  const saved = await savePost(post(), postForm(post()), calls, true)
  assert.deepEqual([saved.form, answers.length], [undefined, 0])
  const lost = await savePost(post(), postForm(post()), { ...calls, edit: async () => { throw Error('offline') } }, true)
  assert.ok(lost.error && lost.form?.text === 'Hi')
})
