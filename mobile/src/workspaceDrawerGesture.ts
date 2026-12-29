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

/** How much further than up or down a swipe must go sideways. The list under it uses the same, in modules/side-swipe. */
const lean = .8
type Move = { dx: number; dy: number; numberActiveTouches: number }
/** Which way a finger goes, once that is clear. A scroll or a second finger is no swipe. */
function swipeOf({ dx, dy, numberActiveTouches }: Move): 'left' | 'right' | 'none' | undefined {
  if (numberActiveTouches !== 1 || Math.abs(dy) > 12 && Math.abs(dx) <= Math.abs(dy) * lean) return 'none'
  if (Math.abs(dx) <= 10 || Math.abs(dx) <= Math.abs(dy) * lean) return undefined
  return dx < 0 ? 'left' : 'right'
}

/** Takes a swipe that goes the wanted way. One that went another way first is not taken later. */
function capture(intent: { blocked: boolean }, wanted: 'left' | 'right', move: Move) {
  if (intent.blocked) return false
  const swipe = swipeOf(move)
  if (swipe && swipe !== wanted) intent.blocked = true
  return swipe === wanted
}

export function captureDrawerGesture(intent: DrawerGesture, move: Move) {
  return capture(intent, intent.direction === 'open' ? 'right' : 'left', move)
}

/** A left swipe on a message answers it. The right one stays with the list of chats. */
export const captureReplyGesture = (intent: { blocked: boolean }, move: Move) => capture(intent, 'left', move)

/** How far a message must be pulled to be answered, and the furthest that it goes. */
export const replyPull = 56, replyLimit = 80
/** The place of a message under a finger: with it up to the pull that answers, and slower after that. */
export function replyOffset(dx: number) {
  const pulled = Math.max(0, -dx)
  return -Math.min(replyLimit, pulled <= replyPull ? pulled : replyPull + (pulled - replyPull) / 4)
}
/** Only where the finger ends counts, so pulling back cancels. */
export const repliesAt = (dx: number) => dx <= -replyPull
