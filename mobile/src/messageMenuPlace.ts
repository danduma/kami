export const menuGap = 8

/** Where the two parts of the menu stand: the reactions over the message and the actions under it. A message that is too long
 *  for that has them inside the free part of the screen, and one at the lower end has both over it. */
export function menuPlace({ top, bottom, from, to, reactions, actions }: {
  /** The message. */ top: number; bottom: number; /** The free part of the screen. */ from: number; to: number
  /** How high the parts are. A message without reactions has 0. */ reactions: number; actions: number
}) {
  const above = reactions && reactions + menuGap, first = from + above
  const below = Math.max(bottom + menuGap, first)
  if (below + actions <= to) return { actions: below, reactions: Math.max(from, Math.min(top, below) - above) }
  const over = top - menuGap - actions
  if (over >= first) return { actions: over, reactions: over - above }
  const last = Math.max(first, to - actions)
  return { actions: last, reactions: Math.max(from, Math.min(top, last) - above) }
}
