import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ExternalLink, LoaderCircle, Pencil, Share2 } from 'lucide-react'
import { fetchPicture } from '../../api/controller'
import { AppWidget } from '../../apps/AppWidget'
import { WidgetContext } from '../../apps/widgetHost'
import { Logo } from '../../brands/Logo'
import { useLocale } from '../../locale'
import { reviewText } from '../../agents/review'
import { CardFrame } from './CardView'
import { canPost, chosen, postLabel, postPicture, type PostCalls, type PostForm, type PostTarget, type SavedPost } from './post'
import { useFinishedPost, usePost } from './usePost'

type Post = ReturnType<typeof usePost>

/** A post for social networks. It waits here until the owner presses Post, who can first write in it.
 *  Afterwards it shows what became of it on each network, until nothing is left to do. */
export function PostCard({ post: sent, userId, calls }: { post: SavedPost; userId: string; calls: PostCalls }) {
  const { t, language } = useLocale(), state = usePost(sent, calls), { post } = state
  const title = post.state === 'waiting' ? reviewText(language, 'post') : t(post.state === 'posting' ? 'Posting…' : 'Not posted everywhere')
  return <div className="message" data-request={post.id} tabIndex={-1}><CardFrame icon={<Share2 size={17} />} title={title}><PostBody state={state} userId={userId} /></CardFrame></div>
}
export function PostReview({ post, userId, calls }: { post: SavedPost; userId: string; calls: PostCalls }) { return <PostBody state={usePost(post, calls)} userId={userId} /> }

function PostBody({ state, userId }: { state: Post; userId: string }) {
  const { t } = useLocale(), { post, form, busy, error, drawing, previews } = state
  // The previews are taller than the text they replace; a chat at its end stays there.
  const grown = useContext(WidgetContext)?.grown
  useLayoutEffect(() => { grown?.() }, [grown, previews])
  const waiting = post.state === 'waiting'
  return <>
    {post.reason && <p className="chat-card-reason">{post.reason}</p>}
    {drawing.app && <div className={previews ? 'post-previews' : 'post-previews post-previews-waiting'} aria-hidden={!previews}>
      <AppWidget app={drawing.app} place={'post/' + post.id} input={drawing.input} flush onSaving={drawing.onSaving} onProblem={drawing.onProblem} /></div>}
    {previews ? chosen(post).filter(target => target.problem).map(target => <small key={target.connection} className="post-problem">{target.network}: {t(target.problem!.text, target.problem!.values)}</small>) : form ? <Editor state={state} form={form} userId={userId} /> : <>
      {(post.targets.some(target => !target.own) || !post.targets.length) && post.text && <p className="post-text">{post.text}</p>}
      <Pictures post={post} userId={userId} />
      <ul className="post-networks">{post.targets.map(target => <Network key={target.connection} target={target} state={state} />)}</ul>
    </>}
    {drawing.drawn && !form && <button type="button" className="text-button post-as-text" disabled={busy} onClick={() => drawing.showText(previews)}>{t(previews ? 'Show as text' : 'Show previews')}</button>}
    {waiting && <small>{t('Nothing is posted until you press Post.')}</small>}
    {error && <div role="alert" className="feedback">{t(error)}</div>}
    {waiting && <div className="chat-card-actions">
      {form
        ? <><button type="button" className="model-secondary" disabled={busy} onClick={state.cancel}>{t('Cancel')}</button>
          <button type="button" className="model-secondary" disabled={busy} onClick={state.save}>{t('Save')}</button></>
        : <><button type="button" className="model-secondary" disabled={busy} onClick={state.refuse}>{t('Don’t post')}</button>
          {!previews && <button type="button" className="model-secondary" disabled={busy} onClick={state.edit}><Pencil size={14} aria-hidden="true" /> {t('Edit')}</button>}</>}
      <button type="button" className="primary-button" disabled={busy || !form && !canPost(post)} onClick={state.send}>{form ? t('Post') : postLabel(post, t)}</button>
    </div>}
  </>
}

function Problem({ target }: { target: PostTarget }) {
  const { t } = useLocale()
  return target.problem ? <small className="post-problem">{t(target.problem.text, target.problem.values)}</small> : null
}

const NetworkName = ({ target }: { target: PostTarget }) => <><Logo id={target.service} size={17} /><strong>{target.network}</strong> <span>{target.handle || target.name}</span></>

function Network({ target, state }: { target: PostTarget; state: Post }) {
  const { t } = useLocale(), { busy, settle } = state
  const waiting = target.state === 'waiting'
  return <li role="group" aria-label={target.network} aria-live="polite">
    <div className="post-network">
      {waiting ? <label><input type="checkbox" checked={target.on} disabled={busy} onChange={() => state.tick(target.connection)} /><NetworkName target={target} /></label> : <span><NetworkName target={target} /></span>}
      {waiting ? target.on && <small className={target.length > target.limit ? 'post-problem' : undefined}>{target.length} / {target.limit}</small>
        : target.state === 'posted' ? <small><Check size={13} aria-hidden="true" /> {t('Posted')}</small>
          : target.state === 'pending' || target.state === 'posting' ? <small><LoaderCircle size={13} className="spinner" aria-hidden="true" /> {t('Posting…')}</small>
            : target.state !== 'left' && <small>{t(target.state === 'failed' ? 'Not posted' : 'Maybe posted')}</small>}
    </div>
    {target.on && target.own && <p className="post-text">{target.text}</p>}
    {target.on && target.link && <small className="post-link">{target.link.title}</small>}
    {target.on && <Problem target={target} />}
    {target.url && <div className="chat-card-links"><a href={target.url} target="_blank" rel="noreferrer">{t('Open')}<ExternalLink size={12} aria-hidden="true" /></a></div>}
    {target.state === 'unclear' && <small>{t('Look whether it is there before you post it again.')}</small>}
    {(target.state === 'failed' || target.state === 'unclear') && <div className="chat-card-links">
      {target.state === 'unclear' && <button type="button" disabled={busy} onClick={() => settle(target.connection, 'posted')}>{t('It’s there')}</button>}
      <button type="button" disabled={busy} onClick={() => settle(target.connection, 'retry')}>{t(target.state === 'failed' ? 'Try again' : 'Post again')}</button>
      <button type="button" disabled={busy} onClick={() => settle(target.connection, 'leave')}>{t('Leave it')}</button>
    </div>}
  </li>
}

