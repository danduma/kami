import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DocumentText, documentTitle, type SavedText } from '../src/documents/text.ts'

/** A Host with one document. */
function host(text: string) {
  const it = { text, version: 1, offline: false, writes: 0, slow: undefined as Promise<void> | undefined,
    async request(path: string, body?: { version: string; text: string }): Promise<SavedText> {
      if (it.offline) throw Error('offline')
      if (!body) return { version: String(it.version), text: path.endsWith('?known=' + it.version) ? undefined : it.text }
      await it.slow
      if (body.version !== String(it.version)) throw Object.assign(Error('document_changed'), { status: 409 })
      it.text = body.text; it.writes++
      return { version: String(++it.version) }
    }, agent(next: string) { it.text = next; it.version++ } }
  return it
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('what the owner writes is saved when they pause, and an agent\'s change comes in', async () => {
  const there = host('# Plan'), here = new DocumentText('a', there.request, 5)
  await here.read(); assert.equal(here.state.text, '# Plan'); assert.equal(here.state.load, 1)
  await here.read(); assert.equal(here.state.load, 1, 'nothing new is not a load')
  here.write('# My'); here.write('# My plan'); assert.equal(here.state.saving, 'waiting')
  await wait(20); assert.equal(there.text, '# My plan'); assert.equal(there.writes, 1); assert.equal(here.state.saving, 'saved'); assert.equal(here.state.load, 1)
  there.agent('# Better plan'); await here.read(); assert.equal(here.state.text, '# Better plan'); assert.equal(here.state.load, 2)
  here.close()
})
test('writing goes on while it is saved', async () => {
  const there = host('a'), here = new DocumentText('a', there.request, 5)
  let done = () => {}; there.slow = new Promise(resolve => { done = resolve })
  await here.read(); here.write('ab'); const saved = here.save(); here.write('abc'); there.slow = undefined; done()
  assert.equal(await saved, true); assert.equal(there.text, 'abc'); here.close()
})
test('both changed it: the owner chooses, and nothing is lost before', async () => {
  for (const whose of ['mine', 'theirs'] as const) {
    const there = host('a'), here = new DocumentText('a', there.request, 5)
    await here.read(); there.agent('agent'); here.write('owner')
    assert.equal(await here.save(), false); assert.equal(here.state.saving, 'changed'); assert.equal(there.text, 'agent'); assert.equal(here.state.text, 'owner')
    here.write('owner 2'); assert.equal(here.state.saving, 'changed')
    here.keep(whose); await wait(20)
    assert.equal(there.text, whose === 'mine' ? 'owner 2' : 'agent'); assert.equal(here.state.text, there.text); assert.equal(here.state.saving, 'saved'); here.close()
  }
})
test('the text from before somebody else changed it can come back', async () => {
  const there = host('a'), here = new DocumentText('a', there.request, 5)
  await here.read(); assert.equal(here.state.before, undefined)
  there.agent('b'); await here.read(); there.agent('c'); await here.read(); assert.equal(here.state.before, 'a', 'two changes are undone together')
  here.undo(); assert.equal(here.state.text, 'a'); assert.equal(await here.save(), true); assert.equal(there.text, 'a'); assert.equal(here.state.before, undefined)
  there.agent('d'); await here.read(); here.accept(); assert.equal(here.state.before, undefined); here.undo(); assert.equal(here.state.text, 'd')
  there.agent('e'); await here.read(); here.write('e, and mine'); assert.equal(here.state.before, undefined, 'writing on keeps the change'); here.close()
})
test('without a connection it stays, and is saved later', async () => {
  const there = host('a'), here = new DocumentText('a', there.request, 5)
  await here.read(); there.offline = true; here.write('b')
  assert.equal(await here.save(), false); assert.equal(here.state.saving, 'failed'); assert.equal(here.state.text, 'b')
  await here.read(); assert.equal(here.state.text, 'b')
  there.offline = false; assert.equal(await here.save(), true); assert.equal(there.text, 'b'); here.close()
})
test('a document that is gone says so', async () => {
  const here = new DocumentText('a', async () => { throw Object.assign(Error('not_found'), { status: 404 }) })
  await here.read(); assert.equal(here.state.phase, 'missing')
})
test('titles', () => {
  assert.equal(documentTitle('startup-credits.md'), 'Startup credits'); assert.equal(documentTitle('Quotes 2026.xlsx'), 'Quotes 2026.xlsx'); assert.equal(documentTitle('.md'), '.md')
})
