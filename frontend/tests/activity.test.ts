import test from 'node:test'
import assert from 'node:assert/strict'
import { activities, activityTexts, did, doing, taskReport, toolFields } from '../src/agents/activity.ts'
import { harnessIcons } from '../src/agents/harnessIcons.ts'
import { cliNames } from '../src/agents/text.ts'
import { translate } from '../src/i18n/translate.ts'
import source from '../src/i18n/en.json' with { type: 'json' }
import type { AgentTask } from '../src/api/agentCalls.ts'

const t = (text: string, values?: Record<string, string | number>) => translate('en', text, values)
const task = (more: Partial<AgentTask> = {}): AgentTask => ({ task: { id: 'a', job: 'Researcher', description: 'Find a flat', workspace: '/w', createdAt: '2031-01-01T10:00:00Z' }, state: 'running', ...more })
const api = (url: string, more: object = {}) => 'kami.connected_api: ' + JSON.stringify({ connection: 'google', method: 'GET', url, ...more })
const lines = (steps: string[], more: Partial<AgentTask> = { state: 'completed' }, detail = {}) => activities(task(more), { steps, ...detail }, more.state !== 'completed', t).map(row => (row.now ? '> ' : '') + row.text + (row.more ? ' · ' + row.more : ''))
const said = (step: string) => lines([step]).join(', ')

test('a search for a flat is told in a few lines', () => {
  const steps = ['webSearch: flats in Porto with a gym', 'webSearch: site:airbnb.com/rooms Porto gym', 'webSearch: ', 'webSearch: https://www.agoda.com/porto-flat/hotel.html?adults=1', 'webSearch: https://www.airbnb.co.uk/rooms/1',
    'webSearch: https://www.google.com/maps/place/Porto', 'webSearch: Porto river flat reviews', 'webSearch: https://m.stay.example/a', 'webSearch: https://www.booking.com/x', "shell: /bin/bash -lc 'TZ=Europe/Lisbon date'", 'shell: agent-browser snapshot']
  assert.deepEqual(lines(steps), ['Searched the web · 4 searches', 'Looked on Airbnb, Agoda, stay.example +1', 'Checked the map', 'Read reviews', 'Checked the time zone', 'Used the browser'])
  // The number of results is only known from some programs.
  assert.equal(lines(steps, { state: 'completed' }, { found: 20 })[0], 'Searched the web · 20 results')
})

test('what goes on now is said as such, and a pause is thinking', () => {
  const steps = ['webSearch: trains', 'webSearch: https://rail.example/fares']
  assert.deepEqual(lines(steps, { step: steps[1] }), ['Searched the web', '> Looking on rail.example'])
  assert.deepEqual(lines(steps, { step: 'update_plan: {}' }), ['Searched the web', 'Looked on rail.example', '> Thinking'])
  assert.deepEqual(lines([], {}), ['> Thinking'])
  assert.deepEqual(lines([], { step: 'webSearch: ' }), ['> Searching the web'])
  assert.deepEqual(lines(steps, { state: 'waiting', step: steps[1] }), ['Searched the web', 'Looked on rail.example'])
  assert.equal(doing(task({ helpers: [task({ state: 'completed' }), task({ state: 'failed' })] }), t), 'Combining the results')
  assert.equal(doing(task({ helpers: [task(), task({ state: 'completed' })] }), t), 'Thinking')
})

test('no command, prompt or name of a tool is shown', () => {
  const steps = ['shell: npm run secret-job -- --token x', 'Bash: cat notes.md && rm notes.md', 'kami.memory: {"action":"search","query":"x"}', 'Skill: {"name":"y"}', 'shell: cat /root/a/skills/kami/app-builder/SKILL.md', 'brandNewTool: {"a":{"b":1}}', 'Task: Look closer', 'oddTool']
  assert.deepEqual(lines(steps), ['Used tools'])
})

test('connected accounts and work on files have words', () => {
  assert.equal(said(api('https://gmail.googleapis.com/gmail/v1/users/me/messages')), 'Looked through your mail')
  assert.equal(said(api('https://gmail.googleapis.com/gmail/v1/users/me/drafts', { method: 'POST' })), 'Used Gmail')
  assert.equal(said(api('https://www.googleapis.com/calendar/v3/calendars/primary/events')), 'Checked your calendar')
  assert.equal(said(api('https://www.googleapis.com/drive/v3/files')), 'Looked through your files')
  assert.equal(said(api('https://api.github.com/repos/a/b/issues')), 'Used GitHub')
  assert.equal(said('kami.connected_search: {"source":"calendar","query":"dentist"}'), 'Checked your calendar')
  assert.equal(said('mcp__linear__list_issues: {}'), 'Used Linear')
  assert.equal(said('shell: rg -n door src'), 'Read files')
  assert.equal(said('shell: npm test'), 'Tested the work')
  assert.equal(said('WebFetch: https://example.com/a?x=1'), 'Looked on example.com')
  assert.equal(said('kami.web_search: {"queries":["one","two"]}'), 'Searched the web · 2 searches')
  assert.deepEqual(lines(['edit: /w/a.ts', 'Write: {"path":"b.ts"}'], { state: 'completed' }, { changed: ['a.ts', 'b.ts', 'c.ts'] }), ['Changed files · a.ts, b.ts'])
})

test('arguments that the Host cut are still read', () => {
  const whole = JSON.stringify({ url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages', query: { q: 'from:"Ana \\ Prado" é' } })
  for (let end = 1; end < whole.length; end++) assert.doesNotMatch(JSON.stringify(did('kami.connected_api: ' + whole.slice(0, end) + '…')), /[{}]{3}|Prado/, whole.slice(0, end))
  assert.deepEqual(toolFields('{"a":"one","b":{"c":[1,2'), { a: 'one', b: { c: [1, 2] } })
  assert.deepEqual(toolFields('{"a":"one","b":"tw\\u00…'), { a: 'one', b: 'tw…' })
  assert.deepEqual(toolFields('{"a":"one","b…'), { a: 'one' })
  assert.deepEqual(toolFields('ls -la'), {})
})

test('a list of tools is no report', () => {
  assert.equal(taskReport([{ text: 'Tools completed:\n- shell: ls' }]), '')
  assert.equal(taskReport([{ text: 'Done.' }, {}, { text: 'All of it.' }]), 'Done.\n\nAll of it.')
})

test('every text is in the catalogue, and every agent that Kami runs has a mark', () => {
  assert.deepEqual(activityTexts.filter(key => !Object.hasOwn(source, key)), [])
  for (const [id, name] of Object.entries(cliNames)) assert.equal(harnessIcons[id]?.name, name)
  for (const [id, { paths }] of Object.entries(harnessIcons)) assert.ok(paths.length && paths.every(path => /^[Mm][\d\s.,a-zA-Z-]+$/.test(path)), id)
})
