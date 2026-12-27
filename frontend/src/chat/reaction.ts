import { useRef } from 'react'

/** Whether a reaction came while its message was on the screen. One that was there before does not move. */
export function useLanding(emoji: string | undefined) {
  const first = useRef(emoji)
  return !!emoji && emoji !== first.current
}

/** Where the small copies of an emoji fly when it lands, as parts of the way: a fan, wider than it is high. */
export const sparks = [-160, -128, -100, -72, -44, -18].map((angle, index) => {
  const turn = angle * Math.PI / 180, reach = index % 2 ? 1 : .78
  return { x: Math.cos(turn) * reach, y: Math.sin(turn) * reach, size: index % 2 ? .62 : .46 }
})
