const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// The pages of the app call native code, which is in the installed app and changes only with a new
// build. This names what the pages need of it. A Kami that its owner changed makes new pages for the
// app, and they fit an app with the same name for its native parts. It has to be the same on every computer.
const native = ['android', 'ios', 'expo-module.config.json']

function files(folder, name = '') {
  return fs.readdirSync(path.join(folder, name), { withFileTypes: true }).flatMap(entry => {
    const inner = path.posix.join(name, entry.name)
    if (entry.isDirectory()) return entry.name === 'build' || entry.name.startsWith('.') ? [] : files(folder, inner)
    return entry.name.startsWith('.') ? [] : [inner]
  })
}

function nativeParts(root) {
  const parts = []
  const { expo: { version, ios: { buildNumber, ...ios }, android: { versionCode, ...android }, ...expo } } = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  parts.push('app ' + JSON.stringify({ ...expo, ios, android }))
  for (const [name, { version }] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages)) {
    if (name && version && native.some(part => fs.existsSync(path.join(root, name, part)))) parts.push(name + ' ' + version)
  }
  for (const folder of ['modules', 'plugins']) for (const file of files(path.join(root, folder))) {
    if (folder === 'plugins' || file.split('/').some(part => native.includes(part))) parts.push(`${folder}/${file} ` + crypto.createHash('sha256').update(fs.readFileSync(path.join(root, folder, file))).digest('hex'))
  }
  return crypto.createHash('sha256').update(parts.sort().join('\n')).digest('hex')
}

/** Writes the name where the bundler finds it, and only when it is another one. */
function writeNativeParts(root) {
  const file = path.join(root, '.expo/native-parts.js'), text = `module.exports = ${JSON.stringify(nativeParts(root))}\n`
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
  return file
}

if (require.main === module) console.log(nativeParts(path.resolve(__dirname, '..')))
module.exports = { nativeParts, writeNativeParts }
