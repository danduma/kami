// Runs Cua Driver as a child of the desktop app. On a Mac the system gives a
// child the permissions of the app that started it, so Accessibility and Screen
// Recording belong to Kami. Starting it through `open` would break that.
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { createInterface } = require('node:readline')

const noReporting = { DO_NOT_TRACK: '1', CUA_TELEMETRY: '0', CUA_TELEMETRY_ENABLED: 'false', CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false' }

function socketPath(platform = process.platform) {
  const name = 'kami-' + randomUUID().slice(0, 13)
  if (platform === 'win32') return '\\\\.\\pipe\\' + name
  const file = path.join(os.tmpdir(), name + '.sock')
  // A Unix socket's path has to be shorter than 104 bytes.
  return Buffer.byteLength(file) < 100 ? file : path.join('/tmp', name + '.sock')
}

const accepts = socket => new Promise(resolve => {
  const connection = net.connect(socket)
  connection.once('connect', () => { connection.destroy(); resolve(true) })
  connection.once('error', () => resolve(false))
})
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

/** Starts a program and keeps the end of what it reports, for the error the owner sees. */
function start(program, args, stdio) {
  const child = spawn(program, args, { stdio, windowsHide: true, env: { ...process.env, ...noReporting } })
  child.report = ''
  child.stderr.setEncoding('utf8').on('data', text => { child.report = (child.report + text).slice(-4000) })
  child.ended = new Promise(resolve => {
    child.once('error', error => { child.report ||= error.message; resolve() })
    child.once('exit', () => resolve())
  }).then(() => { child.over = true })
  return child
}

async function end(child) {
  if (child.over) return
  child.stdin.end() // Both processes stop by themselves when their input ends.
  if (await Promise.race([child.ended.then(() => true), wait(2000)])) return
  child.kill('SIGKILL')
  await child.ended
}

/**
 * Starts the driver and resolves when it takes connections. `connect()` starts
 * one more conversation with it: lines of JSON-RPC in and out, as `write(line)`
 * and the events `line` and `exit`. The driver emits `exit` when it ends.
 */
async function startDriver(program, { app = 'io.kami.desktop', timeout = 15000 } = {}) {
  const socket = socketPath()
  const conversations = new Set()
  // The driver ends when this pipe closes, so it does not outlive a crash of Kami.
  const server = start(program, ['serve', '--embedded', '--parent-liveness-stdio', '--no-permissions-gate',
    '--socket', socket, '--host-bundle-id', app, '--grant', 'existing-profile'], ['pipe', 'ignore', 'pipe'])
  server.stdin.on('error', () => {})
  const driver = new EventEmitter()
  const stop = async () => {
    await Promise.all([...conversations, server].map(end))
    if (process.platform !== 'win32') fs.rmSync(socket, { force: true })
  }
  const deadline = Date.now() + timeout
  while (!await accepts(socket)) {
    if (server.over || Date.now() > deadline) {
      await stop()
      throw new Error(server.report.trim() || 'Cua Driver did not start.')
    }
    await wait(50)
  }
  void server.ended.then(async () => { await stop(); driver.emit('exit', server.report.trim()) })

  return Object.assign(driver, {
    stop,
    connect() {
      const child = start(program, ['mcp', '--embedded', '--socket', socket, '--host-bundle-id', app], ['pipe', 'pipe', 'pipe'])
      const conversation = new EventEmitter()
      conversations.add(child)
      child.stdin.on('error', () => {})
      createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => { if (line) conversation.emit('line', line) })
      void child.ended.then(() => { conversations.delete(child); conversation.emit('exit', child.report.trim()) })
      return Object.assign(conversation, {
        write(line) { child.stdin.write(line + '\n') },
        stop: () => end(child),
      })
    },
  })
}

/** Asks the driver itself for one tool's result, for the app's own settings. */
async function ask(driver, tool, args = {}) {
  const conversation = driver.connect()
  const answer = id => new Promise((resolve, reject) => {
    conversation.on('line', line => {
      const message = JSON.parse(line)
      if (message.id === id) message.error ? reject(new Error(message.error.message)) : resolve(message.result)
    })
    conversation.once('exit', report => reject(new Error(report || 'Cua Driver ended.')))
  })
  const send = message => conversation.write(JSON.stringify({ jsonrpc: '2.0', ...message }))
  try {
    const hello = answer(1)
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'kami-desktop', version: '1' } } })
    await hello
    send({ method: 'notifications/initialized' })
    const result = answer(2)
    send({ id: 2, method: tool ? 'tools/call' : 'tools/list', params: tool ? { name: tool, arguments: args } : {} })
    return await result
  } finally { await conversation.stop() }
}

module.exports = { ask, socketPath, startDriver }
