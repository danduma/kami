import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Download, LoaderCircle, MessageCircle, X } from 'lucide-react'
import { request } from '../api/controller'
import { FileIcon } from '../files/FileIcon'
import { useLocale } from '../locale'
import { documentMessage, previewOf } from './documents'
import { documentFile, saveFile } from './download'
import type { EditorWords, MarkdownEditorHandle } from './editor/MarkdownEditor'
import { editorWords } from './editor/words'
import { openDocument, useOpenedDocument, type OpenedDocument } from './open'
import { documentTitle, savingLabel, type SavedText } from './text'
import { useDocumentText } from './useDocumentText'
import './documents.css'

const MarkdownEditor = lazy(() => import('./editor/MarkdownEditor').then(module => ({ default: module.MarkdownEditor })))
const awake = () => !document.hidden

/** The one place where documents open, over the chat or the list that they were opened from. */
export function DocumentHost({ userId, ask }: { userId: string; ask: (text: string) => void }) {
  const opened = useOpenedDocument()
  useEffect(() => () => openDocument(), [userId])
  return opened && <DocumentViewer key={opened.id} userId={userId} item={opened} ask={ask} />
}

function DocumentViewer({ userId, item, ask }: { userId: string; item: OpenedDocument; ask: (text: string) => void }) {
  const { t } = useLocale(), dialog = useRef<HTMLDialogElement>(null), leave = useRef<() => Promise<boolean>>(async () => true)
  const [status, setStatus] = useState<ReactNode>(), [failed, setFailed] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  // It closes when all is saved. The dialog itself then does the rest.
  const close = async () => { if (await leave.current()) dialog.current?.close() }
  const download = async () => {
    setFailed(false)
    try { await leave.current(); saveFile(await documentFile(userId, item), item.name) } catch { setFailed(true) }
  }
  const kind = previewOf(item)
  return <dialog ref={dialog} className="document-viewer" aria-label={documentTitle(item.name)} onClose={() => openDocument()} onCancel={event => { event.preventDefault(); void close() }}
    onClick={event => { if (event.target === dialog.current) void close() }}>
    <div>
      <header><FileIcon name={item.name} /><h2 title={item.path}>{documentTitle(item.name)}</h2><small role="status">{failed ? t('File unavailable.') : status}</small>
        <button type="button" className="icon-button" aria-label={t('Discuss')} title={t('Discuss')} onClick={() => void leave.current().then(left => { if (left) { dialog.current?.close(); ask(documentMessage({ ...item, updatedAt: 0 })) } })}><MessageCircle size={18} /></button>
        <button type="button" className="icon-button" aria-label={t('Download')} title={t('Download')} onClick={() => void download()}><Download size={18} /></button>
        <button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} onClick={() => void close()}><X size={19} /></button></header>
      {kind === 'markdown' ? <Written userId={userId} item={item} leave={leave} onStatus={setStatus} close={() => dialog.current?.close()} /> : <Shown userId={userId} item={item} image={kind === 'image'} />}
    </div>
  </dialog>
}

function Written({ userId, item, leave, onStatus, close }: { userId: string; item: OpenedDocument; leave: { current: () => Promise<boolean> }; onStatus: (status: ReactNode) => void; close: () => void }) {
  const { t } = useLocale(), editor = useRef<MarkdownEditorHandle>(null)
  const call = useCallback((path: string, body?: { version: string; text: string }) => request<SavedText>(path, body && { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, userId), [userId])
  const { document, state } = useDocumentText(item.id, call, awake)
  const [wrote, setWrote] = useState(false), [stuck, setStuck] = useState(false)
  const words = useMemo(() => Object.fromEntries(editorWords.map(word => [word, t(word)])) as EditorWords, [t])
  leave.current = async () => {
    editor.current?.flush()
    const saved = await document.save()
    setStuck(!saved)
    return saved
  }
  useEffect(() => { if (state.saving === 'saved') setStuck(false); else setWrote(true) }, [state.saving])
  useEffect(() => onStatus(wrote && t(savingLabel[state.saving])), [onStatus, t, wrote, state.saving])
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => { editor.current?.flush(); if (document.get().saving !== 'saved') { void document.save(); event.preventDefault() } }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [document])
  if (state.phase === 'missing') return <p className="document-note" role="alert">{t('File unavailable.')} <button type="button" className="text-button" onClick={() => void document.retry()}>{t('Retry')}</button></p>
  if (state.phase === 'loading') return <LoaderCircle className="spinner board-loading" />
  return <>
    {state.saving === 'changed' ? <div className="document-choice" role="alert"><p>{t('This document was changed while you were writing in it.')}</p>
      <button type="button" onClick={() => document.keep('theirs')}>{t('Use the other version')}</button><button type="button" onClick={() => document.keep('mine')}>{t('Keep mine')}</button></div>
      : stuck && <div className="document-choice" role="alert"><p>{t('Your last changes are not saved.')}</p>
        <button type="button" onClick={close}>{t('Close anyway')}</button><button type="button" onClick={() => void leave.current()}>{t('Retry')}</button></div>}
    <Suspense fallback={<LoaderCircle className="spinner board-loading" />}>
      <MarkdownEditor ref={editor} text={state.text} load={state.load} words={words} onChange={document.write} onOpenLink={href => window.open(href, '_blank', 'noopener,noreferrer')} />
    </Suspense>
  </>
}

/** A picture, or a text that is only read. */
function Shown({ userId, item, image }: { userId: string; item: OpenedDocument; image: boolean }) {
  const { t } = useLocale()
  const [text, setText] = useState<string>(), [href, setHref] = useState(''), [failed, setFailed] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    let made = ''
    void documentFile(userId, item, abort.signal).then(async blob => {
      if (!image) { const content = await blob.text(); if (!abort.signal.aborted) setText(content); return }
      if (!abort.signal.aborted) setHref(made = URL.createObjectURL(blob))
    }).catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => { abort.abort(); if (made) URL.revokeObjectURL(made) }
  }, [userId, item, image])
  return failed ? <p className="document-note" role="alert">{t('File unavailable.')}</p>
    : href ? <div className="document-shown"><img src={href} alt={item.name} onError={() => { setHref(''); setFailed(true) }} /></div>
    : text === undefined ? <LoaderCircle className="spinner board-loading" /> : <div className="document-shown"><pre>{text}</pre></div>
}
