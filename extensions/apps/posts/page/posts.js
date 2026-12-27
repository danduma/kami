import { texts } from './texts.js'

const kami = window.kami, main = document.getElementById('main'), inChat = kami.place === 'chat'

// ---- Words ----
let language = 'en'
const words = () => texts[language] ?? texts[language.split('-')[0]] ?? (language.startsWith('zh') ? texts['zh-CN'] : {})
const t = (text, values = {}) => (words()[text] ?? text).replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all)

// ---- Small helpers ----
/** An element with its attributes, listeners (onclick and so on) and content. */
function h(tag, attributes = {}, ...content) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === false) continue
    if (name.startsWith('on')) node[name] = value
    else if (name === 'value' || name === 'checked') node[name] = value
    else node.setAttribute(name, value === true ? '' : value)
  }
  node.append(...content.flat().filter(item => item || item === 0))
  return node
}
const shapes = {
  heart: 'M12 20s-7-4.4-9-9c-1.300-3.200.6-6 3.700-6 2.200 0 3.800 1.200 5.300 3 1.500-1.800 3.100-3 5.300-3 3.100 0 5 2.800 3.700 6-2 4.600-9 9-9 9z',
  comment: 'M4 5h16v11H11l-5 4v-4H4z', repeat: 'M5 9V7h13l-3-3M19 15v2H6l3 3', send: 'M21 3 3 10.500l7 2.500 2.500 7z', save: 'M6 4h12v16l-6-4-6 4z', like: 'M7 10v10H4V10zM7 10l4-7c1.700 0 2.500 1.200 2 3l-.7 3H19c1.300 0 2 1 1.800 2.200l-1.300 6.600C19.200 19.200 18.300 20 17 20H7',
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS(svg.namespaceURI, 'path')
  svg.setAttribute('viewBox', '0 0 24 24'); path.setAttribute('d', shapes[name]); svg.append(path)
  return svg
}

// ---- What differs between the networks. How they look is in posts.css, by the same names. ----
const networks = {
  bluesky: { actions: ['comment', 'repeat', 'heart'] },
  mastodon: { actions: ['comment', 'repeat', 'heart'] },
  x: { actions: ['comment', 'repeat', 'heart', 'save'] },
  threads: { actions: ['heart', 'comment', 'repeat', 'send'], strip: true },
  linkedin: { actions: ['like', 'comment', 'repeat', 'send'], lines: 3 },
  facebook: { actions: ['like', 'comment', 'send'], lines: 5 },
  instagram: { actions: ['heart', 'comment', 'send', 'save'], lines: 2, strip: true },
}

// ---- The post ----
let post, form, target // `target`: the network whose text is being written.
let before // The form as it was when the owner began to write.
let conflict // Kami's version, when it changed the post while the owner wrote.
let failed = '', timer, saving = false, reading = 0, drawn = false
const pictures = new Map() // By their address in `post_picture`. A picture never changes.

const call = async (name, args) => JSON.parse(await kami.tools.call(name, args))
const formOf = post => ({
  text: post.text, pictures: post.pictures.map(({ hash, alt }) => ({ hash, alt })),
  targets: post.targets.map(({ connection, on, own, text }) => ({ connection, on, text: own ? text : null })),
})
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const dirty = () => post?.state === 'waiting' && !same(form, formOf(post))
const entry = one => form.targets.find(item => item.connection === one.connection)
const textOf = one => entry(one)?.text ?? form.text
// The Host counts as each network does. This is only for the moment until its answer.
const segments = window.Intl?.Segmenter && new Intl.Segmenter()
const length = text => segments ? [...segments.segment(text)].length : [...text].length

function take(next) { post = next; form = formOf(next); conflict = undefined }

/** What the owner wrote, on top of what Kami made of the post in the meantime. */
function mine() {
  const next = formOf(conflict)
  return { text: form.text, pictures: next.pictures.map(item => form.pictures.find(old => old.hash === item.hash) ?? item), targets: next.targets.map(item => entry(item) ?? item) }
}

