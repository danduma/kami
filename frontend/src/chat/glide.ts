const fastest = 1600 // per second
export const calm = 7
/** How firmly the chat makes room for something new. Text that is still being written grows more calmly. */
export const brisk = 13

/** A length that follows another one: it starts and ends gently, and stays in motion while its goal moves on. */
export class Glide {
  at: number
  private speed = 0
  pull: number
  constructor(at: number, pull = calm) { this.at = at; this.pull = pull }

  jump(to: number) { this.at = to; this.speed = 0 }

  /** Moves on by `seconds`, and says whether there is still a way to go. */
  step(to: number, seconds: number) {
    const { pull } = this
    seconds = Math.min(seconds, 1 / 30) // A frame that came late must not show as a jump.
    const away = this.at - to, change = (this.speed + pull * away) * seconds, fade = Math.exp(-pull * seconds)
    const next = to + (away + change) * fade, most = fastest * seconds
    if (Math.abs(next - this.at) > most) { this.speed = Math.sign(next - this.at) * fastest; this.at += Math.sign(next - this.at) * most; return true }
    if ((next - to) * away <= 0) { this.jump(to); return false } // It never goes past its goal and back.
    this.at = next
    this.speed = (this.speed - pull * change) * fade
    if (Math.abs(this.at - to) >= .5 || Math.abs(this.speed) >= 8) return true
    this.jump(to)
    return false
  }
}

/** How something new comes, as a message does in WhatsApp: it grows from its corner to its full size, quickly at first and
 *  softly at the end, and the chat opens for it in step with that. Something tall takes longer, so that the chat does not jump. */
export class Pop {
  private time = 0
  /** Its size now, from 0 to 1. The room it takes in the chat is this part of its height. */
  get at() { return 1 - (1 - Math.min(1, this.time)) ** 3 }
  /** How much of it can be seen. It is solid before it has its full size. */
  get seen() { return solid(this.at) }
  step(height: number, seconds: number) {
    this.time += Math.min(seconds, 1 / 30) / Math.max(.2, Math.min(.5, height / 560))
    return this.time < 1
  }
}
export const solid = (at: number) => Math.max(0, Math.min(1, at * 1.5 - .3))

/** How much of a text `height` tall may show. The last line of one that is still arriving can change, so it waits below the edge. */
export function rollGoal(height: number, whole: boolean, line: number, at: number) {
  if (whole) return height
  const goal = height - line
  return Math.max(at, goal < line ? 0 : goal)
}
