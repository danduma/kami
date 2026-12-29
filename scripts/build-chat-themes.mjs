// Draws the chat themes that come with Kami into internal/themes/shipped. A pattern is a tile of thin lines on a clear
// ground, which the clients colour. A scene is a picture by day and one by night.
// Run: node scripts/build-chat-themes.mjs [theme...]   It needs cwebp, and node_modules of frontend and desktop.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'internal/themes/shipped'), temporary = path.join(root, 'work/tmp/themes')
const { chromium } = createRequire(path.join(root, 'desktop/package.json'))('playwright')

// The order is that of the list. The icons are Lucide's, by their names.
const patterns = {
  work: ['Work', '#4a78b5', 'briefcase-business calendar-days chart-column coffee paperclip pencil laptop lamp-desk clipboard-list mail presentation pen-tool folder glasses phone clipboard-pen building-complex handshake'],
  travel: ['Travel', '#2b93a0', 'plane map compass luggage tent-tree camera ticket-check tree-palm train-front sailboat globe mountain backpack binoculars map-pin anchor sun tickets-plane'],
  health: ['Health', '#4f9a6b', 'heart-pulse apple dumbbell droplets leaf moon-star footprints bike salad stethoscope activity bed-double sprout glass-water pill waves-horizontal carrot face-slightly-smiling'],
  home: ['Home', '#c07a45', 'house armchair lamp key-round sofa flower-2 hammer paint-roller cooking-pot door-open plug bath fence washing-machine lightbulb wrench package cat'],
  family: ['Family', '#d0697a', 'baby heart cake-slice gift toy-brick balloon ice-cream-cone puzzle rabbit house rocket cookie star umbrella images blocks bird face-slightly-smiling'],
  money: ['Money', '#7d8f3a', 'piggy-bank coins wallet receipt chart-line landmark credit-card banknote calculator hand-coins percent scale gem trending-up shopping-bag badge-euro vault tag'],
  food: ['Food', '#cf6a3c', 'pizza croissant soup cherry utensils-crossed chef-hat carrot fish wine egg-fried citrus sandwich grape cup-soda ice-cream-bowl wheat donut coffee'],
  learning: ['Learning', '#8a68c4', 'book-open graduation-cap lightbulb atom pencil-ruler microscope globe library languages flask-conical brain notebook-pen telescope backpack calculator sigma bookmark feather'],
  development: ['Development', '#5b6fc9', 'terminal braces git-branch bug cpu code-xml database cloud keyboard rocket server workflow puzzle binary package coffee monitor bot'],
  music: ['Music', '#b05aa8', 'eighth-notes headphones guitar disc-3 piano mic-vocal radio drum audio-lines speaker sixteenth-notes ticket cassette-tape bell star eighth-note volume-2 play'],
  garden: ['Garden', '#6a9a45', 'flower sprout leaf shovel trees bird bug sun cloud-rain tree-pine clover worm flower-2 snail cherry shrub droplets turtle'],
  celebration: ['Celebration', '#d1973a', 'party-popper cake gift sparkles balloon wine eighth-notes star crown candy cupcake heart disc-3 bell ticket gem camera sparkle'],
}
const tile = 460, icons = path.join(root, 'frontend/node_modules/lucide-react/dist/esm/icons')

