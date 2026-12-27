import { createHash } from 'node:crypto'

const at = values => 'https://' + values.site + '/xrpc/'
const web = (handle, uri) => 'https://bsky.app/profile/' + handle + '/post/' + uri.split('/').pop()
const session = (values, kami) => kami.json(at(values) + 'com.atproto.server.getSession')

/** The same key for the same post, in the form that Bluesky wants, so a repeated request cannot make a second post. */
export function keyOf(id) {
  const letters = '234567abcdefghijklmnopqrstuvwxyz'
  let value = createHash('sha256').update(id).digest().readBigUInt64BE() >> 1n, key = ''
  for (let i = 0; i < 13; i++) { key = letters[Number(value & 31n)] + key; value >>= 5n }
  return key
}

const item = (post, title) => ({
  id: post.uri, version: post.cid, title, url: web(post.author.handle, post.uri), author: post.author.displayName ? post.author.displayName + ' (@' + post.author.handle + ')' : '@' + post.author.handle,
  text: post.record.text ?? '', at: post.indexedAt,
})

async function facets(post, values, kami) {
  const out = []
  for (const mark of post.marks) {
    let feature
    if (mark.kind === 'link') feature = { $type: 'app.bsky.richtext.facet#link', uri: mark.text }
    else if (mark.kind === 'tag') feature = { $type: 'app.bsky.richtext.facet#tag', tag: mark.text.slice(1) }
    else {
      const found = await kami.fetch(at(values) + 'com.atproto.identity.resolveHandle', { query: { handle: mark.text.slice(1) } })
      if (found.status !== 200) continue // Not an account there, so it stays plain text.
      feature = { $type: 'app.bsky.richtext.facet#mention', did: JSON.parse(found.body).did }
    }
    out.push({ index: { byteStart: mark.start, byteEnd: mark.end }, features: [feature] })
  }
  return out
}

const upload = (picture, values, kami) => kami.once('blob ' + picture.id, async () =>
  (await kami.json(at(values) + 'com.atproto.repo.uploadBlob', { method: 'POST', picture: picture.id })).blob)

export default {
  async profile({ values }, kami) {
    const { did } = await session(values, kami)
    const profile = await kami.json(at(values) + 'app.bsky.actor.getProfile', { query: { actor: did } })
    return { name: profile.displayName || profile.handle, handle: '@' + profile.handle, picture: profile.avatar }
  },

  async list({ source, values }, kami) {
    const { did } = await session(values, kami)
    let cursor
    do {
      const query = { limit: '100', ...(cursor && { cursor }) }
      if (source === 'posts') {
        const page = await kami.json(at(values) + 'app.bsky.feed.getAuthorFeed', { query: { ...query, actor: did } })
        await kami.items(page.feed.filter(entry => !entry.reason).map(({ post }) => item(post, 'Post on Bluesky')))
        cursor = page.cursor
      } else {
        const page = await kami.json(at(values) + 'app.bsky.notification.listNotifications', { query })
        await kami.items(page.notifications.filter(note => ['reply', 'mention', 'quote'].includes(note.reason))
          .map(note => item(note, { reply: 'Reply', mention: 'Mention', quote: 'Quote' }[note.reason] + ' on Bluesky')))
        cursor = page.cursor
      }
    } while (cursor)
  },

  async publish({ post, values }, kami) {
    const { did, handle } = await session(values, kami), rkey = keyOf(post.id)
    const record = { $type: 'app.bsky.feed.post', text: post.text, createdAt: await kami.once('created', () => new Date().toISOString()) }
    const marks = await facets(post, values, kami)
    if (marks.length) record.facets = marks
    if (post.pictures.length) {
      const images = []
      for (const picture of post.pictures) images.push({ alt: picture.alt, image: await upload(picture, values, kami), aspectRatio: { width: picture.width, height: picture.height } })
      record.embed = { $type: 'app.bsky.embed.images', images }
    } else if (post.link) {
      const { url, title, description, picture } = post.link
      record.embed = { $type: 'app.bsky.embed.external', external: { uri: url, title, description, ...(picture && { thumb: await upload(picture, values, kami) }) } }
    }
    const { uri } = await kami.json(at(values) + 'com.atproto.repo.createRecord', { method: 'POST', publishes: true, json: { repo: did, collection: 'app.bsky.feed.post', rkey, record } })
    return { url: web(handle, uri) }
  },

  async find({ post, values }, kami) {
    const { did, handle } = await session(values, kami), rkey = keyOf(post.id)
    const found = await kami.fetch(at(values) + 'com.atproto.repo.getRecord', { query: { repo: did, collection: 'app.bsky.feed.post', rkey } })
    if (found.status === 200) return { url: web(handle, rkey) }
    if (found.status === 404 || found.body.includes('RecordNotFound')) return { url: '' }
    throw new kami.Refused(found)
  },
}
