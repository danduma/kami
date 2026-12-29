import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { plainText, spokenText } from '../src/chat/plainText.ts'

test('a voice reads the prose and leaves out code, links and one-tap replies', () => {
  const spoken = spokenText('# Done\n\nRun **this**:\n\n```sh\nrm old.txt\n```\n\n- See [the guide](https://example.com/a)\n\n```replies\nThanks\nShow me\n```')
  assert.doesNotMatch(spoken, /rm old|example\.com|Thanks|[#*`•]/)
  assert.match(spoken, /Done/); assert.match(spoken, /Run this:/); assert.match(spoken, /See the guide/)
})

test('an unfinished code block is not read', () => {
  assert.equal(spokenText('Here it is:\n```js\nconst a = 1'), 'Here it is:')
})

// The same cases as in internal/board/plain_test.go.
test('plain text has no marks of Markdown', () => {
  for (const [markdown, plain] of [
    ['I found **two**:\n\n| Hotel | Total | Gym |\n|:---|---:|---|\n| Lark | **US$87** | |\n| Reed \\| Co | US$76 | *Basic* |\n\nLark is best.', 'I found two:\nHotel · Total · Gym\nLark · US$87\nReed | Co · US$76 · Basic\nLark is best.'],
    ['# Done\n\n> See [the guide](https://example.com/a)\n\n---\n\n- [x] one\n* two\n\n```sh\nls -a\n```', 'Done\nSee the guide\n• one\n• two\nls -a'],
    ['***Both***, _this_, __that__, ~~gone~~, `code`, <https://example.com>', 'Both, this, that, gone, code, https://example.com'],
    ['2 * 3 * 4, snake_case_name, a | b, -5, #7 and 1. first', '2 * 3 * 4, snake_case_name, a | b, -5, #7 and 1. first'],
  ]) assert.equal(plainText(markdown), plain)
})
