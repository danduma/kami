export const barSeconds = 0.064
const kept = 400, silence = -56, loud = -16

/** How loud the recording is over time, taken from the very samples that are sent away. */
export class VoiceLevels {
  /** From 0 to 1, the newest last. */
  readonly bars: number[] = []
  /** Also counts the bars that are no longer kept. */
  total = 0
  private power = 0
  private count = 0
  push(samples: Float32Array, rate: number) {
    const size = Math.round(rate * barSeconds)
    for (const sample of samples) {
      this.power += sample * sample
      if (++this.count < size) continue
      const decibels = 10 * Math.log10(this.power / size + 1e-10)
      this.bars.push(Math.max(0, Math.min(1, (decibels - silence) / (loud - silence))))
      this.total++; this.power = 0; this.count = 0
    }
    if (this.bars.length > kept) this.bars.splice(0, this.bars.length - kept)
  }
  /** The bar that was number `index` in the recording. Before it began there was silence. */
  at(index: number) { return this.bars[index - this.total + this.bars.length] ?? 0 }
}

/** Sound arrives in lumps. This moves the picture evenly, and faster while it is behind. */
export function follow(shown: number, total: number, seconds: number) {
  const behind = total - shown
  return Math.min(total, shown + seconds / barSeconds * (1 + Math.max(0, behind - 3)))
}