function Editor({ state: { post, busy, change }, form, userId }: { state: Post; form: PostForm; userId: string }) {
  const { t } = useLocale()
  const text = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { text.current?.focus() }, [])
  const rows = (value: string) => Math.min(16, Math.max(4, value.split('\n').length + 1))
  const set = (connection: string, patch: Partial<PostForm['targets'][number]>) => change({ targets: form.targets.map(target => target.connection === connection ? { ...target, ...patch } : target) })
  return <div className="draft-fields">
    <label>{t('Text')}<textarea ref={text} aria-label={t('Text')} rows={rows(form.text)} value={form.text} disabled={busy} onChange={event => change({ text: event.target.value })} /></label>
    {form.pictures.map(picture => <div key={picture.hash} className="post-picture-field">
      <Picture id={pictureOf(post, picture.hash)} alt={picture.alt} userId={userId} />
      <label>{t('What the picture shows')}<textarea rows={2} value={picture.alt} disabled={busy} onChange={event => change({ pictures: form.pictures.map(item => item.hash === picture.hash ? { ...item, alt: event.target.value } : item) })} /></label>
      <button type="button" className="text-button" disabled={busy} onClick={() => change({ pictures: form.pictures.filter(item => item.hash !== picture.hash) })}>{t('Remove')}</button>
    </div>)}
    <ul className="post-networks">{post.targets.map(target => {
      const item = form.targets.find(one => one.connection === target.connection)
      if (!item) return null
      const length = Array.from(item.text ?? form.text).length
      return <li key={target.connection} role="group" aria-label={target.network}>
        <div className="post-network">
          <label><input type="checkbox" checked={item.on} disabled={busy} onChange={() => set(target.connection, { on: !item.on })} /><NetworkName target={target} /></label>
          {item.on && <small className={length > target.limit ? 'post-problem' : undefined}>{length} / {target.limit}</small>}
        </div>
        {item.on && item.text !== null && <textarea aria-label={t('Text for {network}', { network: target.network })} rows={rows(item.text)} value={item.text} disabled={busy} onChange={event => set(target.connection, { text: event.target.value })} />}
        {item.on && <button type="button" className="text-button" disabled={busy} onClick={() => set(target.connection, { text: item.text === null ? form.text : null })}>{item.text === null ? t('Write another text for {network}', { network: target.network }) : t('Use the same text')}</button>}
      </li>
    })}</ul>
  </div>
}

/** The prepared picture for the original one: the first network that has them all, in the same order. */
function pictureOf(post: SavedPost, hash: string) {
  const index = post.pictures.findIndex(picture => picture.hash === hash)
  return post.targets.find(target => target.pictures.length === post.pictures.length)?.pictures[index]?.id
}

function Pictures({ post, userId }: { post: SavedPost; userId: string }) {
  if (!post.pictures.length) return null
  return <div className="post-pictures">{post.pictures.map(picture => <Picture key={picture.hash} id={pictureOf(post, picture.hash)} alt={picture.alt} userId={userId} />)}</div>
}

function Picture({ id, alt, userId }: { id?: string; alt: string; userId: string }) {
  const [address, setAddress] = useState('')
  useEffect(() => {
    if (!id) return
    const stop = new AbortController()
    let made = ''
    void fetchPicture(userId, postPicture(id, 320), stop.signal).then(blob => {
      if (!stop.signal.aborted) setAddress(made = URL.createObjectURL(blob))
    }, () => {})
    return () => { stop.abort(); if (made) URL.revokeObjectURL(made) }
  }, [id, userId])
  return address ? <img className="post-picture" src={address} alt={alt} title={alt} /> : <span className="post-picture" role="img" aria-label={alt} />
}

/** What stays at the place where Kami wrote the post: where it can be seen. */
export function FinishedPost({ id }: { id: string }) {
  const { t } = useLocale(), post = useFinishedPost(id)
  const posted = post && chosen(post).filter(target => target.state === 'posted')
  if (!post || !posted?.length) return null
  return <CardFrame icon={<Check size={17} />} title={t('Posted')}>
    <p className="post-text">{posted.length === 1 ? posted[0].text : post.text}</p>
    <div className="chat-card-links">{posted.map(target => target.url
      ? <a key={target.connection} href={target.url} target="_blank" rel="noreferrer"><Logo id={target.service} size={14} />{target.network}<ExternalLink size={12} aria-hidden="true" /></a>
      : <span key={target.connection}><Logo id={target.service} size={14} /> {target.network}</span>)}</div>
  </CardFrame>
}
