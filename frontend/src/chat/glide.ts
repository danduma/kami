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

/** How much of a text `height` tall may show. The last line of one that is still arriving can change, so it waits below the edge. */
export function rollGoal(height: number, whole: boolean, line: number, at: number) {
  if (whole) return height
  const goal = height - line
  return Math.max(at, goal < line ? 0 : goal)
}
