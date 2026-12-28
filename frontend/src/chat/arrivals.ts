/** Something that stands in the chat. What is `bare` moves in by itself and leaves at once. `place` is the ID by which the phone's chat finds it. */
export type Arrival<Node> = { key: string; node: Node; bare?: boolean; place?: string }
export type Kept<Node> = Arrival<Node> & { gone?: boolean }

/** What is there now, and between it what has left but is still closing, each at the place it had. */
export function keepLeaving<Node>(before: readonly Kept<Node>[], now: readonly Arrival<Node>[]): Kept<Node>[] {
  const here = new Set(now.map(item => item.key)), list: Kept<Node>[] = now.map(item => ({ ...item, gone: false }))
  before.forEach((item, index) => {
    if (here.has(item.key) || item.bare) return
    const previous = before[index - 1]
    list.splice(previous ? list.findIndex(other => other.key === previous.key) + 1 : 0, 0, { ...item, gone: true })
  })
  return list
}
