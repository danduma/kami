import test from 'node:test'
import assert from 'node:assert/strict'
import { settled, TextPlayback } from '../src/chat/textPlayback.ts'
import { Glide } from '../src/chat/glide.ts'
import { applySessionEvent, applyStreamEvent, emptyTranscript, attemptMessage, groupAssistantReplies, messageText, textMessage, type Message } from '../src/chat/transcript.ts'

const assistant = (text: string, id = 'draft', step = 1): Message => ({ ...textMessage(id, text, 'assistant'), turn: 1, step })
const texts = (player: TextPlayback) => player.view().messages.map(messageText)
function tick(player: TextPlayback, from: number, duration: number) {
  for (let at = from + 32; at <= from + duration; at += 32) player.advance(at)
}
function ready(history: Message[] = []) {
  const player = new TextPlayback()
  player.sync(history, true, 0, 0)
  return player
}

test('a later delta appends to the target without restarting the visible prefix', () => {
  const player = ready(), live = (text: string) => ({ ...assistant(text), streaming: true })
  const start = 'The first words of an answer that goes'
  player.sync([live(start)], true, 0, 0)
  tick(player, 0, 128)
  assert.deepEqual(texts(player), ['The first words of an answer that '])
  assert.equal(player.view().messages[0].blocks[0].type === 'text' && player.view().messages[0].blocks[0].play, 'part')
  player.sync([live(start + ' on for a')], true, 0, 128)
  assert.deepEqual(texts(player), ['The first words of an answer that '], 'the next phrase waits for the beat')
  tick(player, 128, 300)
  assert.deepEqual(texts(player), ['The first words of an answer that goes on for '])
  player.sync([assistant(start + ' on for a while.')], true, 0, 430)
  tick(player, 430, 1000)
  assert.deepEqual(texts(player), [start + ' on for a while.'])
  assert.equal(player.view().messages[0].blocks[0].type === 'text' && player.view().messages[0].blocks[0].play, 'whole')
  assert.equal(player.pending, false)
})

test('a text that stops coming is shown to its end', () => {
  const player = ready()
  player.sync([{ ...assistant('Let me think'), streaming: true }], true, 0, 0)
  tick(player, 0, 1100)
  assert.deepEqual(texts(player), ['Let me '])
  tick(player, 1100, 400)
  assert.deepEqual(texts(player), ['Let me think'])
  tick(player, 1500, 700)
  assert.equal(player.pending, false)
})

test('Markdown that is half written stays back until its shape is known', () => {
  const cases: [string, string][] = [
    ['Take the **red', 'Take the '], ['Take the **red box** and', 'Take the **red box** '], ['Run `npm ru', 'Run '], ['Run `npm run', 'Run '],
    ['See [the long page](https://exa', 'See '], ['See [the page](https://a.example) now', 'See [the page](https://a.example) '],
    ['Some words\n-', 'Some words\n'], ['A list:\n- ', 'A list:\n'], ['A list:\n- one tw', 'A list:\n- one '], ['Text\n\n## ', 'Text\n\n'],
    ['Prices\n\n| Item | Price |\n', 'Prices\n\n'], ['Prices\n\n| Item | Price |\n| --- |', 'Prices\n\n'], ['Prices\n\n| A | B |\n| - | - |\n| 1', 'Prices\n\n| A | B |\n| - | - |\n'],
    ['So:\n```js\nlet a\nlet', 'So:\n```js\nlet a\n'], ['So:\n```js\nlet a\n```\nDone no', 'So:\n```js\nlet a\n```\nDone '], ['你好世界', '你好世'], ['an *important wor', 'an '], ['2 * 3 is', '2 * 3 '],
  ]
  for (const [text, shown] of cases) assert.equal(settled(text), shown.length, JSON.stringify(text) + ' shows ' + JSON.stringify(text.slice(0, settled(text))))
  assert.ok(settled('**never closed ' + 'word '.repeat(100)) > 400, 'but not for ever')
})

test('the edge of a text glides, keeps moving when there is more, and stops at the end', () => {
  const glide = new Glide(0), steps: number[] = []
  const run = (goal: number, frames: number) => { for (let frame = 0; frame < frames; frame++) { const from = glide.at; glide.step(goal, 1 / 60); steps.push(glide.at - from) } }
  run(120, 15); run(240, 200)
  assert.equal(glide.at, 240)
  assert.ok(steps.every(step => step >= 0), 'never back')
  assert.ok(steps.slice(1).every((step, index) => Math.abs(step - steps[index]) < 2), 'and without a jolt')
  const far = new Glide(0); far.step(1e5, 1 / 60)
  assert.ok(far.at <= 1600 / 60 + 1e-6)
})