async function read(id) {
  const turn = ++reading
  try {
    const next = await call('post_read', { id })
    if (turn !== reading) return
    failed = ''
    // What the owner is writing stays. It is compared again when it is saved.
    if (dirty() && post.id === next.id) { if (next.hash !== post.hash && !saving) conflict = next }
    else { take(next); if (post.state !== 'waiting') target = undefined }
  } catch (error) { if (turn === reading) failed = String(error?.message ?? error) }
  draw()
}

/** Saves a moment after the last change, one at a time. */
function change(patch, soon = 400) {
  form = { ...form, ...patch }
  clearTimeout(timer)
  if (!saving && !dirty()) { kami.ui.saving(false); return }
  kami.ui.saving(true)
  if (!conflict) timer = setTimeout(save, soon)
}
async function save() {
  clearTimeout(timer)
  if (saving || conflict || !post || example()) return
  if (!dirty()) { kami.ui.saving(false); return }
  saving = true
  const sent = form
  let fine = false
  try {
    const next = await call('post_edit', { id: post.id, version: post.hash, text: sent.text, pictures: sent.pictures, targets: sent.targets })
    failed = ''; fine = true; reading++ // A read that began earlier has an older version.
    if (next.changed) conflict = next.post
    else {
      const unsaved = form
      take(next.post)
      if (!same(unsaved, sent)) form = unsaved // They went on writing.
    }
  } catch (error) { failed = String(error?.message ?? error) }
  saving = false
  draw()
  if (fine && !conflict && dirty()) void save()
  // An error or a conflict keeps the card's button waiting: what is on the screen is not what would go out.
  else kami.ui.saving(dirty() || Boolean(conflict))
}
const patchTarget = (connection, patch) => form.targets.map(item => item.connection === connection ? { ...item, ...patch } : item)

// ---- Drawing ----
function picture(args, attributes = {}) {
  const image = h('img', { alt: '', ...attributes }), key = JSON.stringify(args)
  if (example()) { image.src = args.data ?? portrait; return image }
  const known = pictures.get(key)
  if (typeof known === 'string') { image.src = known; return image }
  const loading = known ?? kami.tools.call('post_picture', args).then(address => { pictures.set(key, address); return address }, () => { pictures.delete(key); return '' })
  if (!known) pictures.set(key, loading)
  void loading.then(address => { if (address) image.src = address; else image.classList.add('missing') })
  return image
}
const avatar = one => one.avatar ? picture({ id: post.id, connection: one.connection, picture: 'profile' }, { class: 'avatar' })
  : h('span', { class: 'avatar', 'aria-hidden': 'true' }, [...(one.name || one.network)][0]?.toUpperCase())

/** The text with its links, mentions and tags as the Host found them. While it is written, it is plain. */
function written(one, look) {
  const text = textOf(one), parts = text === one.text ? one.parts : [{ text }]
  const node = h('p', { class: 'text' }, parts.map(part => part.kind ? h('span', { class: 'mark' }, part.text) : part.text))
  if (!look.lines || !text) return node
  node.classList.add('cut'); node.style.setProperty('--lines', look.lines)
  const more = h('button', { type: 'button', class: 'more', hidden: true, onclick: () => { node.classList.remove('cut'); more.remove() } }, t('more'))
  requestAnimationFrame(() => { more.hidden = node.scrollHeight <= node.clientHeight + 2 })
  return [node, more]
}

function media(one, look) {
  // One that was just taken out is gone at once. The Host's own list follows.
  const shown = one.pictures.filter((_, index) => form.pictures.some(item => item.hash === post.pictures[index]?.hash))
  if (!shown.length) return one.link && textOf(one).includes(one.link.url) ? h('div', { class: 'link' },
    one.link.picture && picture({ id: post.id, connection: one.connection, picture: one.link.picture, width: 640 }),
    h('div', {}, h('small', {}, new URL(one.link.url).host), h('strong', {}, one.link.title), one.link.description && h('span', {}, one.link.description))) : null
  const most = look.strip ? shown.length : 4
  const box = h('div', { class: 'media ' + (look.strip && shown.length > 1 ? 'strip' : 'grid n' + Math.min(shown.length, 4)) }, shown.slice(0, most).map((item, index) => {
    const image = picture({ id: post.id, connection: one.connection, picture: item.id, width: 720, data: item.data }, { alt: item.alt, title: item.alt })
    const frame = h('div', { class: 'frame' }, image, index === most - 1 && shown.length > most && h('span', { class: 'rest' }, '+' + (shown.length - most)))
    frame.style.setProperty('--shape', item.width / item.height)
    return frame
  }))
  return box
}

