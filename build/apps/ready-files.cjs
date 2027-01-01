// The files of the mini apps that come with Kami, for the apps on phones and computers. Each file has its hash as its name.
// An app takes a file from there where a Host asks for the same content, and downloads all else, so older or newer files
// there do no harm.
const { execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../..')

/** Puts them into each folder, in place of what is there. Returns how many there are. */
function addReadyFiles(folders) {
  for (const folder of folders) { fs.rmSync(folder, { recursive: true, force: true }); fs.mkdirSync(folder, { recursive: true }) }
  if (!fs.existsSync(path.join(__dirname, 'node_modules/maplibre-gl'))) {
    console.warn('The mini apps are left out, and each device downloads them by itself. To put them in, run: npm --prefix build/apps ci')
    return 0
  }
  fs.mkdirSync(path.join(root, 'work/tmp'), { recursive: true })
  const made = fs.mkdtempSync(path.join(root, 'work/tmp/ready-apps-')), names = new Set()
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'ready.mjs'), path.join(root, 'extensions/apps'), made], { stdio: ['ignore', 'ignore', 'inherit'] })
    for (const app of fs.readdirSync(made)) for (const entry of fs.readdirSync(path.join(made, app, 'page'), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const data = fs.readFileSync(path.join(entry.parentPath, entry.name)), name = crypto.createHash('sha256').update(data).digest('hex')
      if (names.has(name)) continue
      names.add(name)
      for (const folder of folders) fs.writeFileSync(path.join(folder, name), data)
    }
  } finally { fs.rmSync(made, { recursive: true, force: true }) }
  return names.size
}

module.exports = { addReadyFiles }
