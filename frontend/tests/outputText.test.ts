import test from 'node:test'
import assert from 'node:assert/strict'
import { TaskLog } from '../src/agents/TaskLog.ts'
import { outputView, preview, readable, recentSteps, terminalText } from '../src/agents/outputText.ts'
import type { AgentLogEntry } from '../src/api/agentCalls.ts'

const t = (text: string, values: Record<string, string | number> = {}) => text.replace(/\{(\w+)\}/g, (_, name) => String(values[name]))
const tool = (more: Partial<AgentLogEntry>): AgentLogEntry => ({ seq: 1, kind: 'tool', outcome: 'completed', ...more })

test('data is shown as names and values, never as JSON', () => {
  assert.equal(readable('{"operation":"create","app":{"name":"Globe","tags":["map","travel"]},"empty":{},"none":null}'), 'operation: create\napp:\n  name: Globe\n  tags:\n    • map\n    • travel\nempty: –\nnone: –')
  assert.equal(readable('HTTP 200 OK\n{"user_id":7,"rows":[{"a":1,"b":2}]}'), 'HTTP 200 OK\nuser id: 7\nrows:\n  • a: 1\n    b: 2')
  assert.equal(readable('{"text":"one\\ntwo"}'), 'text:\n  one\n  two')
  assert.equal(readable('{"result":"{\\"ok\\":true}"}'), 'result: ok: true')
  assert.equal(readable('{"a":1}\n{"a":2}'), 'a: 1\n\na: 2')
  // The Host cut it.
  assert.equal(readable('{"url":"https://a.example","body":"some te…'), 'url: https://a.example\nbody: some te…')
})

test('what only looks like data stays as the program wrote it', () => {
  for (const text of ['[info] built in 2 s', '{ return 1 }', 'a {b}', '[1/4] Resolving…', '']) assert.equal(readable(text), text)
})

test('colours and lines that were drawn again are gone', () => {
  assert.equal(terminalText('\x1b[32m✓ built\x1b[0m\r\n10%\r50%\r100%\n\x1b]0;title\x07done\x1b[K\n\n'), '✓ built\n100%\ndone')
})

test('a command, a changed file and another tool each have their own form', () => {
  const command = outputView(tool({ tool: 'shell', text: "/bin/bash -lc 'node build.js'", output: '\x1b[31mno\x1b[0m', outcome: 'failed' }), true, t)
  assert.deepEqual([command.title, command.command, command.output, command.state], ['Command', 'node build.js', 'no', 'failed'])
  assert.equal(outputView(tool({ tool: 'Bash', text: 'npm test' }), true, t).title, 'Tested the work')
  const edit = outputView(tool({ tool: 'edit', text: '/w/src/globe.js', changes: [{ path: '/w/src/globe.js', diff: '@@ -1,2 +1,2 @@\n const a = 1\n-old\n+new\n+more\n' }] }), true, t)
  assert.deepEqual([edit.title, edit.asked, edit.changes[0].name, edit.changes[0].added, edit.changes[0].removed], ['Changed files', undefined, 'globe.js', 2, 1])
  assert.deepEqual(edit.changes[0].lines.map(line => line.sign + line.text), [' const a = 1', '-old', '+new', '+more'])
  const app = outputView(tool({ tool: 'kami.app', text: '{"operation":"open"}', outcome: undefined }), true, t)
  assert.deepEqual([app.title, app.asked, app.state], ['Working on an app', 'operation: open', 'running'])
  assert.equal(outputView(tool({ tool: 'kami.app', outcome: undefined }), false, t).state, 'done')
  assert.equal(outputView(tool({ tool: 'update_plan', text: '{}' }), true, t).title, 'Update plan')
})

test('a long text shows its start, or its end if it failed', () => {
  const lines = Array.from({ length: 30 }, (_, line) => line)
  assert.deepEqual(preview(lines, false, 2), { shown: [0, 1], hidden: 28 })
  assert.deepEqual(preview(lines, true, 2), { shown: [28, 29], hidden: 28 })
  assert.equal(preview(lines.slice(0, 4), false, 2).hidden, 0)
})

test('the last steps are a line each', () => {
  assert.equal(recentSteps(['WebFetch: https://a.example/1', 'WebFetch: https://a.example/2'], t).length, 1)
  assert.deepEqual(recentSteps(['shell: ls', 'update_plan: {}', "shell: /bin/bash -lc 'cat > a.js <<E\nx\nE'", 'edit: /w/globe.js', 'webSearch: globes', 'kami.app: {"operation":"open"}'], t).map(step => step.text),
    ['cat > a.js <<E', 'Changed files · globe.js', 'Searched the web · globes', 'Worked on an app'])
})

/** A Host whose log grows. */
function host() {
  const state = { entries: [] as AgentLogEntry[], edition: 0, asked: [] as string[], fail: false }
  const add = (count: number, more: Partial<AgentLogEntry> = {}) => { for (let i = 0; i < count; i++) state.entries.push(tool({ seq: state.entries.length, tool: 'shell', text: 'step ' + state.entries.length, ...more })) }
  const log = new TaskLog({
    async log(_id, from, limit = 40) {
      state.asked.push(from + '+' + limit)
      if (state.fail) throw new Error('offline')
      const start = from ?? Math.max(0, state.entries.length - limit)
      return { bootId: 'b', revision: 1, edition: state.edition, total: state.entries.length, entries: structuredClone(state.entries.slice(start, start + limit)) }
    },
    async logEntry(_id, seq) { return { ...state.entries[seq], text: 'all of ' + seq, cut: false } },
  }, 'a', () => false, () => true)
  return { state, add, log, seqs: () => log.get().entries.map(entry => entry.seq) }
}

test('the log starts at the end, grows and goes back', async () => {
  const { state, add, log, seqs } = host()
  add(100); await log.read()
  assert.deepEqual([seqs()[0], seqs().at(-1), log.get().older], [60, 99, 'more'])
  add(1, { outcome: undefined }); await log.read()
  assert.equal(log.get().entries.at(-1)!.outcome, undefined)
  state.entries[100].outcome = 'completed'; add(2); state.asked = []; await log.read()
  assert.deepEqual(state.asked, ['101+40', '100+1'])
  assert.deepEqual([seqs().at(-1), log.get().entries.find(entry => entry.seq === 100)!.outcome], [102, 'completed'])
  await log.older(); await log.older()
  assert.deepEqual([seqs().length, seqs()[0], log.get().older], [103, 0, 'none'])
})

test('the log starts again when places have changed or too much is new', async () => {
  const { state, add, log, seqs } = host()
  add(10); await log.read()
  add(90); await log.read()
  assert.deepEqual([seqs()[0], seqs().length], [60, 40])
  state.edition++; state.entries.length = 5; await log.read()
  assert.deepEqual(seqs(), [0, 1, 2, 3, 4])
})

test('a whole entry stays whole, and a failure keeps what was read', async () => {
  const { state, add, log } = host()
  add(2, { cut: true, outcome: undefined }); await log.read()
  await log.getWhole(1); await log.read()
  assert.equal(log.get().entries[1].text, 'all of 1')
  state.fail = true; const close = log.open(); await log.read(); close()
  assert.deepEqual([log.get().failed, log.get().entries.length], [true, 2])
  state.fail = false; await log.read()
  assert.equal(log.get().failed, false)
})
