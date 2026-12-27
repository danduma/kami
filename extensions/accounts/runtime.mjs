// Starts the program of a plugin for one job. Kami and this file exchange lines of JSON:
// Kami sends the job, the program asks for what it needs, and the last line is the result.
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const send = value => process.stdout.write(JSON.stringify(value) + '\n')
// What a program prints is for people who look for a mistake in it.
console.log = console.info = console.debug = console.error

const waiting = new Map()
let last = 0
const ask = (call, input) => new Promise((resolve, reject) => { waiting.set(++last, { resolve, reject }); send({ id: last, call, input }) })

/** An answer of the service that refuses a request. */
class Refused extends Error {
  constructor(answer) {
    let detail = answer.body
    try {
      const value = JSON.parse(answer.body), error = value.error
      detail = error?.error_user_msg ?? error?.message ?? value.error_description ?? value.message ?? value.detail ?? (typeof error === 'string' ? error : value.errors?.[0]?.message) ?? answer.body
    } catch { /* It is text. */ }
    super(String(detail).replace(/\s+/g, ' ').slice(0, 300) || 'The service answered ' + answer.status)
    this.status = answer.status
  }
}

const kami = {
  Refused,
  /** Makes a request with the owner's sign-in and returns {status, header, body}. */
  // An address that begins with / is one on the server in the field "site".
  fetch: (url, options = {}) => ask('fetch', { url, ...options }),
  /** Like fetch, but returns the JSON of the answer and throws Refused. */
  async json(url, options) {
    const answer = await kami.fetch(url, options)
    if (answer.status >= 300) throw new Refused(answer)
    return answer.body ? JSON.parse(answer.body) : {}
  },
  /** Gives Kami items to keep searchable. */
  items: list => ask('items', list),
  /** Shows the owner a line on the card of an action, such as the name behind a number. */
  show: (label, value) => ask('show', { label, value: String(value) }),
  /** Keeps what the service gave for this post, so that another attempt does not repeat it. */
  step: (name, value) => ask('step', { name, value: typeof value === 'string' ? value : JSON.stringify(value) }),
  recall: name => ask('recall', name),
  /** Makes something once for this post, also when it is tried again. */
  async once(name, make) {
    const before = await kami.recall(name)
    if (before) return JSON.parse(before)
    const made = await make()
    await kami.step(name, JSON.stringify(made))
    return made
  },
  /** Whether two texts are the same post. Networks change addresses, spaces and signs. */
  same: (one, other) => { const bare = text => String(text ?? '').replace(/<[^>]*>|&\w+;|https?:\/\/\S+/g, '').replace(/[^\p{L}\p{N}]/gu, ''); return bare(one) !== '' && bare(one) === bare(other) },
  wait: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
}

createInterface({ input: process.stdin }).on('line', async line => {
  const message = JSON.parse(line)
  if (message.id) {
    const { resolve, reject } = waiting.get(message.id)
    waiting.delete(message.id)
    if ('error' in message) reject(Object.assign(new Error(message.error), { kami: true })); else resolve(message.result)
    return
  }
  let end
  try {
    const plugin = (await import(pathToFileURL(process.argv[2]).href)).default
    const work = plugin[message.do]
    if (!work && message.do !== 'find') throw new Error('This plugin has no ' + message.do)
    end = { done: await work?.(message.input, kami) ?? null }
  } catch (error) {
    if (!(error instanceof Refused)) console.error(error)
    // The place of a mistake in the program, for whoever repairs it.
    const lines = String(error?.stack ?? '').split('\n').filter(line => line.includes('file:') && !line.includes('/runtime.mjs')).map(line => line.trim().replace(/file:\S*\/(?=[^/]+:\d+:\d+)/, ''))
    const refused = error instanceof Refused || error?.kami
    end = { failed: String(error?.message ?? error), status: error instanceof Refused ? error.status : undefined, output: refused ? undefined : lines.join('\n') || undefined }
  }
  process.stdout.write(JSON.stringify(end) + '\n', () => process.exit(0))
})
