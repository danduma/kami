// Which app the owner was in when they called Kami. macOS tells the name of the app to everybody. The
// title of its window is only asked for if the owner already lets Kami use this computer.
const { execFile } = require('node:child_process')

const run = (file, args) => new Promise(resolve => execFile(file, args, { timeout: 1500, encoding: 'utf8' }, (error, out) => resolve(error ? '' : out)))
const words = (value, most) => value.replace(/\s+/g, ' ').trim().slice(0, most)
const ownApps = /^(kami|electron)$/i

/** The name in `"LSDisplayName"="Safari"`. */
function appName(text) {
  const found = /"(?:LSDisplayName|name)"="((?:[^"\\]|\\.)*)"/.exec(text)
  return found ? words(found[1].replace(/\\(.)/g, '$1'), 80) : ''
}
const titleScript = 'tell application "System Events" to tell (first application process whose frontmost is true) to get name of front window'

function frontWindow({ platform = process.platform, trusted = () => false, ask = run } = {}) {
  return {
    /** Nothing on other systems, or if Kami itself was in front. */
    async app() {
      if (platform !== 'darwin') return undefined
      const front = (await ask('/usr/bin/lsappinfo', ['front'])).trim()
      const name = front && appName(await ask('/usr/bin/lsappinfo', ['info', '-only', 'name', front]))
      return name && !ownApps.test(name) ? name : undefined
    },
    async title() {
      if (platform !== 'darwin' || !trusted()) return undefined
      return words(await ask('/usr/bin/osascript', ['-e', titleScript]), 200) || undefined
    },
  }
}
module.exports = { appName, frontWindow }
