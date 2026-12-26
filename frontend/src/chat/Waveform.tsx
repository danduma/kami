import { useEffect, useRef } from 'react'
import { follow, type VoiceLevels } from './voiceLevels'

const step = 5, thick = 2.5

/** The voice as it is recorded, moving to the left. */
export function Waveform({ levels, still = false }: { levels: VoiceLevels; still?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current, brush = element?.getContext('2d')
    if (!element || !brush) return
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    let shown = levels.total, before = performance.now(), frame = 0
    const draw = (now: number) => {
      shown = follow(shown, levels.total, (now - before) / 1000); before = now
      const { clientWidth: width, clientHeight: height } = element, scale = devicePixelRatio || 1
      if (element.width !== Math.round(width * scale) || element.height !== Math.round(height * scale)) { element.width = Math.round(width * scale); element.height = Math.round(height * scale) }
      brush.setTransform(scale, 0, 0, scale, 0, 0)
      brush.clearRect(0, 0, width, height)
      brush.lineWidth = thick; brush.lineCap = 'round'; brush.strokeStyle = getComputedStyle(element).color
      brush.beginPath()
      const newest = Math.floor(shown), moved = calm ? 0 : (shown - newest) * step
      for (let i = 0, x = width - thick - moved; x > thick; i++, x -= step) {
        const half = Math.max(0.1, levels.at(newest - 1 - i) * (height - thick) / 2)
        brush.moveTo(x, height / 2 - half); brush.lineTo(x, height / 2 + half)
      }
      brush.stroke()
      if (!still) frame = requestAnimationFrame(draw)
    }
    draw(before)
    return () => cancelAnimationFrame(frame)
  }, [levels, still])
  return <canvas ref={canvas} className={still ? 'waveform still' : 'waveform'} aria-hidden="true" />
}
