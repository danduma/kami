const fastest = 1600 // per second
export const calm = 7
/** How firmly the chat makes room for something new. */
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

/** A length that follows another one like a spring: it sets off at once, goes a little too far, and settles. However far the way is,
 *  it is never more than a few pixels too far. */
export class Spring {
  at: number
  private speed = 0
  private to: number
  private damping = 1
  constructor(at: number) { this.at = this.to = at }

  jump(to: number) { this.at = this.to = to; this.speed = 0 }

  /** Moves on by `seconds`, and says whether there is still a way to go. */
  step(to: number, seconds: number) {
    if (to !== this.to) {
      this.to = to
      const beyond = Math.log(Math.min(.09, 5 / Math.max(1, Math.abs(to - this.at))))
      this.damping = -beyond / Math.hypot(Math.PI, beyond)
    }
    seconds = Math.min(seconds, 1 / 30) // A frame that came late must not show as a jump.
    const away = this.at - to, pull = 16 - 6 * Math.min(1, Math.abs(away) / 500), { damping, speed } = this // A long way takes longer.
    const swing = pull * Math.sqrt(1 - damping * damping), fade = Math.exp(-damping * pull * seconds), cos = Math.cos(swing * seconds), sin = Math.sin(swing * seconds) / swing
    const next = fade * (away * cos + (speed + damping * pull * away) * sin)
    this.speed = Math.max(-fastest, Math.min(fastest, fade * (speed * cos - (damping * pull * speed + pull * pull * away) * sin)))
    this.at += Math.max(-fastest * seconds, Math.min(fastest * seconds, to + next - this.at))
    if (Math.abs(this.at - to) >= .3 || Math.abs(this.speed) >= 6) return true
    this.jump(to)
    return false
  }
}

/** How something new comes, as a message does in WhatsApp: it grows from its corner, quickly at first, a little beyond its full
 *  size and back, and the chat opens for it in one movement. Something tall takes longer, so that the chat does not jump. */
export class Pop {
  private time = 0
  private bounce = 0
  /** Its size now, from 0 a little beyond 1 and back to 1. The room it takes in the chat is this part of its height. */
  get at() { const left = Math.min(1, this.time) - 1; return 1 + (1 + this.bounce) * left ** 3 + this.bounce * left ** 2 }
  /** How much of it can be seen. It is solid before it has its full size. */
  get seen() { return solid(this.at) }
  step(height: number, seconds: number) {
    this.bounce = 1.25 * Math.min(1, Math.sqrt(110 / Math.max(1, height)))
    this.time += Math.min(seconds, 1 / 30) / Math.max(.3, Math.min(.6, height / 420))
    return this.time < 1
  }
}
export const solid = (at: number) => Math.max(0, Math.min(1, at * 1.5 - .3))

/** Where a line of a text ends. A table or a block of code is one piece. */
export type Line = { bottom: number; piece?: boolean }

/** How far down a text of this `height` may show: always to the end of a line, never through one. The last line of a text that
 *  is still arriving can change, so it waits. It never waits in a bubble that `stands`, which would be empty without it. */
export function shownTo(lines: readonly Line[], height: number, whole: boolean, shown: number, stands = false) {
  if (whole) return Math.max(height, 0)
  const last = lines.at(-1), to = Math.max(Math.min(shown, height), (last?.piece ? last : lines.at(-2))?.bottom ?? 0)
  return to || !stands ? to : lines[0]?.bottom ?? Math.max(height, 0)
}

/** The lines that are coming in. Each one waits until there is room for the whole of it, and is then there softly. */
export class Unveiling {
  /** The lines down to here have been let in. */
  shown: number
  lines: { top: number; bottom: number; seen: number }[] = []
  constructor(shown: number) { this.shown = shown }

  jump(to: number) { this.shown = to; this.lines = [] }
  open(to: number, lines: readonly Line[]) {
    if (to < this.shown) this.jump(to)
    for (const bottom of [...lines.map(line => line.bottom).filter(bottom => bottom > this.shown + 2 && bottom < to - 2), to]) {
      if (bottom <= this.shown) continue
      this.lines = [...this.lines, { top: this.shown, bottom, seen: 0 }]; this.shown = bottom
    }
  }
  /** Where the last line ends of which something shows. What is below it must not be drawn. */
  get drawn() { return this.lines.filter(line => line.seen).at(-1)?.bottom ?? this.lines[0]?.top ?? this.shown }
  /** `room` is how far the bubble is open. Says whether a line is still coming. */
  step(room: number, seconds: number) {
    for (const line of this.lines) if (line.seen || room >= line.bottom - 3) line.seen = Math.min(1, line.seen + Math.min(seconds, 1 / 30) / unveils)
    if (this.lines.some(line => line.seen === 1)) this.lines = this.lines.filter(line => line.seen < 1)
    return this.lines.length > 0
  }
}
/** Seconds in which a line comes in. */
export const unveils = .22