test('actual reducer draft → committed message → turn/end keeps the display position and stable keys', () => {
  let transcript = emptyTranscript()
  const player = ready()
  transcript = applyStreamEvent(transcript, 'assistant-stream', { frame: {
    type: 'start', attemptId: 'attempt', turn: 1, step: 1, revision: 1, startedAfterSeq: 0,
  } })
  const full = '持续输出，不被完整消息跳过。'.repeat(10)
  transcript = applyStreamEvent(transcript, 'assistant-stream', { frame: {
    type: 'chunk', attemptId: 'attempt', index: 0, revision: 2, chunk: { type: 'text-delta', text: full },
  } })
  player.sync([attemptMessage(transcript.draft!)], true, 0, 0)
  tick(player, 0, 400)
  const before = player.view()
  assert.ok(before.pending)
  transcript = applySessionEvent(transcript, { seq: 1, type: 'assistant/message', data: {
    turn: 1, step: 1, message: { id: 'committed', blocks: [{ id: 'settled-text', type: 'text', text: full }] },
  } })
  transcript = applySessionEvent(transcript, { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  player.sync(transcript.messages, true, 0, 128)
  assert.equal(transcript.activeTurn, null)
  const drawn = (view: typeof before) => view.messages.map(message => ({ id: message.id, blocks: message.blocks.map(block => ({ id: block.id, text: block.type === 'text' && block.text })) }))
  assert.deepEqual(drawn(player.view()), drawn(before))
  assert.ok(player.pending)
  tick(player, 128, 5000)
  assert.equal(texts(player)[0], full)
})

test('a fast complete message is also played; later blocks and steps retain their order', () => {
  const player = ready()
  const one = assistant('前面的文字。'.repeat(15), 'committed')
  one.blocks.push({ id: 'tool', type: 'tool', callId: 'call', name: 'bash' },
    { id: 'image', type: 'image', attachment: { attachmentId: 'image' } },
    { id: 'file', type: 'file', file: { source: 'presented', path: '/root/harness/report.docx' } })
  const two = assistant('后面的结果。'.repeat(10), 'next-step', 2)
  player.sync([one, two], true, 0, 0)
  tick(player, 0, 96)
  assert.equal(player.view().messages.length, 1)
  assert.deepEqual(player.view().messages[0].blocks.map(block => block.type), ['text'])
  tick(player, 96, 5000)
  assert.deepEqual(player.view().messages.flatMap(message => message.blocks.map(block => block.type)), ['text', 'tool', 'image', 'file', 'text'])
})

test('user messages stay immediate while an earlier assistant text is still playing', () => {
  const player = ready()
  const user = textMessage('steer', '请继续')
  player.sync([assistant('正在生成的文字。'.repeat(20)), user], true, 0, 0)
  assert.deepEqual(player.view().messages, [user])
  assert.ok(player.pending)
})

test('a next step that is early leaves the last one over what was sent under it', () => {
  const asked = textMessage('ask', '查一下'), steer = textMessage('steer', '坐火车'), player = ready([asked])
  const writing = (id: string, step: number) => ({ ...assistant('文字。'.repeat(4), id, step), streaming: true })
  player.sync([asked, writing('a', 1), steer], true, 0, 0); tick(player, 0, 3000)
  player.sync([asked, steer, writing('b', 2)], true, 0, 3000); tick(player, 3000, 6000)
  assert.deepEqual(player.view().messages.map(message => message.step ?? message.id), ['ask', 1, 'steer', 2])
})

test('initial history and prepended older pages do not replay', () => {
  const history = assistant('已有历史', 'old', 2)
  const player = ready([history])
  assert.equal(player.pending, false)
  player.sync([assistant('更早的内容', 'older', 1), history], true, 0, 32)
  assert.deepEqual(texts(player), ['更早的内容', '已有历史'])
  assert.equal(player.pending, false)
  player.sync([assistant('更早的内容', 'older', 1), history, assistant('新消息'.repeat(50), 'new', 3)], true, 0, 64)
  assert.equal(player.pending, true)
})

test('restored baseline, hidden view and reduced motion snap to the received content', () => {
  const player = ready()
  const message = assistant('长内容'.repeat(80))
  player.sync([message], true, 0, 0)
  assert.ok(player.pending)
  player.sync([message], true, 1, 32)
  assert.equal(player.pending, false)
  player.sync([assistant(messageText(message) + '更多'.repeat(80))], true, 1, 64)
  assert.ok(player.pending)
  player.sync([message], false, 1, 96)
  assert.equal(player.pending, false)
  player.sync([assistant('后台新到的完整内容')], true, 1, 128)
  assert.deepEqual(texts(player), ['后台新到的完整内容'])
  assert.equal(player.pending, false)
  const otherSession = new TextPlayback()
  otherSession.sync([assistant('另一个会话的历史')], true, 0, 0)
  assert.equal(otherSession.pending, false)
})

test('cancellation removes an uncommitted draft and retries do not concatenate abandoned content', () => {
  const player = ready()
  player.sync([assistant('旧尝试'.repeat(40))], true, 0, 0)
  tick(player, 0, 128)
  player.sync([], true, 0, 128)
  assert.equal(player.pending, false)
  assert.deepEqual(player.view().messages, [])
  player.sync([assistant('全新尝试'.repeat(40), 'retry')], true, 0, 160)
  tick(player, 160, 5000)
  assert.deepEqual(texts(player), ['全新尝试'.repeat(40)])
})

const blockOf = (player: TextPlayback) => player.view().messages[0]?.blocks[0] as { id: string; text: string; play?: string; take?: number }

test('a bubble that stands is never empty when its text is replaced', () => {
  const player = ready(), said = 'I will look at the timetable first.', answer = 'There are three trains tomorrow. The first one leaves at eight.\n\n```replies\nBook it\nLater\n```'
  // The answer is the end of what came live: it stays as it is, and only what stood before it goes.
  player.sync([{ ...assistant(said + answer), streaming: true }], true, 0, 0)
  tick(player, 0, 4000)
  const { id } = blockOf(player)
  player.sync([assistant(answer, 'saved')], true, 0, 4000)
  assert.deepEqual(blockOf(player), { id, type: 'text', text: answer, play: 'whole' })
  // Only its beginning shows so far.
  const early = ready()
  early.sync([{ ...assistant(said + answer.slice(0, 20)), streaming: true }], true, 0, 0)
  tick(early, 0, 100)
  const seen = texts(early)[0].slice(said.length)
  assert.ok(seen.length > 5)
  early.sync([assistant(answer, 'saved')], true, 0, 100)
  assert.equal(texts(early)[0], seen)
  tick(early, 100, 3000)
  assert.equal(texts(early)[0], answer)
})

test('other words take the place of the old ones in the same bubble', () => {
  const player = ready(), live = (text: string) => ({ ...assistant(text), streaming: true })
  player.sync([live('I will look first.')], true, 0, 0)
  tick(player, 0, 2000)
  const { id } = blockOf(player)
  for (const [at, text] of [[2000, ''], [2010, 'The'], [2020, 'There are three']] as const) {
    player.sync([live(text)], true, 0, at)
    assert.equal(blockOf(player).id, id)
    assert.equal(blockOf(player).text, at < 2020 ? 'I will look first.' : 'There are ', 'after ' + JSON.stringify(text))
  }
  assert.equal(blockOf(player).take, 1)
  player.sync([assistant('There are three trains.', 'saved')], true, 0, 2100)
  tick(player, 2100, 2000)
  assert.deepEqual(blockOf(player), { id, type: 'text', text: 'There are three trains.', play: 'whole', take: 1 })
  // An answer that nobody saw coming is there at once, and nothing of the old one stays.
  player.sync([assistant('Something else.', 'corrected')], true, 0, 4200)
  assert.deepEqual(blockOf(player), { id, type: 'text', text: 'Something else.', play: 'whole', take: 2 })
  // One that ends without words goes.
  player.sync([assistant('', 'nothing')], true, 0, 4300)
  assert.deepEqual(player.view().messages, [])
})

test('a finished answer stays in the chat while the connection comes back', () => {
  const player = ready(), full = 'All of the answer.'
  let state = emptyTranscript(), epoch = 0
  const hear = (kind: string, data: unknown) => { state = applyStreamEvent(state, kind, data); player.sync([...state.messages, ...state.draft ? [attemptMessage(state.draft)] : []], true, state.streamEpoch ?? 0, epoch += 32) }
  const begin = () => {
    hear('assistant-stream', { frame: { type: 'start', attemptId: 'attempt', turn: 1, step: 1, revision: 1, startedAfterSeq: 0 } })
    hear('assistant-stream', { frame: { type: 'chunk', attemptId: 'attempt', index: 0, revision: 2, chunk: { type: 'text-delta', text: full } } })
    tick(player, epoch, 3000); epoch += 3000
  }
  begin()
  const before = blockOf(player)
  hear('assistant-stream-baseline', { baseline: { revision: 3 } })
  assert.equal(blockOf(player).text, full)
  hear('session', { seq: 1, type: 'assistant/message', data: { turn: 1, step: 1, message: { id: 'saved', blocks: [{ id: 'saved/0', type: 'text', text: full }] } } })
  hear('session.state', { activeTurn: 1, throughSeq: 1 })
  assert.equal(blockOf(player).id, before.id)
  assert.equal(blockOf(player).text, full)
  assert.equal(player.pending, false)
  // One that was dropped is not saved, and goes.
  state = emptyTranscript(); player.sync([], true, 9, epoch); begin()
  hear('assistant-stream-baseline', { baseline: { revision: 3 } }); hear('session.state', { activeTurn: 1, throughSeq: 1 })
  assert.deepEqual(player.view().messages, [])
})

test('a phrase never ends inside an emoji', () => {
  const player = ready()
  player.sync([{ ...assistant('Look: 👩'), streaming: true }], true, 0, 0)
  tick(player, 0, 100)
  assert.deepEqual(texts(player), ['Look: '])
  player.sync([assistant('Look: 👩‍💻')], true, 0, 100)
  tick(player, 100, 1000)
  assert.deepEqual(texts(player), ['Look: 👩‍💻'])
})

test('several texts that are there at once follow each other without a long wait', () => {
  const player = ready()
  player.sync([1, 2, 3, 4].map(step => assistant('Step ' + step, 'm' + step, step)), true, 0, 0)
  tick(player, 0, 64)
  assert.deepEqual(texts(player), ['Step 1'])
  tick(player, 64, 1500)
  assert.equal(texts(player).length, 4)
  assert.equal(player.pending, false)
})

test('a typical reply is fully shown soon after it has arrived', () => {
  const player = ready()
  player.sync([assistant('字'.repeat(300))], true, 0, 0)
  tick(player, 0, 700)
  assert.equal(player.pending, false)
})

test('a next-step draft can arrive before the previous step commit without losing its playback position', () => {
  const player = ready()
  const first = { ...assistant('第一步的说明。'.repeat(30)), streaming: true }
  const second = { ...assistant('第二步的结论。'.repeat(20), 'next-attempt', 2), streaming: true }
  player.sync([first], true, 0, 0)
  tick(player, 0, 128)
  const prefix = texts(player)[0]
  player.sync([{ ...second, blocks: [] }], true, 0, 128)
  assert.equal(texts(player)[0], prefix)
  player.sync([second], true, 0, 128)
  assert.equal(texts(player)[0], prefix)
  player.sync([assistant(messageText(first), 'committed'), second], true, 0, 160)
  assert.equal(texts(player)[0], prefix)
  tick(player, 160, 10000)
  assert.deepEqual(texts(player), [messageText(first), messageText(second)])
  player.sync([], true, 0, 10200)
  assert.deepEqual(player.view().messages, [])
  assert.equal(player.pending, false)
})

test('finished replies keep their identity while a later one streams', () => {
  const first = assistant('First answer', 'one', 1), second = assistant('Second part', 'two', 2)
  const next = { ...assistant('Streaming now', 'three', 1), turn: 2 }
  const player = ready([first, second])
  const before = groupAssistantReplies(player.view().messages)
  player.sync([first, second, next], true, 0, 0)
  player.advance(64)
  const after = groupAssistantReplies(player.view().messages)
  assert.equal(before.length, 1)
  assert.equal(after.length, 2)
  assert.equal(after[0], before[0])
  assert.deepEqual(after[0].blocks.map(block => block.type === 'text' && block.text), ['First answer', 'Second part'])
})

test('text that arrives in pieces ends as the text that arrives whole', () => {
  const full = 'Hi 👩‍💻, e\u0301te\u0301 🇪🇸🇫🇷🇩🇪! 字👍🏽 नमस्ते\r\nDone'
  const player = ready()
  let at = 0
  for (let end = 1; end <= full.length; end++) { player.sync([{ ...assistant(full.slice(0, end)), streaming: true }], true, 0, at += 32); player.advance(at); assert.ok(full.startsWith(texts(player)[0] ?? '')) }
  player.sync([assistant(full)], true, 0, at)
  tick(player, at, 1000)
  assert.deepEqual(texts(player), [full])
})
