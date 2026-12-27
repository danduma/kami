const api = 'https://api.x.com/2/'
const me = kami => kami.json(api + 'users/me', { query: { 'user.fields': 'profile_image_url,username,name' } })

export default {
  async profile(_, kami) {
    const { data } = await me(kami)
    return { name: data.name, handle: '@' + data.username, picture: data.profile_image_url?.replace('_normal.', '_bigger.') }
  },

  // Reading costs money, so nothing is kept searchable.

  async publish({ post }, kami) {
    const pictures = []
    for (const picture of post.pictures) {
      const { id } = await kami.once('media ' + picture.id, async () => {
        const { data } = await kami.json(api + 'media/upload', { method: 'POST', form: [{ name: 'media_category', value: 'tweet_image' }, { name: 'media_type', value: picture.type }, { name: 'media', picture: picture.id }] })
        if (picture.alt) await kami.json(api + 'media/metadata', { method: 'POST', json: { id: data.id, metadata: { alt_text: { text: picture.alt.slice(0, 1000) } } } })
        return data
      })
      pictures.push(id)
    }
    const { data } = await kami.json(api + 'tweets', { method: 'POST', publishes: true, json: { ...(post.text && { text: post.text }), ...(pictures.length && { media: { media_ids: pictures } }) } })
    return { url: 'https://x.com/i/web/status/' + data.id }
  },

  async find({ post }, kami) {
    const { data: user } = await me(kami)
    const { data = [] } = await kami.json(api + 'users/' + user.id + '/tweets', { query: { max_results: '5' } })
    const found = data.find(tweet => kami.same(tweet.text, post.text))
    return found ? { url: 'https://x.com/i/web/status/' + found.id } : null
  },
}
