import type { AgentLogEntry } from '../api/agentCalls.ts'
import { capital, did, fileName, isShell, readJSON, shellLine, spaced, stepWords, toolFields, type ActivityIcon } from './activity.ts'

type Translate = (text: string, values?: Record<string, string | number>) => string

/** Text as a terminal shows it in the end: without colours, and with only the last state of a line that was drawn again. */
export const terminalText = (text: string) => text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[[(][0-9;?]*[ -/]*[@-~]|\x1b[=>]/g, '').replace(/\r+\n/g, '\n')
  .split('\n').map(line => line.replace(/\r+$/, '').split('\r').at(-1)!.trimEnd()).join('\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').replace(/^\n+|\n+$/g, '')

const indent = (text: string) => text.replace(/^(?=.)/gm, '  ')
/** Data as lines of names and values, as somebody would write them down. */
function plainData(value: unknown): string {
  if (value === null || value === undefined || value === '') return '–'
  if (typeof value === 'string') return readable(value)
  if (typeof value !== 'object') return String(value)
  if (Array.isArray(value)) return value.length ? value.map(item => '• ' + indent(plainData(item)).slice(2)).join('\n') : '–'
  const fields = Object.entries(value)
  return fields.length ? fields.map(([name, field]) => {
    const text = plainData(field), label = /^[\w-]+$/.test(name) ? spaced(name) : name
    return text.includes('\n') || Array.isArray(field) && field.length ? label + ':\n' + indent(text) : label + ': ' + text
  }).join('\n') : '–'
}
/** A text without JSON: what it has of it becomes lines of names and values. */
export function readable(source: string): string {
  const text = terminalText(source), at = text.search(/^[{[]/m)
  if (at < 0) return text
  const head = text.slice(0, at), rest = text.slice(at), cut = rest.endsWith('…')
  const whole = cut ? readJSON(rest) : strict(rest)
  // A cut line of a program, such as "[info] …", is not data.
  if (whole && (!cut || Object.keys(whole).length)) return head + plainData(whole)
  const lines = rest.split('\n').filter(Boolean), rows = lines.length > 1 ? lines.map(strict) : []
  return rows.length && rows.every(Boolean) ? head + rows.map(plainData).join('\n\n') : text
}
function strict(text: string): object | undefined { try { const value: unknown = JSON.parse(text); return value && typeof value === 'object' ? value : undefined } catch { return undefined } }

export type DiffLine = { sign: '+' | '-' | ' ' | '@'; text: string }
export type FileChange = { path: string; name: string; added: number; removed: number; lines: DiffLine[] }
function fileChange({ path, diff }: { path: string; diff: string }): FileChange {
  const lines = diff.replace(/\n$/, '').split('\n').filter(line => !/^(---|\+\+\+) |^\\ No newline/.test(line)).map((line): DiffLine =>
    line.startsWith('@@') ? { sign: '@', text: '' } : line[0] === '+' || line[0] === '-' ? { sign: line[0], text: line.slice(1) } : { sign: ' ', text: line.replace(/^ /, '') })
  // The first place needs no line that parts it from another.
  while (lines[0]?.sign === '@') lines.shift()
  return { path, name: fileName(path), added: lines.filter(line => line.sign === '+').length, removed: lines.filter(line => line.sign === '-').length, lines }
}

export type OutputView = {
  icon: ActivityIcon; title: string; state: 'running' | 'done' | 'failed' | 'stopped'
  /** A command for a terminal, or else what the tool was asked. */
  command?: string; asked?: string; changes: FileChange[]; output: string
}
/** How a tool of the log is shown. `active` is false when the task has ended, and its tools with it. */
export function outputView(entry: AgentLogEntry, active: boolean, t: Translate): OutputView {
  const tool = entry.tool ?? '', text = entry.text ?? '', shell = isShell(tool)
  const state = entry.outcome === 'failed' ? 'failed' : entry.outcome === 'cancelled' ? 'stopped' : entry.outcome || !active ? 'done' : 'running'
  const words = stepWords(tool + ': ' + text, state === 'running', t), changes = (entry.changes ?? []).map(fileChange)
  const name = capital(spaced(tool.replace(/^(?:mcp__|kami[._])/, '').replaceAll('__', ' '))) || t('Tool')
  const fields = shell ? toolFields(text) : {}, command = [fields.command, fields.cmd].find(value => typeof value === 'string') as string | undefined ?? text
  return {
    icon: words?.icon ?? 'tools', title: shell && (!words || words.kind === 'tools') ? t('Command') : !words || words.kind === 'tools' ? name : words.text, state, changes,
    ...shell ? { command: terminalText(shellLine(command)) } : !changes.length && text ? { asked: readable(text) } : {},
    output: readable(entry.output ?? ''),
  }
}

export const previewLines = 12
/** The part of a long text that is shown first. What went wrong is at the end. */
export function preview<T>(lines: T[], end = false, most = previewLines) {
  // Two lines more are no reason for a button.
  return lines.length <= most + 2 ? { shown: lines, hidden: 0 } : { shown: end ? lines.slice(-most) : lines.slice(0, most), hidden: lines.length - most }
}

export type RecentStep = { icon: ActivityIcon; text: string; mono: boolean }
/** The last tools in a line each, with what they were about. */
export function recentSteps(steps: readonly string[] = [], t: Translate, most = 4): RecentStep[] {
  const lines = steps.filter(step => did(step).length).slice(-most * 5).map((step): RecentStep => {
    const [, tool = '', rest = ''] = /^(\S+?):(?:\s+([^]*))?$/.exec(step) ?? [], text = rest.trim()
    if (isShell(tool)) return { icon: 'tools', text: terminalText(shellLine(text)).split('\n').find(line => line.trim())?.trim() || t('Command'), mono: true }
    const words = stepWords(step, false, t)!, about = readable(text).split('\n')[0]
    return { icon: words.icon, text: words.kind === 'edits' && text && !/^[{[]/.test(text) ? words.text + ' · ' + fileName(about) : words.kind === 'web' && about && !/^[{[]/.test(text) ? words.text + ' · ' + about : words.text, mono: false }
  })
  // One after the other they often say the same, such as for each mail that was read.
  return lines.filter(({ text }, index) => text !== lines[index + 1]?.text).slice(-most)
}
