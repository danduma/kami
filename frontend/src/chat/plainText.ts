import { splitReplies } from './replies.ts'

const tableRule = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
const row = (line: string) => line.replace(/\\\|/g, '\0').split('|').map(cell => cell.trim().replace(/\0/g, '|')).filter(Boolean).join(' · ')

/** Writes each row of a table as a line with dots between its cells. */
function plainTables(text: string) {
  const lines = text.split('\n'), out: string[] = []
  for (let at = 0; at < lines.length; at++) {
    if (!lines[at].includes('|') || !lines[at + 1]?.includes('|') || !tableRule.test(lines[at + 1])) { out.push(lines[at]); continue }
    out.push(row(lines[at]))
    for (at++; lines[at + 1]?.includes('|'); at++) out.push(row(lines[at + 1]))
  }
  return out.join('\n')
}

/** Drops the marks of Markdown, for places that show plain text. `plainText` in internal/board/plain.go does the same for notices. */
export function plainText(markdown: string) {
  return plainTables(markdown.replace(/\r\n/g, '\n'))
    .replace(/^[ \t]*(```|~~~).*\n?/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, '$1').replace(/<br\s*\/?>/gi, '\n')
    .replace(/^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|={3,}[ \t]*)$/gm, '')
    .replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, '').replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^([ \t]*)[-*+][ \t]+(?:\[[ xX]\][ \t]+)?/gm, '$1• ')
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/\b__(.+?)__\b/g, '$1').replace(/~~(.+?)~~/g, '$1').replace(/`([^`\n]+)`/g, '$1')
    .replace(/(^|[^\w*\\])\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, '$1$2').replace(/\b_([^\s_](?:[^_\n]*[^\s_])?)_\b/g, '$1')
    .replace(/\\([\\*_`~#|>[\]()!+.-])/g, '$1').replace(/\n\s*\n/g, '\n').trim()
}

/** What a voice reads: no code blocks, addresses or marks. */
export function spokenText(markdown: string) {
  const prose = splitReplies(markdown).text.replace(/```[\s\S]*?(```|$)/g, '\n')
  return plainText(prose).replace(/https?:\/\/\S+/g, '').replace(/[*_`•#>|]/g, ' ').replace(/[ \t]+/g, ' ').trim()
}
