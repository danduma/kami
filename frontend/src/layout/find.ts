export type Findable = { title: string; /** Other words to find it by. */ also?: string }

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
/** The entries that have every word of the search, the best first. Without words all of them, as they came. */
export function find<Row extends Findable>(rows: Row[], search: string, most = 40): Row[] {
  const words = plain(search).split(/\s+/).filter(Boolean)
  if (!words.length) return rows.slice(0, most)
  const scored: { row: Row; score: number }[] = []
  for (const row of rows) {
    const title = plain(row.title), all = title + ' ' + plain(row.also ?? '')
    if (!words.every(word => all.includes(word))) continue
    const starts = title.startsWith(words.join(' ')) ? 0 : words.every(word => (' ' + title).includes(' ' + word)) ? 1 : words.every(word => title.includes(word)) ? 2 : 3
    scored.push({ row, score: starts })
  }
  return scored.sort((a, b) => a.score - b.score).slice(0, most).map(({ row }) => row)
}