const states = { pending: 'Posting…', posting: 'Posting…', posted: 'Posted', failed: 'Not posted', unclear: 'Maybe posted' }

/** What the card says about its network now. The one that is written in is kept, so it asks again. */
function count(connection) {
  const one = post.targets.find(item => item.connection === connection), text = textOf(one), now = text === one.text ? one.length : length(text)
  return h('span', { class: 'count' + (now > one.limit ? ' over' : '') }, `${now} / ${one.limit}`)
}
function problem(connection) {
  const one = post.targets.find(item => item.connection === connection)
  // It is about the text that was saved.
  return one.problem && (post.state !== 'waiting' || textOf(one) === one.text) ? h('p', { class: 'problem', role: 'status' }, t(one.problem.text, one.problem.values)) : h('p', { class: 'problem', hidden: true })
}

function card(one) {
  const look = networks[one.service] ?? { actions: [] }, waiting = post.state === 'waiting', item = entry(one)
  const on = waiting ? item.on : true, editing = waiting && on && target === one.connection
  const name = [h('span', { class: 'logo ' + one.service, 'aria-hidden': 'true' }), h('strong', {}, one.network)]
  const head = h('header', {}, waiting
    ? h('label', {}, h('input', { type: 'checkbox', checked: on, 'aria-label': one.network, onchange: event => { change({ targets: patchTarget(one.connection, { on: event.target.checked }) }, 0); draw() } }), name)
    : h('span', { class: 'network' }, name), waiting ? on && count(one.connection) : h('span', { class: 'state ' + one.state }, t(states[one.state] ?? '')))
  const who = h('div', { class: 'who' }, h('strong', {}, one.name || one.handle), one.handle && one.name !== one.handle && h('span', {}, one.handle))
  const node = h('article', { class: `post ${one.service}` + (on ? '' : ' off') + (editing ? ' editing' : ''), 'aria-label': one.network, 'data-connection': one.connection }, head,
    on && h('div', { class: 'preview' }, avatar(one), who, h('div', { class: 'words' }, editing ? editor(one, item) : written(one, look)), media(one, look),
      h('div', { class: 'actions', 'aria-hidden': 'true' }, look.actions.map(icon))),
    on && problem(one.connection),
    on && waiting && !editing && h('footer', {}, h('button', { type: 'button', onclick: () => edit(one.connection) }, t('Edit'))),
    !waiting && one.url && h('footer', {}, h('button', { type: 'button', onclick: () => { void kami.ui.open(one.url).catch(() => {}) } }, t('Open'))))
  node.parts = editing && parts(one)
  return node
}
/** While these are the same, a card that is written in stays as it is: a new field would end the keyboard's word. */
const parts = one => JSON.stringify([entry(one).text === null, form.pictures.map(item => item.hash)])
function refresh(node, one) {
  node.querySelector('.count').replaceWith(count(one.connection)); node.querySelector('.problem').replaceWith(problem(one.connection))
  const field = node.querySelector('.editor textarea')
  if (field.value !== textOf(one)) field.value = textOf(one) // Kami changed it, and the owner had nothing unsaved.
  node.querySelectorAll('.described textarea').forEach((alt, index) => { if (alt.value !== form.pictures[index].alt) alt.value = form.pictures[index].alt })
}

function edit(connection) {
  target = connection; before = form
  draw()
  const field = main.querySelector('.editing textarea')
  field?.focus(); field?.setSelectionRange(field.value.length, field.value.length)
}

