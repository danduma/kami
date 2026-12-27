import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useApps } from '../../apps/cacheContext'
import { answerPost, editedPost, keepPost, postForm, savePost, sendDrawnPost, type PostCalls, type PostForm, type SavedPost } from './post.ts'

/** The posts of the chat that need the owner or are being sent, and how to reach the Host about them. */
export type PostHost = { calls: PostCalls; open: readonly SavedPost[] }
export const PostContext = createContext<PostHost | undefined>(undefined)

// Whoever wants the text once wants it for the next post too, until Kami is opened again.
let text = false

/** The App that shows a waiting post as the networks will, if there is one. Until it has drawn the post, and
 *  whenever it breaks, the card shows its own plain list. */
function usePostApp(post: SavedPost) {
  const { rows } = useApps()
  const app = post.state !== 'waiting' ? undefined : rows?.filter(row => row.published && row.presentation?.shows?.includes('post')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id
  const [drawn, setDrawn] = useState<string>(), [broken, setBroken] = useState(false), [asText, setText] = useState(text)
  const saving = useRef(false), edited = useRef(false), waiting = useRef(new Set<() => void>())
  useEffect(() => { edited.current = saving.current }, [post.hash])
  const onSaving = useCallback((on: boolean) => {
    setDrawn(app); saving.current = on
    if (on) edited.current = true
    else { for (const go of waiting.current) go(); waiting.current.clear() }
  }, [app])
  const onProblem = useCallback((problem?: unknown) => setBroken(Boolean(problem)), [])
  return {
    app, drawn: Boolean(app) && drawn === app && !broken, asText, onSaving, onProblem,
    input: useMemo(() => ({ post: post.id, version: post.hash }), [post.id, post.hash]),
    showText: (on: boolean) => { text = on; setText(on) },
    edited: () => edited.current,
    saved: () => new Promise<boolean>(resolve => {
      if (!saving.current) return resolve(true)
      const late = setTimeout(() => resolve(false), 5000)
      waiting.current.add(() => { clearTimeout(late); resolve(true) })
    }),
  }
}

/** One waiting post: what it is now, what the owner is writing, and what they can do. */
export function usePost(sent: SavedPost, calls: PostCalls) {
  const [form, setForm] = useState(() => editedPost(sent.id))
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  // An answer can be here before the Host's own news of it. It holds until something newer arrives.
  const [answer, setAnswer] = useState<{ over: SavedPost; post: SavedPost }>(), latest = useRef(sent)
  latest.current = sent
  const post = answer && answer.over === sent && sent.state === 'waiting' ? answer.post : sent
  const drawing = usePostApp(sent), previews = drawing.drawn && !drawing.asText && !form
  const held = useRef(false)
  function write(next: PostForm | undefined) { setForm(next); keepPost(sent.id, next) }
  async function run(work: () => Promise<{ post?: SavedPost; form?: PostForm; error?: string }>) {
    if (held.current) return
    held.current = true; setBusy(true); setError('')
    const now = await work()
    if (now.post) setAnswer({ over: latest.current, post: now.post })
    write(now.form); setError(now.error ?? '')
    held.current = false; setBusy(false)
  }
  return {
    post, form, busy, error, drawing,
    /** The App stands in place of the list. */
    previews,
    change: (patch: Partial<PostForm>) => { if (form) write({ ...form, ...patch }) },
    edit: () => { setError(''); write(postForm(post)) },
    cancel: () => { setError(''); write(undefined) },
    save: () => { if (form) void run(() => savePost(post, form, calls)) },
    send: () => void run(() => form ? savePost(post, form, calls, true) : previews ? sendDrawnPost(post, calls, drawing.saved, drawing.edited) : answerPost(post, calls, true)),
    refuse: () => void run(() => answerPost(post, calls, false)),
    /** The tick works without opening the editor. */
    tick: (connection: string) => {
      const next = form ?? postForm(post)
      const targets = next.targets.map(target => target.connection === connection ? { ...target, on: !target.on } : target)
      if (form) write({ ...form, targets })
      else void run(async () => { const saved = await savePost(post, { ...next, targets }, calls); return { ...saved, form: undefined, error: saved.form && saved.error } })
    },
    settle: (connection: string, action: 'retry' | 'posted' | 'leave') => void run(async () => {
      try { await calls.settle(post.id, connection, action); return {} } catch { return { error: 'This could not be saved or sent. Try again.' } }
    }),
  }
}

/** The post of a finished tool call. While it needs the owner, its card is at the end of the chat. */
export function useFinishedPost(id: string) {
  const host = useContext(PostContext)
  const [post, setPost] = useState<SavedPost>(), open = host?.open.some(item => item.id === id), calls = host?.calls
  useEffect(() => {
    if (open || !calls) return
    let current = true
    void calls.read(id).then(next => { if (current) setPost(next) }, () => {}) // One that was not sent is gone.
    return () => { current = false }
  }, [calls, id, open])
  return open || post?.state !== 'finished' ? undefined : post
}
