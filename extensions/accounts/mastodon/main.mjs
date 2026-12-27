const at = values => 'https://' + values.site + '/api/'
const me = (values, kami) => kami.json(at(values) + 'v1/accounts/verify_credentials')
const plain = html => String(html).replace(/<br\s*\/?>|<\/p>\s*<p>/g, '\n').replace(/<[^>]*>/g, '')
  .replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'' })[name])
const item = (status, title) => ({ id: status.id, version: status.edited_at ?? status.created_at, title, url: status.url, author: (status.account.display_name || status.account.username) + ' (@' + status.account.acct + ')',
  text: [status.spoiler_text, plain(status.content)].filter(Boolean).join('\n\n'), at: status.created_at })

export default {
  async profile({ values }, kami) {
    const account = await me(values, kami), instance = await kami.fetch(at(values) + 'v2/instance')
    const profile = { name: account.display_name || account.username, handle: '@' + account.username + '@' + values.site, picture: account.avatar_static }
    if (instance.status !== 200) return profile
    const { statuses = {}, media_attachments: media = {} } = JSON.parse(instance.body).configuration ?? {}
    // Each server sets its own limits.
    profile.form = { limit: statuses.max_characters ?? 500, count: 'characters', linkLength: statuses.characters_reserved_per_url ?? 23,
      pictures: { max: statuses.max_media_attachments ?? 4, bytes: Math.min(media.image_size_limit ?? 8e6, 15e6), side: 3840 } }
    return profile
  },

  async list({ source, values }, kami) {
    const { id } = await me(values, kami)
    for (let last = ''; ;) {
      const page = await kami.json(at(values) + (source === 'posts' ? 'v1/accounts/' + id + '/statuses?exclude_reblogs=true&limit=40' : 'v1/notifications?types[]=mention&limit=40') + (last && '&max_id=' + last))
      if (!page.length) return
      await kami.items(source === 'posts' ? page.map(status => item(status, 'Post on Mastodon')) : page.filter(note => note.status).map(note => item(note.status, 'Mention on Mastodon')))
      last = page.at(-1).id
    }
  },

  async publish({ post, values }, kami) {
    const pictures = []
    for (const picture of post.pictures) {
      const { id } = await kami.once('media ' + picture.id, () => kami.json(at(values) + 'v2/media', { method: 'POST', form: [{ name: 'file', picture: picture.id }, { name: 'description', value: picture.alt }] }))
      // The server may still be working on a large picture.
      for (let tries = 0; (await kami.fetch(at(values) + 'v1/media/' + id)).status === 206 && tries < 60; tries++) await kami.wait(1000)
      pictures.push(id)
    }
    const status = await kami.json(at(values) + 'v1/statuses', { method: 'POST', publishes: true, header: { 'Idempotency-Key': post.id }, json: { status: post.text, ...(pictures.length && { media_ids: pictures }) } })
    return { url: status.url }
  },

  async find({ post, values }, kami) {
    const { id } = await me(values, kami)
    const found = (await kami.json(at(values) + 'v1/accounts/' + id + '/statuses?limit=10')).find(status => kami.same(status.content, post.text))
    return found ? { url: found.url } : null
  },
}