function editor(one, item) {
  const own = item.text !== null
  const fit = field => { field.style.height = 'auto'; field.style.height = field.scrollHeight + 'px' }
  const field = h('textarea', { rows: 3, 'aria-label': t('Text for {network}', { network: one.network }), value: textOf(one), oninput: () => {
    fit(field)
    change(own ? { targets: patchTarget(one.connection, { text: field.value }) } : { text: field.value })
    draw()
  } })
  requestAnimationFrame(() => fit(field))
  const shared = post.targets.filter(other => entry(other)?.on && entry(other).text === null).length
  return h('div', { class: 'editor' }, field,
    (own || shared > 1) && h('button', { type: 'button', class: 'plain', onclick: () => { change({ targets: patchTarget(one.connection, { text: own ? null : form.text }) }, 0); draw() } },
      t(own ? 'Use the same text' : 'Write another text for {network}', { network: one.network })),
    form.pictures.map(item => {
      const made = one.pictures[post.pictures.findIndex(other => other.hash === item.hash)]
      const set = alt => change({ pictures: form.pictures.map(other => other.hash === item.hash ? { ...other, alt } : other) })
      return h('div', { class: 'described' }, made && picture({ id: post.id, connection: one.connection, picture: made.id, width: 720, data: made.data }),
        h('label', {}, t('What the picture shows'), h('textarea', { rows: 2, value: item.alt, oninput: event => set(event.target.value) })),
        h('button', { type: 'button', class: 'plain', onclick: () => { change({ pictures: form.pictures.filter(other => other.hash !== item.hash) }, 0); draw() } }, t('Remove')))
    }),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', onclick: () => { target = undefined; change(before, 0); draw() } }, t('Cancel')),
      h('button', { type: 'button', class: 'main', onclick: () => { target = undefined; void save(); draw() } }, t('Save'))))
}

function bar(text, ...buttons) { return h('div', { class: 'bar', role: 'alert' }, h('span', {}, text), h('div', { class: 'buttons' }, buttons)) }
function bars() {
  if (conflict) return [bar(t('Kami changed this post in the meantime.'),
    h('button', { type: 'button', onclick: () => { target = undefined; take(conflict); kami.ui.saving(false); draw() } }, t('Use Kami’s')),
    h('button', { type: 'button', class: 'main', onclick: () => { form = mine(); post = conflict; conflict = undefined; kami.ui.saving(true); void save(); draw() } }, t('Use mine')))]
  if (failed) return [bar(t('This could not be loaded or saved.'), h('button', { type: 'button', onclick: () => { failed = ''; if (post && dirty()) void save(); else if (post) void read(post.id); else start(); draw() } }, t('Try again')))]
  return post && !inChat && post.state === 'waiting' ? [h('p', { class: 'note' }, t('Nothing is posted until you press Post in the chat.'))] : []
}

/** Draws what is there now. Cards are replaced one by one, so that the row keeps its place. */
function draw() {
  let top = main.querySelector('.top')
  if (!top || main.className !== 'one') { main.className = 'one'; main.replaceChildren(top = h('div', { class: 'top' })) }
  top.replaceChildren(...bars())
  if (!post) return
  let row = main.querySelector('.row')
  const order = JSON.stringify([post.id, post.targets.map(one => one.connection)])
  if (row?.order !== order) {
    row?.nextSibling?.remove(); row?.remove()
    row = h('div', { class: 'row' }, post.targets.map(card)); row.order = order
    main.append(row)
    if (inChat && post.targets.length > 1) main.append(dots(row))
  } else post.targets.forEach((one, index) => {
    const node = row.children[index]
    if (target === one.connection && node.parts && node.parts === parts(one)) return refresh(node, one)
    const ticked = node.querySelector('input') === document.activeElement
    const next = card(one)
    node.replaceWith(next)
    if (ticked) next.querySelector('input')?.focus({ preventScroll: true })
  })
  if (!drawn) { drawn = true; kami.ui.saving(false) }
}

