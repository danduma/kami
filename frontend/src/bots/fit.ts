// How much room a bot takes, so that a circle can be filled with it: the app icon, and Kami over the chat.
import { sample, type Layer, type Look } from './bits.ts'

type Point = [number, number]
/** The numbers of a layer's transform, which is always made of these three. */
export function place(transform = '') {
  const read = (name: string, fallback: number[]) => transform.match(new RegExp(name + '\\(([^)]*)\\)'))?.[1].split(' ').map(Number) ?? fallback
  const [x, y] = read('translate', [0, 0]), [turn] = read('rotate', [0]), [sx, sy] = read('scale', [1, 1])
  return { x, y, turn, sx, sy }
}
/** Points on the edge of a path that has only absolute M, L, Q and C commands. */
function edge({ d, transform, width = 0 }: Layer, stroked = false): Point[] {
  const { x, y, turn, sx, sy } = place(transform), angle = turn * Math.PI / 180
  // Half of a stroke lies outside its path.
  const half = stroked ? width * sx / 2 : 0
  return [...d.matchAll(/[MLQC]([^MLQCZ]*)/g)].flatMap(([, numbers]): Point[] => {
    const [px, py] = numbers.trim().split(/[ ,]+/).map(Number).slice(-2), across = px * sx, down = py * sy
    const at = [x + across * Math.cos(angle) - down * Math.sin(angle), y + across * Math.sin(angle) + down * Math.cos(angle)]
    return (half ? [[half, 0], [-half, 0], [0, half], [0, -half]] : [[0, 0]]).map(([dx, dy]) => [at[0] + dx, at[1] + dy])
  })
}
/** The smallest circle around the points, by steps towards the farthest one. */
function around(points: Point[]) {
  let [x, y] = points[0], far = 0
  for (let step = 1; step <= 1000; step++) {
    let most = -1, to = points[0]
    for (const point of points) { const away = (point[0] - x) ** 2 + (point[1] - y) ** 2; if (away > most) { most = away; to = point } }
    far = Math.sqrt(most)
    x += (to[0] - x) / (step + 1); y += (to[1] - y) / (step + 1)
  }
  return { x, y, radius: far }
}

/** An id whose bot looks straight ahead in its resting pose. */
export const AHEAD = 'upright'
const fits = new Map<string, ReturnType<typeof around>>()
/** The smallest circle around a bot at rest, with its antenna, in the units of its drawing. */
export function fitOf({ body, bit }: Pick<Look, 'body' | 'bit'>) {
  const key = body + '.' + bit
  let fit = fits.get(key)
  if (!fit) {
    const layers = sample({ id: AHEAD, body, bit, verb: 'sort', colour: 'amethyst' }, 0, { state: 'idle', since: 0 }, { still: true }).layers.filter(layer => layer.d)
    fits.set(key, fit = around([...edge(layers[0]), ...layers.slice(-2).flatMap(layer => edge(layer, true))]))
  }
  return fit
}
