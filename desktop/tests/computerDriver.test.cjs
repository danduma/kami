const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { ask, socketPath, startDriver } = require('../electron/computer/driver.cjs')

// Set KAMI_TEST_CUA_DRIVER to a real cua-driver to run these tests with it.
const real = process.env.KAMI_TEST_CUA_DRIVER
const unix = { skip: process.platform === 'win32' && 'the stand-in is a script' }

/** A program that behaves like the driver: `serve` listens until its input ends, `mcp` answers lines. */
function standIn(t, serve = '') {
  if (real && !serve) return real
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kami-driver-test-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const program = path.join(folder, 'cua-driver')
  fs.writeFileSync(program, `#!${process.execPath}
const socket = process.argv[process.argv.indexOf('--socket') + 1]
if (process.argv[2] === 'serve') {
  ${serve}
  require('node:net').createServer().listen(socket)
  process.stdin.resume().on('end', () => process.exit())
} else require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  if (id) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'click' }] } : { content: [], env: process.env.DO_NOT_TRACK } }))
}).on('close', () => process.exit())
`, { mode: 0o755 })
  return program
}
const sockets = () => fs.readdirSync(path.dirname(socketPath())).filter(name => /^kami-.*\.sock$/.test(name))
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }

test('starts, answers each conversation and leaves nothing behind when stopped', unix, async t => {
  const before = sockets()
  const driver = await startDriver(standIn(t))
  const conversation = driver.connect()
  const gone = once(conversation, 'exit'), ended = once(driver, 'exit')
  assert.ok((await ask(driver)).tools.some(({ name }) => name === 'click'))
  assert.ok((await ask(driver, 'check_permissions')).content)
  assert.equal(sockets().length, before.length + 1)
  await driver.stop()
  await gone; await ended
  assert.deepEqual(sockets(), before)
  await driver.stop()
})

test('a driver that does not start says why and leaves nothing behind', unix, async t => {
  const before = sockets()
  await assert.rejects(startDriver(standIn(t, "console.error('This Mac is too old.'); process.exit(1)")), /This Mac is too old/)
  await assert.rejects(startDriver(standIn(t, 'setInterval(() => {}, 1000); return'), { timeout: 300 }), /did not start/)
  await assert.rejects(startDriver('/missing/cua-driver'), /ENOENT/)
  assert.deepEqual(sockets(), before)
})

test('the driver ends when Kami crashes', unix, async t => {
  const program = standIn(t)
  const code = `const { startDriver } = require(${JSON.stringify(require.resolve('../electron/computer/driver.cjs'))})
    startDriver(${JSON.stringify(program)}).then(driver => { driver.connect(); console.log('ready') })`
  const kami = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] })
  await once(kami.stdout, 'data')
  const { execFileSync } = require('node:child_process')
  const children = execFileSync('pgrep', ['-P', String(kami.pid)], { encoding: 'utf8' }).trim().split('\n').map(Number)
  assert.equal(children.length, 2)
  kami.kill('SIGKILL')
  await once(kami, 'exit')
  for (let tries = 0; children.some(alive) && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual(children.filter(alive), [])
})