function dots(row) {
  const list = post.targets.map((one, index) => h('button', { type: 'button', 'aria-label': one.network, onclick: () => row.children[index].scrollIntoView({ behavior: kami.environment.reducedMotion ? 'auto' : 'smooth', block: 'nearest', inline: 'start' }) }))
  const mark = () => {
    const edge = row.getBoundingClientRect().left, near = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2 && row.scrollLeft > 0 ? list.length - 1
      : [...row.children].reduce((best, node, index) => Math.abs(node.getBoundingClientRect().left - edge) < Math.abs(row.children[best].getBoundingClientRect().left - edge) ? index : best, 0)
    list.forEach((dot, index) => { if (index === near) dot.setAttribute('aria-current', 'true'); else dot.removeAttribute('aria-current') })
  }
  row.onscroll = mark; requestAnimationFrame(mark)
  return h('nav', { class: 'dots' }, list)
}

// ---- The list, when the App is opened by itself ----
async function list() {
  let posts
  try { posts = (await call('post_read', {})).posts } catch { main.replaceChildren(bar(t('This could not be loaded or saved.'), h('button', { type: 'button', onclick: () => { void list() } }, t('Try again')))); return }
  post = undefined
  const row = item => h('button', { type: 'button', class: 'item', onclick: () => { void open(item.id) } },
    h('span', { class: 'logos' }, item.targets.filter(one => one.on).map(one => h('span', { class: 'logo ' + one.service, title: one.network }))),
    h('span', { class: 'line' }, item.text || item.pictures[0]?.alt || item.pictures[0]?.name),
    h('small', {}, [...new Set(item.targets.filter(one => one.on).map(one => t(states[one.state] ?? 'Waiting for you')))].join(', ')))
  main.className = 'all'
  main.replaceChildren(h('h1', {}, t('Posts')), ...(posts.length ? posts.map(row) : [h('p', { class: 'note' }, t('There are no posts yet. Ask Kami to write one.'))]))
}
let leave
async function open(id) {
  drawn = true; target = undefined
  leave = kami.ui.onBack(() => { if (dirty()) void save(); leave?.(); leave = undefined; void list() })
  await read(id)
}

// ---- An invented post, for a look at the App without a real one ----
const example = () => kami.input?.example === true
const drawing = (width, height, sky, hill, extra = '') => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"><rect width="100%" height="100%" fill="${sky}"/><circle cx="${width * .74}" cy="${height * .3}" r="${height * .12}" fill="#fff3c4"/><path d="M0 ${height * .75}Q${width * .3} ${height * .45} ${width * .6} ${height * .72}T${width} ${height * .6}V${height}H0z" fill="${hill}"/>${extra}</svg>`)
const portrait = drawing(80, 80, '#c9b8f5', '#6d4bc9')
function invented() {
  const text = 'The workshop is full. Thank you all! See you on Friday at https://workshop.example #pottery'
  const parts = [{ text: 'The workshop is full. Thank you all! See you on Friday at ' }, { text: 'https://workshop.example', kind: 'link' }, { text: ' ' }, { text: '#pottery', kind: 'tag' }]
  const picture = { hash: 'example', name: 'hills.jpg', alt: 'Hills in the evening', width: 1200, height: 800 }
  const names = { bluesky: ['Bluesky', 300], x: ['X', 280], instagram: ['Instagram', 2200], linkedin: ['LinkedIn', 3000], threads: ['Threads', 500], mastodon: ['Mastodon', 500], facebook: ['Facebook Page', 63206] }
  return { id: 'example', hash: 'example', state: 'waiting', text, pictures: [picture], targets: Object.entries(names).map(([service, [network, limit]]) => ({
    connection: service, service, network, name: 'Ana Ruiz', handle: '@ana.example', avatar: true, on: true, own: false, text, parts, length: length(text), limit, state: 'waiting',
    pictures: [{ id: 'example', alt: picture.alt, width: 1200, height: 800, data: drawing(1200, 800, '#f7c8a0', '#4a7a5c') }],
  })) }
}

function start() {
  const input = kami.input
  if (example()) { take(invented()); draw() }
  else if (typeof input?.post === 'string') { if (post?.id !== input.post || !post.hash || post.hash !== input.version) void read(input.post) }
  else void list()
}
kami.watchEnvironment(environment => {
  const first = language === environment.language
  language = environment.language || 'en'
  document.documentElement.lang = language
  if (!first && post) draw()
})
let begun = false
kami.watchInput(() => { if (begun) start() })
begun = true
start()
