import { requireOptionalNativeModule } from 'expo-modules-core'
import { processColor } from 'react-native'

type LastView = { lift(): Promise<void>; keep(on: boolean): void; ground(color: number, theme: 'system' | 'light' | 'dark'): Promise<void> }
/** The picture of what the app showed when it was left, over the app until its page stands again. Only Android needs it: an iPhone does this by itself. */
const native = requireOptionalNativeModule<LastView>('KamiLastView') ?? undefined

const holds = new Set<object>()
let ready = false
function look() { if (ready && !holds.size) void native?.lift().catch(() => {}) }
/** The picture stays until this part of the page is drawn too, but not for long. */
export function holdLastView(longest = 1500) {
  if (!native || ready && !holds.size) return () => {}
  const hold = {}, release = () => { clearTimeout(timer); if (holds.delete(hold)) look() }, timer = setTimeout(release, longest)
  holds.add(hold)
  return release
}
/** The page stands. */
export function liftLastView() { ready = true; look() }
/** Whether the next start may show what is on the screen now. */
export function keepLastView(on: boolean) { try { native?.keep(on) } catch { /* The next start is a plain one. */ } }
/** `color` is what stands behind the pages. */
export function groundLastView(color: string, theme: 'system' | 'light' | 'dark') {
  const paint = processColor(color)
  if (typeof paint === 'number') void native?.ground(paint | 0, theme).catch(() => {})
}
