import test from 'node:test'
import assert from 'node:assert/strict'
import { documentContent, documentMessage, documentsAt, previewOf, withPage, type KamiDocument } from '../src/documents/documents.ts'

const row = (id: string): KamiDocument => ({ id, name: id + '.md', path: '/root/harness/' + id + '.md', size: 1, updatedAt: 1 })

test('a file that moved between two pages is shown once', () => {
  assert.deepEqual(withPage([row('a'), row('b')], [row('b'), row('c')]).map(item => item.id), ['a', 'b', 'c'])
})

test('only small files of known kinds are shown in place', () => {
  assert.equal(previewOf({ name: 'Report.MD', size: 10 }), 'markdown')
  assert.equal(previewOf({ name: 'photo.jpeg', size: 5_000_000 }), 'image')
  assert.equal(previewOf({ name: 'page.html', size: 10 }), 'text')
  for (const name of ['slides.pptx', 'letter.pdf', 'drawing.svg', 'md']) assert.equal(previewOf({ name, size: 10 }), undefined, name)
  assert.equal(previewOf({ name: 'big.csv', size: 50_000_000 }), undefined)
})

test('addresses and the message about a document', () => {
  assert.equal(documentsAt(), '/v1/documents')
  assert.equal(documentsAt(100), '/v1/documents?offset=100')
  assert.equal(documentContent('a/b'), '/v1/documents/a%2Fb/content')
  assert.match(documentMessage(row('a')), /“a\.md” \(\/root\/harness\/a\.md\)/)
})
