// The themes part of a Host for tests: the shipped themes, what chats chose, and a photo that can be added and deleted.
const fs = require('node:fs')
const path = require('node:path')
const shipped = path.resolve(__dirname, '../../../internal/themes/shipped'), base = '/v1/themes'

exports.themesHost = function themesHost() {
  const files = new Map(), chats = {}
  const themes = fs.readdirSync(shipped).map(slug => {
    const read = name => fs.readFileSync(path.join(shipped, slug, name)), { place, picture, darkPicture, ...theme } = JSON.parse(read('theme.json'))
    files.set(`${base}/${slug}/light`, read(picture))
    if (darkPicture) files.set(`${base}/${slug}/dark`, read(darkPicture))
    return { slug, place, ...theme, picture: `${base}/${slug}/light?v=1`, ...(darkPicture && { darkPicture: `${base}/${slug}/dark?v=1` }) }
  }).sort((a, b) => a.place - b.place)
  const view = () => ({ themes, chats })
  return {
    themes, chats, files,
    /** `body` is what came, as bytes. The answer is a value, or a status with one. */
    answer(method, url, body) {
      const [, , , part, id] = url.pathname.split('/')
      if (method === 'POST') {
        const theme = { slug: 'my-photo', name: url.searchParams.get('name'), color: '#a05a8c', fit: 'cover', picture: `${base}/my-photo/light?v=1`, own: true }
        files.set(`${base}/my-photo/light`, body); themes.unshift(theme); return [201, theme]
      }
      if (method === 'PUT' && part === 'chats') { const choice = JSON.parse(body); if (choice.theme || choice.color) chats[id] = choice; else delete chats[id] }
      if (method === 'DELETE') themes.splice(themes.findIndex(theme => theme.slug === part), 1)
      return view()
    },
  }
}
