// Makes the pages of the phone app for a Kami that its owner changed: node scripts/export-pages.cjs FOLDER
// The Controller offers them, and the installed app opens them instead of its own (src/self/changedApp.ts).
const { spawnSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { nativeParts } = require('./native-parts.cjs')

const root = path.resolve(__dirname, '..'), out = path.resolve(process.argv[2] ?? '')
if (!process.argv[2] || fs.existsSync(out) && fs.readdirSync(out).length) throw new Error('Name a new or empty folder.')
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex')

const platform = 'android', folder = path.join(out, platform)
fs.mkdirSync(folder, { recursive: true })
const made = spawnSync(process.execPath, [require.resolve('expo/bin/cli', { paths: [root] }), 'export:embed', '--platform', platform, '--dev', 'false', '--entry-file', 'node_modules/expo/AppEntry.js',
  '--bundle-output', path.join(folder, 'index.bundle'), '--assets-dest', folder, '--bytecode', 'false', '--max-workers', process.env.KAMI_PAGES_WORKERS ?? '2'], { cwd: root, stdio: 'inherit', env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1', NODE_ENV: 'production' } })
if (made.status !== 0) process.exit(made.status || 1)

const files = fs.readdirSync(folder, { recursive: true }).map(String).filter(name => fs.statSync(path.join(folder, name)).isFile()).sort().map(name => {
  const data = fs.readFileSync(path.join(folder, name))
  return { path: name.split(path.sep).join('/'), sha256: sha256(data), size: data.length }
})
const native = nativeParts(root), version = sha256(files.map(file => file.path + ' ' + file.sha256).join('\n'))
fs.writeFileSync(path.join(out, platform + '.json'), JSON.stringify({ version, native, files }) + '\n')
console.log(`The pages of the ${platform} app: ${files.length} files, ${(files.reduce((sum, file) => sum + file.size, 0) / 1e6).toFixed(1)} MB`)
