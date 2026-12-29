const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { _electron } = require('playwright')

/**
 * On macOS, a copy of Electron that never comes into the Dock. Each start of the usual one pushes the
 * icons there aside. The app itself cannot prevent that, because macOS reads the Info.plist seconds
 * before the first line of its code runs. The copy shares its blocks with the original, so it takes no space.
 */
function dockless() {
  // Inside the package, so that an update of Electron removes the copy and a release leaves it out.
  const electron = path.dirname(require.resolve('electron/package.json'))
  const folder = path.join(electron, 'dockless'), executablePath = path.join(folder, 'Electron.app/Contents/MacOS/Electron')
  if (!fs.existsSync(executablePath)) {
    const own = fs.mkdtempSync(folder + '-')
    execFileSync('cp', ['-cR', path.join(electron, 'dist/Electron.app'), own])
    execFileSync('plutil', ['-replace', 'LSUIElement', '-bool', 'YES', path.join(own, 'Electron.app/Contents/Info.plist')])
    try { fs.renameSync(own, folder) } catch (error) {
      fs.rmSync(own, { recursive: true, force: true })
      if (!fs.existsSync(executablePath)) throw error // Otherwise another run was faster.
    }
  }
  return executablePath
}

/**
 * Starts Electron for a test, out of sight of the person at this computer. `SHOW_WINDOWS=1` shows
 * it. An `executablePath` of the caller is a packaged app, which starts as its owner would see it.
 */
function launch({ executablePath, args, ...options }) {
  if (executablePath || process.env.SHOW_WINDOWS === '1') return _electron.launch({ ...options, args, ...(executablePath && { executablePath }) })
  return _electron.launch({ ...options, args: ['-r', path.join(__dirname, 'unseen-windows.cjs'), ...args], ...(process.platform === 'darwin' && { executablePath: dockless() }) })
}

module.exports = { launch }
