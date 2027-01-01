import { ChiefBit } from './Bit'
import { useChief } from './chief'
import type { BotState } from './bits'
import { fitOf } from './fit'
import { useLocale } from '../locale'
import './kamiCircle.css'

/** So much of the radius of the circle Kami fills. The rest is for floating. */
const fills = .9
/** Kami in a circle over the chat, as on the phone. The circle stands still and Kami floats in it. It opens what Kami did and may do. */
export function KamiCircle({ state, size = 64, shifts, onOpen }: { state?: BotState; size?: number; shifts?: boolean; onOpen?: () => void }) {
  const { t } = useLocale(), { look, called } = useChief(), fit = fitOf(look), scale = size / 2 * fills / fit.radius, middle = size / 2 - 48 * scale
  // The middle of a shape with its antenna is not the middle of the drawing, which is 96 wide and centred on 0, -7.
  const kami = <span className="kami-floats"><span style={{ left: middle - fit.x * scale, top: middle - (fit.y + 7) * scale }}><ChiefBit state={state} shifts={shifts} still={!state} size={96 * scale} /></span></span>
  const label = t('{name}: what it did and may do', { name: called })
  return onOpen ? <button type="button" className="kami-circle" style={{ width: size, height: size }} aria-haspopup="dialog" aria-label={label} title={label} onClick={onOpen}>{kami}</button>
    : <span className="kami-circle" style={{ width: size, height: size }} aria-hidden="true">{kami}</span>
}
