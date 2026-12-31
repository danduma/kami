import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import './effortSlider.css'

export type EffortStop = { value: string; label: string }

/** The effort as a slider on one row, each level named under its stop. A drag chooses when it ends, and `onMove` hears where it is until then. */
export function EffortSlider({ label, value, options, disabled, onMove, onChange }: { label: string; value: string; options: EffortStop[]; disabled?: boolean; onMove?: (value?: string) => void; onChange: (value: string) => void }) {
  const field = useId(), area = useRef<HTMLDivElement>(null)
  const [moving, setMoving] = useState<number>()
  const count = options.length, chosen = Math.max(0, options.findIndex(option => option.value === value)), shown = moving ?? chosen
  if (!count) return null
  function move(index?: number) { if (index === moving) return; setMoving(index); onMove?.(index === undefined ? undefined : options[index].value) }
  const within = (index: number) => Math.max(0, Math.min(count - 1, index))
  const center = (index: number) => (index + 0.5) / count * 100 + '%'
  function choose(index: number) {
    const next = options[within(index)]
    if (!disabled && next.value !== value) onChange(next.value)
  }
  function stopAt(event: PointerEvent) {
    const box = area.current!.getBoundingClientRect()
    return within(Math.floor((event.clientX - box.left) / box.width * count))
  }
  function key(event: KeyboardEvent) {
    const by = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as Record<string, number>)[event.key]
    const to = by ? chosen + by : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : undefined
    if (to === undefined) return
    event.preventDefault()
    choose(to)
  }
  function end(event: PointerEvent) {
    if (moving === undefined) return
    move(undefined)
    if (event.type === 'pointerup') choose(moving)
  }
  return <div className="effort-slider" style={{ '--stops': count } as CSSProperties}>
    <span id={field} className="effort-slider-label">{label}</span>
    <div ref={area} className="effort-slider-area" role="slider" tabIndex={disabled ? -1 : 0} aria-labelledby={field} aria-disabled={disabled || undefined}
      aria-valuemin={0} aria-valuemax={count - 1} aria-valuenow={chosen} aria-valuetext={options[chosen]?.label}
      onKeyDown={key} onPointerDown={event => {
        if (disabled || event.button !== 0) return
        event.preventDefault()
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        move(stopAt(event))
      }} onPointerMove={event => { if (moving !== undefined) move(stopAt(event)) }} onPointerUp={end} onPointerCancel={end}>
      <div className="effort-slider-track" aria-hidden="true">
        <span className="effort-slider-rail" style={{ left: center(0), right: center(0) }} />
        <span className="effort-slider-fill" style={{ left: center(0), width: shown / count * 100 + '%' }} />
        {options.map((option, index) => <span key={option.value} className="effort-slider-stop" data-on={index <= shown || undefined} style={{ left: center(index) }} />)}
        <span className="effort-slider-thumb" data-moving={moving !== undefined || undefined} style={{ left: center(shown) }} />
      </div>
      <div className="effort-slider-names" aria-hidden="true">
        {options.map((option, index) => <span key={option.value} data-on={index === shown || undefined}>{option.label}</span>)}
      </div>
    </div>
  </div>
}
