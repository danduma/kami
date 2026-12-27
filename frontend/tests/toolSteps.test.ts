import test from 'node:test'
import assert from 'node:assert/strict'
import { taskLog, taskResult } from '../src/agents/taskLog.ts'
import { currentStep, mailQuery, stepTitles, toolFields, toolStep, worded } from '../src/agents/toolSteps.ts'
import { translate } from '../src/i18n/translate.ts'
import source from '../src/i18n/en.json' with { type: 'json' }

const t = (text: string, values?: Record<string, string | number>) => translate('en', text, values)
const api = (url: string, query?: object, more: object = {}) => JSON.stringify({ connection: 'google', method: 'GET', url, ...query && { query }, ...more })
const messages = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
const said = (label: string, text = '') => { const { title, detail } = toolStep(label, text, t); return detail ? title + ': ' + detail : title }

test('calls to connected accounts are said in words', () => {
  assert.deepEqual(toolStep('kami.connected_api', api(messages, { q: 'in:sent {"Ana Prado" "Ana P."}', maxResults: '10' }), t), { icon: 'mail', title: 'Searched Gmail', detail: 'in:sent "Ana Prado" / "Ana P."' })
  assert.equal(said('kami.connected_api', api('https://gmail.googleapis.com/gmail/v1/users/me/threads/18e5', { format: 'full', fields: 'messages' })), 'Read emails')
  assert.equal(said('mcp__kami__connected_api', messages + '/18e5'), 'Read emails') // Claude's line has only the address.
  assert.equal(said('kami.connected_api', api('https://www.googleapis.com/calendar/v3/calendars/primary/events')), 'Looked in Google Calendar')
  assert.equal(said('kami.connected_api', api('https://www.googleapis.com/drive/v3/files', { q: "name contains 'Ana\\'s lease' and trashed = false" })), "Searched Google Drive: Ana's lease")
  assert.equal(said('kami.connected_api', api('https://graph.microsoft.com/v1.0/me/messages', { $search: 'rent' })), 'Searched Outlook: rent')
  assert.equal(said('kami.connected_api', api('https://api.github.com/repos/a/b/issues', undefined, { method: 'POST', body: { title: 'x' }, reason: 'Open an issue about the door.' })), 'Change in GitHub: Open an issue about the door.')
  assert.equal(said('kami.connected_api', api('https://api.shop.example/v1/orders')), 'Looked in shop.example')
  assert.equal(said('kami.connected_search', '{"source":"mail","query":"lease","after":"2026-01-01","limit":20}'), 'Searched your mail: lease · 2026-01-01 –')
})

