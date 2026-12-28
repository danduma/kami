/** What a message is about, besides its own words. It goes out as the first lines of the text, so Kami reads it like the owner
 *  does, and the chat shows those lines as a small label. */
export type About =
  | { kind: 'document'; name: string; path?: string; /** The selected passage. */ quote?: string }
  | { kind: 'window'; app: string; title?: string }

const longest = 4000
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const quoted = (text: string) => text.slice(0, longest).trim().split('\n').map(line => ('> ' + line).trimEnd()).join('\n')

/** The words that stand before those of the owner. */
export function aboutText(about: About) {
  if (about.kind === 'window') return 'While I am in ' + oneLine(about.app) + (about.title ? ' (' + oneLine(about.title) + ')' : '') + ':\n\n'
  const where = '“' + oneLine(about.name) + '”' + (about.path ? ' (' + oneLine(about.path) + ')' : '')
  return about.quote?.trim() ? 'About this part of ' + where + ':\n' + quoted(about.quote) + '\n\n' : 'About ' + where + ':\n\n'
}
export const withAbout = (text: string, about?: About) => about ? aboutText(about) + text : text

const document = /^About (this part of )?“([^”\n]+)”(?: \(([^\n]*)\))?:\n/, window = /^While I am in ([^\n(]+?)(?: \(([^\n]*)\))?:\n\n/
/** Takes such lines off a message that was sent. */
export function readAbout(text: string): { about?: About; text: string } {
  const place = window.exec(text)
  if (place) return { about: { kind: 'window', app: place[1], ...(place[2] && { title: place[2] }) }, text: text.slice(place[0].length) }
  const found = document.exec(text)
  if (!found) return { text }
  const [head, part, name, path] = found, rest = text.slice(head.length), about: About = { kind: 'document', name, ...(path && { path }) }
  if (!part) return rest.startsWith('\n') ? { about, text: rest.slice(1) } : { text }
  const quote = /^(?:>[^\n]*\n)+\n/.exec(rest)
  if (!quote) return { text }
  return { about: { ...about, kind: 'document', quote: quote[0].trimEnd().split('\n').map(line => line.replace(/^> ?/, '')).join('\n') }, text: rest.slice(quote[0].length) }
}
