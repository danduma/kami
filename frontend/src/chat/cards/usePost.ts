import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { answerPost, editedPost, keepPost, postForm, savePost, type PostCalls, type PostForm, type SavedPost } from './post.ts'

/** The posts of the chat that need the owner or are being sent, and how to reach the Host about them. */
export type PostHost = { calls: PostCalls; open: readonly SavedPost[] }
export const PostContext = createContext<PostHost | undefined>(undefined)

/** One waiting post: what it is now, what the owner is writing, and what they can do. */
export function usePost(sent: SavedPost, calls: PostCalls) {
  const [form, setForm] = useState(() => editedPost(sent.id))
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  // An answer can be here before the Host's own news of it. It holds until something newer arrives.
  const [answer, setAnswer] = useState<{ over: SavedPost; post: SavedPost }>(), latest = useRef(sent)
  latest.current = sent
  const post = answer && answer.over === sent && sent.state === 'waiting' ? answer.post : sent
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
    post, form, busy, error,
    change: (patch: Partial<PostForm>) => { if (form) write({ ...form, ...patch }) },
    edit: () => { setError(''); write(postForm(post)) },
    cancel: () => { setError(''); write(undefined) },
    save: () => { if (form) void run(() => savePost(post, form, calls)) },
    send: () => void run(() => form ? savePost(post, form, calls, true) : answerPost(post, calls, true)),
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
