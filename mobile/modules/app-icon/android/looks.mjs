// Draws an app icon for every shape of Kami in every colour, from the drawings in bits.ts.
// Android shows only icons that were built into the app, each on a launcher entry of its own.
// Gradle runs this during a build: node looks.mjs <res folder> <AndroidManifest.xml>
import fs from 'node:fs'
import path from 'node:path'
import { BODIES, COLOURS, sample } from '../../../../frontend/src/bots/bits.ts'
import { CHIEF } from '../../../../frontend/src/bots/looks.ts'

// The resting pose, upright. This id is one whose bot looks straight ahead at that moment.
const ID = 'upright'
// Of the 108 units of an icon, launchers show a circle of radius 36. The drawing stays inside this one.
const RADIUS = 33
// Every icon has the plain antenna. The names stay as they are: a home screen loses an icon whose entry is gone.
export const lookName = ({ body, colour }) => `${body}_${colour}_dot`

const round = value => Math.round(value * 1000) / 1000
function place(transform = '') {
  const read = (name, fallback) => transform.match(new RegExp(name + '\\(([^)]*)\\)'))?.[1].split(' ').map(Number) ?? fallback
  const [x, y] = read('translate', [0, 0]), [turn] = read('rotate', [0]), [sx, sy] = read('scale', [1, 1])
  return { x, y, turn, sx, sy }
}

/** Points on the edge of a path that has only absolute M, L, Q and C commands. */
function edge({ d, transform, width = 0 }, grow) {
  const { x, y, turn, sx, sy } = place(transform), angle = turn * Math.PI / 180, points = []
  for (const [, , numbers] of d.matchAll(/([MLQC])([^MLQCZ]*)/g)) {
    const [px, py] = numbers.trim().split(/[ ,]+/).map(Number).slice(-2).map((value, i) => value * [sx, sy][i])
    const at = [x + px * Math.cos(angle) - py * Math.sin(angle), y + px * Math.sin(angle) + py * Math.cos(angle)]
    // Half of a stroke lies outside its path.
    const half = grow ? width * sx / 2 : 0
    for (const [dx, dy] of half ? [[half, 0], [-half, 0], [0, half], [0, -half]] : [[0, 0]]) points.push([at[0] + dx, at[1] + dy])
  }
  return points
}
/** The smallest circle around the points, by steps towards the farthest one. */
function around(points) {
  let [x, y] = points[0], far = 0
  for (let step = 1; step <= 4000; step++) {
    let most = -1, to = points[0]
    for (const point of points) { const away = (point[0] - x) ** 2 + (point[1] - y) ** 2; if (away > most) { most = away; to = point } }
    far = Math.sqrt(most)
    x += (to[0] - x) / (step + 1); y += (to[1] - y) / (step + 1)
  }
  return { x, y, radius: far }
}

const paths = new Map()
/** Paths that many icons share are kept once, as text resources. */
function shared(d) {
  if (!paths.has(d)) paths.set(d, 'kami_path_' + paths.size)
  return '@string/' + paths.get(d)
}
function group({ transform }, inner) {
  const { x, y, turn, sx, sy } = place(transform)
  return `<group android:translateX="${x}" android:translateY="${y}" android:rotation="${turn}" android:scaleX="${sx}" android:scaleY="${sy}">${inner}</group>`
}
const drawn = (layer, colour) => group(layer, `<path android:pathData="${shared(layer.d)}"` +
  (layer.fill && layer.fill !== 'none' ? ` android:fillColor="${colour(layer.fill)}"` : '') +
  (layer.stroke && layer.stroke !== 'none' ? ` android:strokeColor="${colour(layer.stroke)}" android:strokeWidth="${layer.width}" android:strokeLineCap="round"` : '') + '/>')
const vector = ({ x, y, scale }, inner) => `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">` +
  `<group android:translateX="${round(54 - x * scale)}" android:translateY="${round(54 - y * scale)}" android:scaleX="${round(scale)}" android:scaleY="${round(scale)}">${inner}</group></vector>`

export function icons() {
  const files = new Map(), looks = []
  for (const body of Object.keys(BODIES)) {
    let fit
    for (const colour of Object.keys(COLOURS)) {
      const drawing = sample({ id: ID, body, bit: 'dot', verb: 'sort', colour }, 0, { state: 'idle', since: 0 }, { still: true })
      const layers = drawing.layers.filter(layer => layer.d)
      const [shade, , , white, pupil, shine] = layers, arm = layers.slice(-2)
      if (place(shade.transform).turn !== 0) throw Error('The bot of an icon has to look straight ahead. Choose another ID.')
      if (!fit) {
        const { x, y, radius } = around([...edge(shade), ...arm.flatMap(layer => edge(layer, true))])
        fit = { x, y, scale: RADIUS / radius }
        // Launchers with tinted icons use only what is opaque: the white of the eye and its shine are holes.
        files.set(`drawable/kami_tinted_${body}.xml`, vector(fit,
          group(shade, `<path android:fillColor="#000" android:fillType="evenOdd" android:pathData="${shade.d + white.d + pupil.d + shine.d}"/>`) + arm.map(layer => drawn(layer, () => '#000')).join('')))
      }
      const look = lookName({ body, colour })
      looks.push(look)
      files.set(`drawable-anydpi-v26/kami_look_${look}.xml`, `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@android:color/white"/><foreground>` +
        vector(fit, layers.map(layer => drawn(layer, fill => fill === 'bit' ? drawing.bit : fill)).join('')).replace(/ xmlns:android="[^"]*"/, '') +
        `</foreground><monochrome android:drawable="@drawable/kami_tinted_${body}"/></adaptive-icon>`)
    }
  }
  files.set('values/kami_paths.xml', `<resources>${[...paths].map(([d, name]) => `<string name="${name}" translatable="false">${d}</string>`).join('')}</resources>`)
  return { files, looks }
}

export function manifest(looks) {
  const entry = look => `<activity-alias android:name="com.kami.look.${look}" android:targetActivity="com.kami.mobile.KamiActivity" android:enabled="false" android:exported="true" android:icon="@drawable/kami_look_${look}" android:roundIcon="@drawable/kami_look_${look}">` +
    '<intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity-alias>'
  return `<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application>
<receiver android:name="com.kami.icon.UpdateReceiver" android:exported="false"><intent-filter><action android:name="android.intent.action.MY_PACKAGE_REPLACED"/></intent-filter></receiver>
${looks.map(entry).join('\n')}
</application></manifest>
`
}

if (process.argv[1] === import.meta.filename) {
  const [, , res, target] = process.argv, { files, looks } = icons()
  fs.rmSync(res, { recursive: true, force: true })
  for (const [name, text] of files) {
    const file = path.join(res, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  // The default look has the launcher entry that every installed app already has.
  fs.writeFileSync(target, manifest(looks.filter(look => look !== lookName(CHIEF))))
}
