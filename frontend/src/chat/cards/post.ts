/** A post for social networks as the Host has it. It comes only from the Host (`drafts.state`, the
 *  transcript page and the post's own address), never from a tool result, so no model can make one. */
export type SavedPost = {
  id: string
  /** The version that waits. A post that was sent has none. */
  hash?: string
  state: 'waiting' | 'posting' | 'finished'
  reason?: string
  text: string
  pictures: { hash: string; name: string; alt: string; width: number; height: number }[]
  targets: PostTarget[]
}
export type PostTarget = {
  connection: string; service: string; network: string; name: string; handle: string; avatar: boolean
  on: boolean; own: boolean; text: string; parts: { text: string; kind?: 'link' | 'mention' | 'tag' }[]
  length: number; limit: number; problem?: PostProblem
  link?: { url: string; title: string; description: string; picture?: string }
  pictures: { id: string; alt: string; width: number; height: number }[]
  state: 'waiting' | 'pending' | 'posting' | 'posted' | 'failed' | 'unclear' | 'left'
  url?: string
}
/** Kami's own problems are translated. What a network said stays as it is. */
export type PostProblem = { text: string; values?: Record<string, string | number> }

/** What the owner can change, and the version that they changed. */
export type PostForm = {
  hash: string; text: string
  pictures: { hash: string; alt: string }[]
  targets: { connection: string; on: boolean; text: string | null }[]
}

export const postPath = (id: string) => '/v1/connectors/posts/' + encodeURIComponent(id)
export const postPicture = (id: string, width?: number) => '/v1/connectors/pictures/' + id + (width ? '?width=' + width : '')
export const postAvatar = (connection: string) => '/v1/connectors/avatars/' + encodeURIComponent(connection)

export const postForm = (post: SavedPost): PostForm => ({
  hash: post.hash ?? '', text: post.text, pictures: post.pictures.map(({ hash, alt }) => ({ hash, alt })),
  targets: post.targets.map(({ connection, on, own, text }) => ({ connection, on, text: own ? text : null })),
})
export const chosen = (post: SavedPost) => post.targets.filter(target => target.on)
/** Whether the post can go out as it is. */
export const canPost = (post: SavedPost) => chosen(post).length > 0 && chosen(post).every(target => !target.problem)
/** The networks for the button. From four on, their number is easier to read. */
export function postLabel(post: SavedPost, t: (text: string, values?: Record<string, string | number>) => string) {
  const names = chosen(post).map(target => target.network)
  return names.length > 3 ? t('Post to {count} networks', { count: names.length }) : names.length ? t('Post to {networks}', { networks: names.join(', ') }) : t('Post')
}

/** What a client sends for a card. An edit of an old version changes nothing and returns the post as it is now. */
export type PostCalls = {
  read: (id: string) => Promise<SavedPost>
  edit: (id: string, form: PostForm) => Promise<{ post: SavedPost; old: boolean }>
  answer: (id: string, hash: string, allow: boolean) => Promise<unknown>
  settle: (id: string, connection: string, action: 'retry' | 'posted' | 'leave') => Promise<unknown>
}

// Edits outlive the card, because a chat can be left before saving.
const edits = new Map<string, PostForm>()
export const editedPost = (id: string) => edits.get(id)
export function keepPost(id: string, form: PostForm | undefined) {
  if (form) edits.set(id, form)
  else edits.delete(id)
}

export const postChanged = 'Kami changed this post in the meantime. Save again to keep your text, or cancel to see what Kami wrote.'
export const postChangedElsewhere = 'The post changed. Look at it again before you post it.'
const failed = 'This could not be saved or sent. Try again.'

/** Saves what is being written, and then sends the post if asked to. It returns the post as the Host
 *  has it, and the form to go on with if something is still to be done in it. */
export async function savePost(post: SavedPost, form: PostForm, calls: PostCalls, send = false): Promise<{ post?: SavedPost; form?: PostForm; error?: string }> {
  try {
    const saved = await calls.edit(post.id, form)
    if (saved.old) return { post: saved.post, form: { ...form, hash: saved.post.hash ?? '' }, error: postChanged }
    if (send && canPost(saved.post)) await calls.answer(post.id, saved.post.hash!, true)
    return { post: saved.post }
  } catch { return { form, error: failed } }
}
/** Sends a post that an App draws and saves. `saved` waits for what is being written there. The hash is read
 *  then, as the Host's news of the last edit can come after the press. `edited`: the App changed the post. */
export async function sendDrawnPost(post: SavedPost, calls: PostCalls, saved: () => Promise<boolean>, edited: () => boolean): Promise<{ post?: SavedPost; error?: string }> {
  try {
    if (!await saved()) return { error: failed }
    const now = await calls.read(post.id)
    if (now.hash !== post.hash && !edited()) return { post: now, error: postChangedElsewhere }
    if (canPost(now)) await calls.answer(now.id, now.hash!, true)
    return { post: now }
  } catch { return { error: failed } }
}
export async function answerPost(post: SavedPost, calls: PostCalls, allow: boolean): Promise<{ error?: string }> {
  try { await calls.answer(post.id, post.hash!, allow); return {} } catch { return { error: failed } }
}
