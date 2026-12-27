const api = 'https://graph.threads.net/v1.0/', fields = 'id,text,permalink,timestamp,username'
const item = (post, title) => ({ id: post.id, version: post.timestamp, title, url: post.permalink, author: '@' + post.username, text: post.text ?? '', at: new Date(post.timestamp).toISOString() })

async function ready(id, kami) {
  for (let tries = 0; tries < 60; tries++) {
    const { status, error_message: problem } = await kami.json(api + id, { query: { fields: 'status,error_message' } })
    if (status === 'FINISHED') return
    if (status === 'ERROR' || status === 'EXPIRED') throw new Error(problem || 'Threads could not use this post')
    await kami.wait(2000)
  }
  throw new Error('Threads did not finish preparing the post')
}
const container = (name, query, kami) => kami.once(name, async () => (await kami.json(api + 'me/threads', { method: 'POST', query })).id)
const picture = ({ address, alt }) => ({ media_type: 'IMAGE', image_url: address, ...(alt && { alt_text: alt.slice(0, 1000) }) })

export default {
  async profile(_, kami) {
    const user = await kami.json(api + 'me', { query: { fields: 'id,username,name,threads_profile_picture_url' } })
    return { name: user.name || user.username, handle: '@' + user.username, picture: user.threads_profile_picture_url }
  },

  async list({ source }, kami) {
    const posts = []
    for (let after; ;) {
      const page = await kami.json(api + 'me/threads', { query: { fields, limit: '100', ...(after && { after }) } })
      posts.push(...page.data)
      if (source === 'posts') await kami.items(page.data.map(post => item(post, 'Post on Threads')))
      after = page.paging?.cursors?.after
      if (!after || !page.data.length || source !== 'posts') break
    }
    // Replies are read for the newest posts, where they still arrive.
    if (source === 'replies') for (const post of posts.slice(0, 30)) await kami.items((await kami.json(api + post.id + '/replies', { query: { fields, limit: '100' } })).data.map(reply => item(reply, 'Reply on Threads')))
  },

  async publish({ post }, kami) {
    const text = post.text && { text: post.text }
    let id
    if (post.pictures.length > 1) {
      const children = []
      for (const one of post.pictures) children.push(await container('child ' + one.id, { ...picture(one), is_carousel_item: 'true' }, kami))
      for (const child of children) await ready(child, kami)
      id = await container('container', { media_type: 'CAROUSEL', children: children.join(','), ...text }, kami)
    } else id = await container('container', post.pictures.length ? { ...picture(post.pictures[0]), ...text } : { media_type: 'TEXT', ...text }, kami)
    await ready(id, kami)
    const made = await kami.json(api + 'me/threads_publish', { method: 'POST', publishes: true, query: { creation_id: id } })
    const found = await kami.fetch(api + made.id, { query: { fields: 'permalink' } })
    return { url: found.status === 200 ? JSON.parse(found.body).permalink : 'https://www.threads.com/' }
  },

  async find({ post }, kami) {
    const { data } = await kami.json(api + 'me/threads', { query: { fields, limit: '10' } })
    const found = data.find(other => kami.same(other.text, post.text))
    return found ? { url: found.permalink } : null
  },
}
