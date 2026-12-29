import assert from 'node:assert/strict'
import { test } from 'node:test'
import { followServer, request } from '../src/api/controller.ts'
import { TranscriptCache } from '../src/chat/transcriptCache.ts'
import { topicProblem } from '../src/topics/topic.ts'
import { TopicsManager } from '../src/topics/TopicsManager.ts'

test('a topic whose answer was lost on the way is asked for again, and nothing else is sent twice', async () => {
  const real = globalThis.fetch, sent: string[] = []
  const cache = new TranscriptCache(), stop = followServer('dan', cache)
  let answer = async (): Promise<Response> => { throw TypeError('Network request failed') }
  globalThis.fetch = (async (path: string, options?: RequestInit) => { sent.push((options?.method ?? 'GET') + ' ' + path); return answer() }) as typeof fetch
  try {
    const topics = new TopicsManager((path, options) => request(path, options, 'dan'))
    const making = topics.create('Music')
    await new Promise(resolve => setTimeout(resolve, 5))
    assert.deepEqual(sent, ['POST /v1/topics'], 'it waits for the connection')
    answer = async () => Response.json({ slug: 'music', title: 'Music', sessionId: 'chat', path: '', archived: false }, { status: 201 })
    cache.connection(false)
    assert.equal((await making).slug, 'music')
    assert.deepEqual(sent, ['POST /v1/topics', 'POST /v1/topics'])
    assert.deepEqual(topics.topics.map(topic => topic.slug), ['music'])

    sent.length = 0
    answer = async () => Response.json({ error: 'topic_name_taken' }, { status: 409 })
    await assert.rejects(topics.rename('music', 'Work'), error => topicProblem(error).startsWith('Another topic has this name.'))
    assert.equal(sent.length, 1, 'what the Host refuses is not repeated')

    sent.length = 0
    answer = async () => { throw TypeError('Network request failed') }
    await assert.rejects(request('/v1/sessions', { method: 'POST' }, 'dan'), error => topicProblem(error).startsWith('Could not save'))
    assert.equal(sent.length, 1, 'a second chat would be made')
  } finally { globalThis.fetch = real; stop() }
})
