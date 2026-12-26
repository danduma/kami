const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { archiveName, driverUpdates } = require('../electron/computer/updates.cjs')

function release(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kami-driver-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = path.join(root, 'source')
  fs.mkdirSync(source)
  fs.writeFileSync(path.join(source, 'cua-driver'), 'driver')
  const archive = path.join(root, 'archive.tar.gz')
  execFileSync('tar', ['-czf', archive, '-C', source, 'cua-driver'])
  const bytes = fs.readFileSync(archive)
  const online = { version: '1.0.0', sum: createHash('sha256').update(bytes).digest('hex'), asked: [] }
  const fetchImpl = async url => {
    online.asked.push(url)
    if (url.endsWith('/latest')) return Response.json({ version: online.version })
    if (url.endsWith('/SHA256SUMS')) return new Response(`${'0'.repeat(64)}  other.tar.gz\n${online.sum}  ${archiveName(online.version, 'darwin', 'arm64')}\n`)
    return new Response(bytes)
  }
  const open = () => driverUpdates({ root: path.join(root, 'driver'), fetchImpl, platform: 'darwin', arch: 'arm64' })
  return { online, open, folder: path.join(root, 'driver') }
}

test('names the archive of each system', () => {
  assert.equal(archiveName('0.86.0', 'darwin', 'arm64'), 'cua-driver-rs-0.86.0-darwin-arm64-binary.tar.gz')
  assert.equal(archiveName('0.86.0', 'win32', 'x64'), 'cua-driver-rs-0.86.0-windows-x86_64-binary.zip')
  assert.throws(() => archiveName('0.86.0', 'linux', 'ia32'), /no build/)
})

test('fetches the newest release once and keeps the one before it', async t => {
  const { online, open, folder } = release(t)
  const updates = open()
  assert.equal(updates.current(), undefined)
  const [first, same] = await Promise.all([updates.newest(), updates.newest()])
  assert.equal(first, '1.0.0'); assert.equal(same, '1.0.0')
  assert.equal(online.asked.filter(url => url.endsWith('.tar.gz')).length, 1)
  updates.use('1.0.0')
  assert.equal(fs.readFileSync(updates.current().program, 'utf8'), 'driver')
  assert.equal(await updates.newest(), undefined)
  for (const version of ['1.1.0', '1.2.0']) { online.version = version; updates.use(await updates.newest()) }
  assert.deepEqual(fs.readdirSync(folder).sort(), ['1.1.0', '1.2.0', 'versions.json'])
  assert.equal(open().current().version, '1.2.0')
})

test('a wrong checksum keeps the version in use', async t => {
  const { online, open, folder } = release(t)
  const updates = open()
  updates.use(await updates.newest())
  online.version = '1.1.0'; online.sum = 'f'.repeat(64)
  await assert.rejects(updates.newest(), /damaged/)
  assert.equal(updates.current().version, '1.0.0')
  assert.deepEqual(fs.readdirSync(folder).sort(), ['1.0.0', 'versions.json'])
})

test('a version that does not start goes back to the one before and is not fetched again', async t => {
  const { online, open } = release(t)
  const updates = open()
  updates.use(await updates.newest())
  assert.equal(updates.failed('1.0.0'), undefined)
  assert.equal(updates.current().version, '1.0.0', 'the only version stays')
  online.version = '1.1.0'
  updates.use(await updates.newest())
  assert.equal(updates.failed('1.1.0').version, '1.0.0')
  assert.equal(await updates.newest(), undefined)
  assert.equal(await open().newest(), undefined)
  online.version = '1.1.1'
  assert.equal(await updates.newest(), '1.1.1')
})
