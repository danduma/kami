/** How the owner arranged the list: topics by slug, and chats by the topic they are in, with '' for the side chats. */
export type Order = { topics?: string[]; chats?: Record<string, string[]> }

/** Rows as the owner arranged them. `news` tells whether a row came after all of the arranged ones, and so stands above them.
 *  Other rows without a place come last, in the order they have. */
export function arranged<T>(rows: T[], ids: string[] | undefined, id: (row: T) => string, news: (row: T, known: T[]) => boolean = () => false): T[] {
  if (!ids?.length) return rows
  const places = new Map(ids.map((key, at) => [key, at])), known = rows.filter(row => places.has(id(row)))
  const place = (row: T) => places.get(id(row)) ?? (known.length && news(row, known) ? -1 : Infinity)
  return rows.map(row => ({ row, at: place(row) })).sort((a, b) => a.at === b.at ? 0 : a.at - b.at).map(({ row }) => row)
}

/** `ids` with one of them right after another, or first without one. */
export function placedAfter(ids: string[], id: string, after?: string) {
  const rest = ids.filter(other => other !== id)
  rest.splice(after === undefined ? 0 : rest.indexOf(after) + 1, 0, id)
  return rest
}

/** One thing in the list while something is dragged: a topic, the lasting chat at the top of an open one, a chat, the title of the side chats, or something else between them. */
export type Line = { kind: 'topic' | 'own' | 'chat' | 'side' | 'other'; /** The slug of a topic, or the ID of a chat. */ id: string; top: number; height: number }

/** Where the line `from` stands in the list once it was dragged `by`. It passes another one when it covers half of it.
 *  A chat that is pulled up onto a topic goes into that one, and passes it only near its upper edge. */
export function dragTo(lines: Line[], from: number, by: number) {
  const top = lines[from].top + by, bottom = top + lines[from].height
  const middle = (line: Line) => line.top + line.height / 2
  const chat = lines[from].kind === 'chat', upTo = (line: Line) => chat && line.kind === 'topic' ? line.top + line.height / 4 - lines[from].height / 2 : middle(line)
  const above = lines.filter((line, at) => at < from && top < upTo(line)).length, below = lines.filter((line, at) => at > from && bottom > middle(line)).length
  const to = above ? from - above : from + below
  if (!chat) return to
  // A chat always stands under a title, and below the lasting chat of a topic.
  const next = lines[to < from ? Math.max(1, to) : to + 1]
  return Math.max(1, to) + Number(next?.kind === 'own')
}
/** How far the line `at` makes way for the dragged one. */
export const wayFor = (lines: Line[], from: number, to: number, at: number) =>
  at > from && at <= to ? -lines[from].height : at < from && at >= to ? lines[from].height : 0
/** How far the dragged line is from its new place when it is let go. */
export const restOf = (lines: Line[], from: number, to: number) =>
  to > from ? lines[to].top + lines[to].height - lines[from].height - lines[from].top : lines[to].top - lines[from].top

/** What a chat belongs to at the place `to`, and the chat right above it there. */
export function landing(lines: Line[], from: number, to: number) {
  let topic = '', after: string | undefined
  for (const line of lines.filter((_, at) => at !== from).slice(0, to)) {
    if (line.kind === 'topic') { topic = line.id; after = undefined }
    else if (line.kind === 'side') { topic = ''; after = undefined }
    else if (line.kind === 'chat') after = line.id
  }
  return { topic, after }
}
