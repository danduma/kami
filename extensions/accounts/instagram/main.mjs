const api = 'https://graph.instagram.com/', fields = 'id,caption,permalink,timestamp,username'

async function ready(id, kami) {
  for (let tries = 0; tries < 60; tries++) {
    const { status_code: code, status } = await kami.json(api + id, { query: { fields: 'status_code,status' } })
    if (code === 'FINISHED') return
    if (code === 'ERROR' || code === 'EXPIRED') throw new Error(status || 'Instagram could not use this post')
    await kami.wait(2000)
  }
  throw new Error('Instagram did not finish preparing the post')
}
const container = (name, query, kami) => kami.once(name, async () => (await kami.json(api + 'me/media', { method: 'POST', query })).id)
const picture = ({ address, alt }) => ({ image_url: address, ...(alt && { alt_text: alt.slice(0, 1000) }) })

export default {
  async profile(_, kami) {
    const user = await kami.json(api + 'me', { query: { fields: 'user_id,username,name,profile_picture_url' } })
    return { name: user.name || user.username, handle: '@' + user.username, picture: user.profile_picture_url }
  },

  async list({ source }, kami) {
    const posts = []
    for (let after; ;) {
      const page = await kami.json(api + 'me/media', { query: { fields, limit: '100', ...(after && { after }) } })
      posts.push(...page.data)
      if (source === 'posts') await kami.items(page.data.map(post => ({ id: post.id, title: 'Post on Instagram', url: post.permalink, author: '@' + post.username, text: post.caption ?? '', at: new Date(post.timestamp).toISOString() })))
      after = page.paging?.cursors?.after
      if (!after || !page.data.length || source !== 'posts') break
    }
    // Comments are read for the newest posts, where they still arrive.
    if (source === 'comments') for (const post of posts.slice(0, 30)) {
      const { data } = await kami.json(api + post.id + '/comments', { query: { fields: 'id,text,username,timestamp', limit: '50' } })
      await kami.items(data.map(comment => ({ id: comment.id, title: 'Comment on Instagram', url: post.permalink, author: '@' + (comment.username ?? ''), text: comment.text, at: new Date(comment.timestamp).toISOString() })))
    }
  },

  async publish({ post }, kami) {
    const caption = post.text && { caption: post.text }
    let id
    if (post.pictures.length > 1) {
      const children = []
      for (const one of post.pictures) children.push(await container('child ' + one.id, { ...picture(one), is_carousel_item: 'true' }, kami))
      for (const child of children) await ready(child, kami)
      id = await container('container', { media_type: 'CAROUSEL', children: children.join(','), ...caption }, kami)
    } else id = await container('container', { ...picture(post.pictures[0]), ...caption }, kami)
    await ready(id, kami)
    const made = await kami.json(api + 'me/media_publish', { method: 'POST', publishes: true, query: { creation_id: id } })
    const found = await kami.fetch(api + made.id, { query: { fields: 'permalink' } })
    return { url: found.status === 200 ? JSON.parse(found.body).permalink : 'https://www.instagram.com/' }
  },

  async find({ post }, kami) {
    const { data } = await kami.json(api + 'me/media', { query: { fields, limit: '10' } })
    const found = data.find(other => kami.same(other.caption, post.text))
    return found ? { url: found.permalink } : null
  },
}