function random(seed) { let a = [...seed].reduce((sum, c) => Math.imul(sum ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0; return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
async function icon(name) {
  const file = path.join(icons, name + '.mjs')
  const { __iconData } = fs.existsSync(file) ? await import(file) : {}
  if (!__iconData) throw Error('Lucide has no icon ' + name + ', or only as another name of one')
  return __iconData.node.map(([tag, { key, ...attributes }]) => '<' + tag + ' ' + Object.entries(attributes).map(([k, v]) => k + '="' + v + '"').join(' ') + '/>').join('')
}
const apart = (a, b) => { const x = Math.abs(a.x - b.x), y = Math.abs(a.y - b.y); return Math.hypot(Math.min(x, tile - x), Math.min(y, tile - y)) - a.r - b.r }

async function pattern(slug, names) {
  const next = random(slug), drawn = await Promise.all(names.split(' ').map(icon)), placed = []
  // The big ones first, then smaller things into what is left. The tile goes on at its other side.
  const put = (r, gap, make) => {
    let best
    for (let n = 0; n < 500; n++) {
      const spot = { x: next() * tile, y: next() * tile, r }, room = placed.length ? Math.min(...placed.map(other => apart(spot, other))) : tile
      if (room >= gap && (!best || room > best.room)) best = { ...spot, room }
    }
    if (best) placed.push({ ...best, make })
  }
  const order = [...drawn, ...drawn].map((body, at) => ({ body, size: at < drawn.length ? 40 + next() * 12 : 28 + next() * 6 }))
  for (const { body, size } of order) {
    const turn = -24 + next() * 48
    put(size * .6, 9, ({ x, y }) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${size / 24}) translate(-12 -12)" stroke-width="${1.75 * 24 / size}">${body}</g>`)
  }
  const little = [
    ({ x, y }) => `<circle cx="${x}" cy="${y}" r="3.4" stroke-width="1.6"/>`, ({ x, y }) => `<circle cx="${x}" cy="${y}" r="1.7" fill="#000" stroke="none"/>`,
    ({ x, y }) => `<path d="M${x - 4} ${y}h8M${x} ${y - 4}v8" stroke-width="1.6"/>`, ({ x, y }) => `<path d="M${x - 6} ${y}q3 -5 6 0t6 0" stroke-width="1.6"/>`,
  ]
  for (let n = 0; n < 70; n++) put(6, 6, little[n % little.length])
  const all = placed.map(item => item.make(item)).join('')
  const copies = [-tile, 0, tile].flatMap(x => [-tile, 0, tile].map(y => `<g transform="translate(${x} ${y})">${all}</g>`)).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${tile}" viewBox="0 0 ${tile} ${tile}" fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">${copies}</svg>`
}

// ---- Scenes: simple shapes in soft light. What matters lies in the middle, because a phone shows only that.
const side = 1600
const sky = (id, stops) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([at, colour]) => `<stop offset="${at}" stop-color="${colour}"/>`).join('')}</linearGradient>`
/** A ridge from the left to the right edge, through these heights. */
function ridge(heights, sharp) {
  const step = side / (heights.length - 1), points = heights.map((y, at) => [at * step, y])
  let d = `M0 ${side}L0 ${heights[0]}`
  for (let at = 1; at < points.length; at++) { const [x, y] = points[at], [fromX, fromY] = points[at - 1], half = step * (sharp ? .2 : .5); d += `C${fromX + half} ${fromY} ${x - half} ${y} ${x} ${y}` }
  return d + `L${side} ${side}Z`
}
const stars = (seed, count, below) => { const next = random(seed); return Array.from({ length: count }, () => { const y = next() * below; return `<circle cx="${next() * side}" cy="${y}" r="${1 + next() * 2.1}" fill="#fff" opacity="${(.25 + next() * .65) * (1 - y / below * .7)}"/>` }).join('') }
const glow = (id, colour, strength) => `<radialGradient id="${id}"><stop offset="0" stop-color="${colour}" stop-opacity="${strength}"/><stop offset="1" stop-color="${colour}" stop-opacity="0"/></radialGradient>`
const layers = (heights, colours, sharp) => heights.map((line, at) => `<path d="${ridge(line, sharp)}" fill="${colours[at]}"/>`).join('')
const scene = (defs, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}"><defs>${defs}</defs>${body}</svg>`

const hills = [[1010, 930, 990, 900, 960, 1010, 940], [1120, 1090, 1010, 1080, 1130, 1050, 1090], [1210, 1260, 1180, 1140, 1210, 1260, 1190], [1390, 1330, 1370, 1420, 1340, 1310, 1380]]
const peaks = [[1000, 900, 950, 800, 900, 730, 860, 790, 930, 860, 980], [1130, 1050, 1090, 980, 1060, 940, 1040, 1000, 1080, 1010, 1100], [1220, 1190, 1130, 1200, 1110, 1180, 1140, 1210, 1150, 1200, 1170], [1370, 1340, 1300, 1350, 1310, 1290, 1330, 1370, 1320, 1300, 1350]]
const dunes = [[1080, 990, 940, 1040, 1100, 1020], [1130, 1200, 1130, 1050, 1120, 1190], [1330, 1240, 1200, 1290, 1260, 1180], [1420, 1440, 1360, 1330, 1420, 1460]]
const water = (colours, light) => `<rect y="960" width="${side}" height="640" fill="url(#w)"/>` + [990, 1022, 1064, 1118, 1186, 1270, 1370, 1490].map((y, at) => { const w = 90 + at * 46; return `<path d="M${800 - w} ${y}q${w / 2} ${-5 - at} ${w} 0t${w} 0" fill="none" stroke="${light}" stroke-width="${3 + at * 1.1}" stroke-linecap="round" opacity="${.75 - at * .06}"/>` }).join('')
const scenes = {
  hills: ['Hills', '#5f9a72',
    scene(sky('s', [[0, '#cfe6ee'], [.55, '#eef3e4'], [1, '#f7efd9']]) + glow('g', '#fff6d8', .95), `<rect width="1600" height="1600" fill="url(#s)"/><circle cx="960" cy="640" r="420" fill="url(#g)"/><circle cx="960" cy="640" r="74" fill="#fffaf0"/>` + layers(hills, ['#c3dccb', '#a5cbb0', '#86b796', '#6aa27e'])),
    scene(sky('s', [[0, '#0d1a24'], [.6, '#16303a'], [1, '#1f4144']]) + glow('g', '#bfe3df', .28), `<rect width="1600" height="1600" fill="url(#s)"/>${stars('hills', 110, 900)}<circle cx="960" cy="560" r="330" fill="url(#g)"/><circle cx="960" cy="560" r="58" fill="#dcebe6"/>` + layers(hills, ['#1c3d40', '#173436', '#122a2c', '#0d2022']))],
  mountains: ['Mountains', '#6f7fb8',
    scene(sky('s', [[0, '#c9d8f2'], [.5, '#f0e4ec'], [1, '#fbeadf']]) + glow('g', '#fff', .9), `<rect width="1600" height="1600" fill="url(#s)"/><circle cx="640" cy="620" r="380" fill="url(#g)"/><circle cx="640" cy="620" r="66" fill="#fff"/>` + layers(peaks, ['#cdd0e6', '#aeb6d8', '#8f9ac6', '#7381b1'], true)),
    scene(sky('s', [[0, '#0c1024'], [.6, '#1d2244'], [1, '#33315c']]) + glow('g', '#c9ceff', .3), `<rect width="1600" height="1600" fill="url(#s)"/>${stars('mountains', 150, 860)}<circle cx="640" cy="480" r="300" fill="url(#g)"/><circle cx="640" cy="480" r="50" fill="#e6e7fb"/>` + layers(peaks, ['#2d3160', '#23274f', '#1a1d3e', '#12142d'], true))],
  dunes: ['Dunes', '#c98a55',
    scene(sky('s', [[0, '#f6dcc8'], [.5, '#fbeada'], [1, '#fdf3e4']]) + glow('g', '#fffdf5', .95), `<rect width="1600" height="1600" fill="url(#s)"/><circle cx="800" cy="700" r="430" fill="url(#g)"/><circle cx="800" cy="700" r="96" fill="#fffdf8"/>` + layers(dunes, ['#f3d6b6', '#ebc299', '#dfaa7c', '#cf9264'])),
    scene(sky('s', [[0, '#1b1224'], [.55, '#43243a'], [1, '#7a3f3c']]) + glow('g', '#ffb98a', .42), `<rect width="1600" height="1600" fill="url(#s)"/>${stars('dunes', 90, 640)}<circle cx="800" cy="930" r="470" fill="url(#g)"/><circle cx="800" cy="905" r="92" fill="#f3b48c"/>` + layers(dunes, ['#5b3038', '#472630', '#341c27', '#23131c']))],
  sea: ['Sea', '#3f8fb5',
    scene(sky('s', [[0, '#bfe0ef'], [.6, '#e9f3f1'], [1, '#fdf1de']]) + sky('w', [[0, '#a9d5de'], [.35, '#7fbfd0'], [1, '#4f9dba']]) + glow('g', '#fffbea', .95), `<rect width="1600" height="960" fill="url(#s)"/><circle cx="800" cy="830" r="430" fill="url(#g)"/><circle cx="800" cy="830" r="84" fill="#fffdf4"/>` + water([], '#ffffff')),
    scene(sky('s', [[0, '#071521'], [.7, '#113044'], [1, '#1d4a5c']]) + sky('w', [[0, '#174254'], [.4, '#0f2e3f'], [1, '#081a27']]) + glow('g', '#cfeaf2', .32), `<rect width="1600" height="960" fill="url(#s)"/>${stars('sea', 130, 820)}<circle cx="800" cy="600" r="330" fill="url(#g)"/><circle cx="800" cy="600" r="62" fill="#e2f0f3"/>` + water([], '#cfe6ee'))],
}

const chosen = process.argv.slice(2), wanted = slug => !chosen.length || chosen.includes(slug)
fs.mkdirSync(temporary, { recursive: true })
const folder = fs.mkdtempSync(path.join(temporary, 'draw-')), run = promisify(execFile), browser = await chromium.launch()
async function draw(svg, size, scale, slug, file, options) {
  const png = path.join(folder, slug + '-' + file + '.png'), page = await browser.newPage({ deviceScaleFactor: scale, viewport: { width: size, height: size } })
  await page.setContent('<style>body{margin:0}svg{display:block}</style>' + svg)
  await page.screenshot({ path: png, omitBackground: true })
  await page.close()
  await run('cwebp', ['-quiet', ...options, png, '-o', path.join(out, slug, file)])
}
const save = (slug, theme) => fs.writeFileSync(path.join(out, slug, 'theme.json'), JSON.stringify(theme, null, 2) + '\n')
const place = slug => [...Object.keys(patterns), ...Object.keys(scenes)].indexOf(slug) + 1
try {
  await Promise.all([...Object.entries(patterns).filter(([slug]) => wanted(slug)).map(async ([slug, [name, color, names]]) => {
    fs.mkdirSync(path.join(out, slug), { recursive: true })
    await draw(await pattern(slug, names), tile, 2, slug, 'pattern.webp', ['-q', '30', '-alpha_q', '60', '-m', '6'])
    save(slug, { name, color, picture: 'pattern.webp', fit: 'tile', place: place(slug) })
  }), ...Object.entries(scenes).filter(([slug]) => wanted(slug)).map(async ([slug, [name, color, light, dark]]) => {
    fs.mkdirSync(path.join(out, slug), { recursive: true })
    await Promise.all([['light.webp', light], ['dark.webp', dark]].map(([file, svg]) => draw(svg, side, 1, slug, file, ['-q', '96', '-m', '6'])))
    save(slug, { name, color, picture: 'light.webp', darkPicture: 'dark.webp', fit: 'cover', place: place(slug) })
  })])
} finally {
  await browser.close()
  fs.rmSync(folder, { recursive: true, force: true })
}
