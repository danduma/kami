export const drawerEdgeWidth = 24

type Direction = 'open' | 'close'
/** Where a swipe that opens the drawer may start. */
export type DrawerReach = 'anywhere' | 'edge' | 'nowhere'
export type DrawerGesture = { direction: Direction | null; blocked: boolean }

// Choose the owner at touch-down, before a carousel or WebView starts scrolling.
export function beginDrawerGesture(x: number, offset: number, enabled: boolean, touches: number, reach: DrawerReach): DrawerGesture {
  const direction = !enabled || touches !== 1 ? null
    : offset > 0 ? x >= offset ? 'close' : null
    : x >= 0 && (reach === 'anywhere' || reach === 'edge' && x <= drawerEdgeWidth) ? 'open' : null
  return { direction, blocked: direction === null }
}

/** Leaves a swipe to the content under it, except from the edge of the screen. */
export function keepContentGesture(intent: DrawerGesture, x: number) {
  if (intent.direction === 'open' && x > drawerEdgeWidth) intent.blocked = true
}

export function captureDrawerGesture(intent: DrawerGesture, gesture: { dx: number; dy: number; numberActiveTouches: number }) {
  if (intent.blocked) return false
  const { dx, dy, numberActiveTouches } = gesture
  if (numberActiveTouches !== 1 || Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)) {
    intent.blocked = true
    return false
  }
  if (Math.abs(dx) <= 12 || Math.abs(dx) <= Math.abs(dy) * 1.5) return false
  if (intent.direction === 'open' ? dx < 0 : dx > 0) {
    intent.blocked = true
    return false
  }
  return true
}
