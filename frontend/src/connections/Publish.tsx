import { ExternalLink, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { connectionsAPI } from '../api/connections'
import { publicationPath } from '../api/connectionCalls'
import { APIError } from '../api/controller'
import { saveFile } from '../documents/download'
import { useLocale } from '../locale'
import './publish.css'
import { usePublish } from './usePublish'

const detail = (error: unknown) => error instanceof APIError ? (error.details as { message?: string } | undefined)?.message : undefined

/** Shows the owner all that goes out before their plugin is published. */
export function Publish({ userId, id, name, onClose }: { userId: string; id: string; name: string; onClose: () => void }) {
  const { language } = useLocale(), dialog = useRef<HTMLDialogElement>(null)
  const state = usePublish(useMemo(() => connectionsAPI(userId), [userId]), id, language, detail), { publication, word } = state
  useEffect(() => { dialog.current?.showModal() }, [])
  const file = () => state.run(async () => {
    const response = await fetch(publicationPath(id, state.publisher.trim(), true), { headers: { 'X-User-ID': userId } })
    if (!response.ok) throw new APIError(response.status, '', await response.json().catch(() => undefined))
    saveFile(await response.blob(), `${id}-${publication!.version}.zip`)
  })
  return <dialog ref={dialog} className="publish-dialog" aria-labelledby="publish-title" onClose={onClose}>
    {state.url ? <>
      <h2 id="publish-title">{word('sent')}</h2>
      <p>{word('sentText', { name })}</p>
      <div className="publish-actions"><button type="button" className="model-secondary" onClick={() => dialog.current?.close()}>{word('close')}</button>
        <a className="account-submit" href={state.url} target="_blank" rel="noreferrer">{word('open')}<ExternalLink size={14} aria-hidden="true" /></a></div>
    </> : <>
      <h2 id="publish-title">{name}</h2>
      <p>{word('intro', { name })}</p>
      {!publication && !state.error && <p role="status">{word('loading')}</p>}
      {publication && <div className="publish-body">
        <label className="publish-name">{word('name')}<input value={state.publisher} placeholder={word('namePlaceholder')} maxLength={80} onChange={event => state.setPublisher(event.target.value)} /></label>
        {publication.findings.length > 0 ? <section className="publish-findings"><h3><TriangleAlert size={15} aria-hidden="true" />{word('looks')}</h3>
          <ul>{publication.findings.map((item, index) => <li key={index}><strong>{word(item.kind)}</strong> <code>{item.text}</code><span>{item.file}, {word('line', { line: item.line })}</span></li>)}</ul>
          <label><input type="checkbox" checked={state.seen} onChange={event => state.setSeen(event.target.checked)} />{word('seen')}</label>
        </section> : <p className="publish-clean">{word('clean')}</p>}
        {publication.problem && <p className="account-error" role="alert">{word('problem')} {publication.problem}</p>}
        <h3>{word('files')}</h3>
        <ul className="publish-files">{publication.files.map(item => <li key={item.name}>{item.text ? <details><summary>{item.name}</summary><pre tabIndex={0}>{item.text}</pre></details> : item.name}</li>)}</ul>
      </div>}
      {state.error && <p className="account-error" role="alert">{state.error}</p>}
      {publication && <p>{publication.account ? word('sendHint', { account: publication.account }) : word('byHand')}</p>}
      <div className="publish-actions"><button type="button" className="model-secondary" onClick={() => dialog.current?.close()}>{word('close')}</button>
        {publication && <button type="button" className={publication.account ? 'model-secondary' : 'account-submit'} disabled={!state.ready} onClick={() => { void file() }}>{word('download')}</button>}
        {publication?.account && <button type="button" className="account-submit" disabled={!state.ready} onClick={() => { void state.send() }}>{word('send')}</button>}
        {publication && !publication.account && <a className="model-secondary" href={publication.page} target="_blank" rel="noreferrer">{word('page')}<ExternalLink size={14} aria-hidden="true" /></a>}
      </div>
    </>}
  </dialog>
}