test('arguments that the Host cut are still read', () => {
  const whole = api(messages, { q: 'from:"Ana \\ Prado" é', maxResults: '10' })
  for (let end = 1; end < whole.length; end++) {
    const step = toolStep('kami.connected_api', whole.slice(0, end) + '…', t)
    assert.doesNotMatch(step.title + step.detail, /[{}]|":/, whole.slice(0, end))
    if (end > whole.indexOf('messages') + 10) assert.match(step.title, /Gmail/)
  }
  assert.deepEqual(toolFields('{"a":"one","b":{"c":[1,2'), { a: 'one', b: { c: [1, 2] } })
  assert.deepEqual(toolFields('{"a":"one","b":"tw\\u00…'), { a: 'one', b: 'tw…' })
  assert.deepEqual(toolFields('{"a":"one","b…'), { a: 'one' })
  assert.deepEqual(toolFields('ls -la'), {})
})

test('the tools of every agent have words', () => {
  assert.deepEqual(toolStep('shell', 'cat notes.md', t), { icon: 'files', title: 'Read files', detail: 'cat notes.md', code: true })
  assert.equal(said('shell', 'cat notes.md && rm notes.md'), 'Ran commands: cat notes.md && rm notes.md')
  assert.equal(said('shell', "/bin/zsh -lc 'npm test'"), 'Ran commands: npm test')
  assert.equal(said('Bash', '/bin/bash -lc "npm run build and…'), 'Ran commands: npm run build and…')
  assert.equal(said('webSearch'), 'Searched the web')
  assert.equal(said('webSearch', 'lease law Lisbon'), 'Searched the web: lease law Lisbon')
  assert.equal(said('webSearch', 'https://www.example.com/about/'), 'Read web pages: example.com/about')
  assert.equal(said('kami.web_search', '{"queries":["one","two"]}'), 'Searched the web: one · two')
  assert.equal(said('WebFetch', 'https://example.com/a%20b?x=1'), 'Read web pages: example.com/a b')
  assert.equal(said('edit', '/root/work/plan/src/a.ts\nb.ts'), 'Worked on files: …/src/a.ts · b.ts')
  assert.equal(said('read', '{"path":"notes.md","limit":10}'), 'Read files: notes.md')
  assert.equal(said('kami.app', '{"operation":"query","id":"x","query":"SELECT 1"}'), 'Read app data')
  assert.equal(said('kami.memory', '{"action":"save","title":"Ana","body":"Long"}'), 'Updated memories: Ana')
  assert.equal(said('mcp__kami__mcp__linear__list_issues', '{"team":"x"}'), 'Used linear: list issues')
  assert.equal(said('tools.exec_command', '{"cmd":"ls"}'), 'Listed files: ls')
  assert.equal(said('brandNewTool', '{"a":{"b":1}}'), 'Used brand New Tool')
})

test('steps of one kind that follow each other are one entry', () => {
  const call = (name: string, text: string) => 'Tool: ' + name + ' ' + text
  const log = taskLog(['Assistant: I look.', call('kami.connected_api', api(messages, { q: 'from:ana' })), call('kami.connected_api', api(messages, { q: 'to:ana' })),
    ...['1', '2', '3'].map(id => call('kami.connected_api', api(messages + '/' + id))), 'Assistant: Found.', call('shell', 'ls'), call('shell', 'ls'), 'Tool: webSearch '])
  assert.deepEqual(worded(log, t), [
    { by: 'agent', text: 'I look.' },
    { by: 'tool', icon: 'mail', title: 'Searched Gmail', details: ['from:ana', 'to:ana'] },
    { by: 'tool', icon: 'mail', title: 'Read emails', details: [], count: 3 },
    { by: 'agent', text: 'Found.' },
    { by: 'tool', icon: 'files', title: 'Listed files', details: ['ls'], code: true, count: 2 },
    { by: 'tool', icon: 'web', title: 'Searched the web', details: [] },
  ])
})

test('the present step is one line in words', () => {
  assert.equal(currentStep('kami.connected_api: ' + api(messages, { q: 'from:ana' }), t), 'Searched Gmail · from:ana')
  assert.equal(currentStep('webSearch: ', t), 'Searched the web')
  assert.equal(currentStep('shell: npm test\nnpm run build', t), 'Ran commands · npm test npm run build')
  assert.equal(currentStep('Writing for Friday', t), 'Writing for Friday')
})

test('alternatives in a mail search read as such', () => {
  assert.equal(mailQuery('in:sent {from:ana from:"Bo Li"} after:2026/01/01'), 'in:sent from:ana / from:"Bo Li" after:2026/01/01')
  assert.equal(mailQuery('ana OR bo'), 'ana / bo')
  assert.equal(mailQuery('{ ana  bo'), 'ana / bo')
})

test('a list of tools is no result', () => {
  assert.equal(taskResult([{ text: 'Tools completed:\n- shell: ls' }]), '')
  assert.equal(taskResult([{ text: 'Done.' }, {}, { text: 'All of it.' }]), 'Done.\n\nAll of it.')
})

test('every title is in the catalogue', () => {
  assert.deepEqual(stepTitles.filter(key => !Object.hasOwn(source, key)), [])
})
