// Puts the files of the mini apps that come with Kami into the phone app: node scripts/ready-apps.cjs
// Each file has its hash as its name. The app takes a file from here where a Host asks for the same content, and
// downloads all else, so older or newer files here do no harm.
const { execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../..'), native = path.join(root, 'mobile/modules/app-view')
// A folder with a dot does not count as native code (native-parts.cjs).
const places = { android: path.join(native, 'android/.ready/ready-apps'), ios: path.join(native, 'ios/.ready') }

function addReadyApps(platforms = Object.keys(places)) {
  for (const platform of platforms) { fs.rmSync(places[platform], { recursive: true, force: true }); fs.mkdirSync(places[platform], { recursive: true }) }
  if (!fs.existsSync(path.join(root, 'build/apps/node_modules/maplibre-gl'))) {
    console.warn('The mini apps are left out, and each phone downloads them when they are first opened. To put them in, run: npm --prefix build/apps ci')
    return 0
  }
  fs.mkdirSync(path.join(root, 'work/tmp'), { recursive: true })
  const made = fs.mkdtempSync(path.join(root, 'work/tmp/ready-apps-')), names = new Set()
  try {
    execFileSync(process.execPath, [path.join(root, 'build/apps/ready.mjs'), path.join(root, 'extensions/apps'), made], { stdio: ['ignore', 'ignore', 'inherit'] })
    for (const app of fs.readdirSync(made)) for (const entry of fs.readdirSync(path.join(made, app, 'page'), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const data = fs.readFileSync(path.join(entry.parentPath, entry.name)), name = crypto.createHash('sha256').update(data).digest('hex')
      if (names.has(name)) continue
      names.add(name)
      for (const platform of platforms) fs.writeFileSync(path.join(places[platform], name), data)
    }
  } finally { fs.rmSync(made, { recursive: true, force: true }) }
  return names.size
}

if (require.main === module) console.log(`${addReadyApps()} files of the mini apps are in the phone app.`)
module.exports = { addReadyApps }
