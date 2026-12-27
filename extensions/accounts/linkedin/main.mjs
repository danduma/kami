const api = 'https://api.linkedin.com/'
const me = kami => kami.json(api + 'v2/userinfo')

/** LinkedIn reads some signs as markup, and a hashtag only in a form of its own. Marks count bytes. */
export function commentary(post) {
  const bytes = Buffer.from(post.text), escape = text => text.replace(/[|{}@[\]()<>#\\*_~]/g, '\\$&')
  let out = '', at = 0
  for (const mark of post.marks.filter(mark => mark.kind === 'tag')) {
    out += escape(bytes.subarray(at, mark.start).toString()) + '{hashtag|\\#|' + escape(mark.text.slice(1)) + '}'
    at = mark.end
  }
  return out + escape(bytes.subarray(at).toString())
}

const upload = (picture, owner, kami) => kami.once('image ' + picture.id, async () => {
  const { value } = await kami.json(api + 'rest/images?action=initializeUpload', { method: 'POST', json: { initializeUploadRequest: { owner } } })
  const sent = await kami.fetch(value.uploadUrl, { method: 'PUT', picture: picture.id })
  if (sent.status >= 300) throw new kami.Refused(sent)
  return value.image
})

export default {
  async profile(_, kami) {
    const { name, picture } = await me(kami)
    return { name, handle: '', picture }
  },

  async publish({ post }, kami) {
    const owner = 'urn:li:person:' + (await me(kami)).sub, images = []
    for (const picture of post.pictures) images.push({ id: await upload(picture, owner, kami), altText: picture.alt })
    let content
    if (images.length === 1) content = { media: images[0] }
    else if (images.length) content = { multiImage: { images } }
    else if (post.link) {
      const { url, title, description, picture } = post.link
      content = { article: { source: url, title: title.slice(0, 400), description: description.slice(0, 4000), ...(picture && { thumbnail: await upload(picture, owner, kami) }) } }
    }
    const made = await kami.fetch(api + 'rest/posts', { method: 'POST', publishes: true, json: { author: owner, commentary: commentary(post), visibility: 'PUBLIC', lifecycleState: 'PUBLISHED',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, ...(content && { content }) } })
    if (made.status >= 300) throw new kami.Refused(made)
    return { url: 'https://www.linkedin.com/feed/update/' + made.header['x-restli-id'] + '/' }
  },
}
