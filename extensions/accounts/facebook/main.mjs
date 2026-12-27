const api = 'https://graph.facebook.com/'
const item = (id, entry, title, url) => ({ id, version: entry.updated_time ?? entry.created_time, title, url, author: entry.from?.name ?? '', text: entry.message ?? '', at: new Date(entry.created_time).toISOString() })

export default {
  async profile(_, kami) {
    const answer = await kami.fetch(api + 'me', { query: { fields: 'id,name,category,username,picture.width(200){url}' } })
    if (answer.status === 400 && answer.body.includes('category')) throw new Error('This is the token of a person. Choose the Page in the Graph API Explorer and enter its token')
    if (answer.status >= 300) throw new kami.Refused(answer)
    const page = JSON.parse(answer.body)
    return { name: page.name, handle: page.username ? '@' + page.username : '', picture: page.picture?.data?.url }
  },

  async list({ source }, kami) {
    const comments = ',comments.limit(50){id,message,created_time,from,permalink_url}'
    for (let after; ;) {
      const page = await kami.json(api + 'me/posts', { query: { fields: 'id,message,created_time,updated_time,from,permalink_url' + (source === 'comments' ? comments : ''), limit: source === 'comments' ? '30' : '100', ...(after && { after }) } })
      await kami.items(source === 'posts' ? page.data.map(post => item(post.id, post, 'Post on Facebook', post.permalink_url))
        : page.data.flatMap(post => (post.comments?.data ?? []).map(comment => item(comment.id, comment, 'Comment on Facebook', comment.permalink_url ?? post.permalink_url))))
      after = page.paging?.cursors?.after
      if (!after || !page.data.length || source === 'comments') return // Only the newest posts still get comments.
    }
  },

  async publish({ post }, kami) {
    const media = []
    for (const picture of post.pictures) {
      media.push({ media_fbid: await kami.once('photo ' + picture.id, async () => (await kami.json(api + 'me/photos', { method: 'POST',
        form: [{ name: 'published', value: 'false' }, { name: 'temporary', value: 'true' }, ...(picture.alt ? [{ name: 'alt_text_custom', value: picture.alt }] : []), { name: 'source', picture: picture.id }] })).id) })
    }
    const link = !media.length && post.marks.find(mark => mark.kind === 'link')?.text
    const { id } = await kami.json(api + 'me/feed', { method: 'POST', publishes: true, json: { message: post.text, ...(link && { link }), ...(media.length && { attached_media: media }) } })
    const found = await kami.fetch(api + id, { query: { fields: 'permalink_url' } })
    return { url: found.status === 200 ? JSON.parse(found.body).permalink_url : 'https://www.facebook.com/' + id }
  },

  async find({ post }, kami) {
    const { data } = await kami.json(api + 'me/posts', { query: { fields: 'id,message,permalink_url', limit: '10' } })
    const found = data.find(other => kami.same(other.message, post.text))
    return found ? { url: found.permalink_url } : null
  },
}
