// Cua Driver sees and uses the apps on this computer. It is not part of the
// installed app: this file fetches the newest release and keeps it up to date.
const { execFile } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { promisify } = require('node:util')
const run = promisify(execFile)

const NEWEST = 'https://registry.npmjs.org/@trycua/cua-driver/latest'
const RELEASES = 'https://github.com/trycua/cua/releases/download/cua-driver-rs-v'
const versionName = /^\d+\.\d+\.\d+(?:-[\da-z.]+)?$/i

function archiveName(version, platform = process.platform, arch = process.arch) {
  const system = { darwin: 'darwin', linux: 'linux', win32: 'windows' }[platform]
  const processor = { arm64: 'arm64', x64: 'x86_64' }[arch]
  if (!system || !processor) throw new Error(`Cua Driver has no build for ${platform} on ${arch}.`)
  return `cua-driver-rs-${version}-${system}-${processor}-binary${platform === 'win32' ? '.zip' : '.tar.gz'}`
}

/** The driver releases in `root`: the one in use, the one before it, and those that did not start. */
function driverUpdates({ root, fetchImpl = fetch, platform = process.platform, arch = process.arch }) {
  const stateFile = path.join(root, 'versions.json')
  const program = version => path.join(root, version, platform === 'win32' ? 'cua-driver.exe' : 'cua-driver')
  let state = { current: '', previous: '', failed: [] }
  try { state = { ...state, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) } } catch { /* Nothing is installed yet. */ }
  let installing

  function save() {
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(stateFile + '.tmp', JSON.stringify(state, null, 2))
    fs.renameSync(stateFile + '.tmp', stateFile)
  }
  function current() {
    const version = [state.current, state.previous].find(version => version && fs.existsSync(program(version)))
    return version && { version, program: program(version) }
  }
  async function get(url) {
    const response = await fetchImpl(url)
    if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}.`)
    return response
  }

  async function download(version) {
    const archive = archiveName(version, platform, arch)
    const [sums, body] = await Promise.all([
      get(`${RELEASES}${version}/SHA256SUMS`).then(response => response.text()),
      get(`${RELEASES}${version}/${archive}`).then(response => response.arrayBuffer()),
    ])
    const bytes = Buffer.from(body)
    const expected = sums.split('\n').map(line => line.trim().split(/\s+\*?/)).find(([, name]) => name === archive)?.[0]
    if (createHash('sha256').update(bytes).digest('hex') !== expected?.toLowerCase()) throw new Error(`The download of Cua Driver ${version} is damaged.`)
    fs.mkdirSync(root, { recursive: true })
    const folder = fs.mkdtempSync(path.join(root, 'new-'))
    try {
      const file = path.join(folder, archive)
      const unpacked = path.join(folder, 'driver')
      fs.writeFileSync(file, bytes)
      fs.mkdirSync(unpacked)
      // Windows has its own tar, which also reads .zip. Another one may come first in PATH.
      const tar = platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
      await run(tar, ['-xf', file, '-C', unpacked])
      if (!fs.existsSync(path.join(unpacked, path.basename(program(version))))) throw new Error(`Cua Driver ${version} has no program for this computer.`)
      fs.rmSync(path.join(root, version), { recursive: true, force: true })
      fs.renameSync(unpacked, path.join(root, version))
    } finally { fs.rmSync(folder, { recursive: true, force: true }) }
  }

  /** Fetches the newest release, unless it is here already or did not start before. Says whether there is one to switch to. */
  async function fetchNewest() {
    const { version } = await (await get(NEWEST)).json()
    if (!versionName.test(version)) throw new Error('The newest version of Cua Driver has an unknown name.')
    if (version === current()?.version || state.failed.includes(version)) return undefined
    if (!fs.existsSync(program(version))) await download(version)
    return version
  }

  return {
    current,
    newest() { return installing ??= fetchNewest().finally(() => { installing = undefined }) },
    use(version) {
      const before = current()?.version
      state = { ...state, current: version, previous: before === version ? state.previous : before ?? '' }
      save()
      // A leftover folder from a download that was cut off starts with "new-".
      for (const name of fs.readdirSync(root)) {
        if ((versionName.test(name) || name.startsWith('new-')) && name !== state.current && name !== state.previous) fs.rmSync(path.join(root, name), { recursive: true, force: true })
      }
    },
    /** `version` did not start: go back to the one before, and do not fetch it again. The only version stays, to be tried again. */
    failed(version) {
      if (!state.previous) return undefined
      state = { current: state.previous, previous: '', failed: [...state.failed, version].slice(-10) }
      save()
      fs.rmSync(path.join(root, version), { recursive: true, force: true })
      return current()
    },
  }
}

module.exports = { archiveName, driverUpdates }
