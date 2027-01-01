import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Download, LoaderCircle, MessageCircle, X } from 'lucide-react'
import { request } from '../api/controller'
import { FileIcon } from '../files/FileIcon'
import { useLocale } from '../locale'
import type { About } from '../chat/about'
import { deskText } from '../layout/deskText'
import { useChief } from '../bots/chief'
import { previewOf } from './documents'
import { documentFile, saveFile } from './download'
import type { EditorWords, MarkdownEditorHandle } from './editor/MarkdownEditor'
import { editorWords } from './editor/words'
import { openDocument, useOpenedDocument, type OpenedDocument } from './open'
import { documentTitle, savingLabel, type SavedText } from './text'
import { useDocumentText } from './useDocumentText'
import './editor/editor.css'
import './documents.css'

const MarkdownEditor = lazy(() => import('./editor/MarkdownEditor').then(module => ({ default: module.MarkdownEditor })))
const awake = () => !document.hidden

/** The one place where documents open, over the chat or the list that they were opened from. */
export function DocumentHost({ userId, ask }: { userId: string; ask: (about: About) => void }) {
  const opened = useOpenedDocument()
  useEffect(() => () => openDocument(), [userId])
  return opened && <DocumentViewer key={opened.id} userId={userId} item={opened} ask={ask} />
}

type Leave = { current: () => Promise<boolean> }
function DocumentViewer({ userId, item, ask }: { userId: string; item: OpenedDocument; ask: (about: About) => void }) {
  const dialog = useRef<HTMLDialogElement>(null), leave: Leave = useRef(async () => true)
  useEffect(() => { dialog.current?.showModal() }, [])
  // It closes when all is saved. The dialog itself then does the rest.
  const close = async () => { if (await leave.current()) dialog.current?.close() }
  return <dialog ref={dialog} className="document-viewer" aria-label={documentTitle(item.name)} onClose={() => openDocument()} onCancel={event => { event.preventDefault(); void close() }}
    onClick={event => { if (event.target === dialog.current) void close() }}>
    <DocumentPane userId={userId} item={item} leave={leave} close={() => dialog.current?.close()} onClose={() => void close()} ask={about => void leave.current().then(left => { if (left) { dialog.current?.close(); ask(about) } })} />
  </dialog>
}

/** A document with what can be done to it. In the viewer it also has its name and can be closed. `leave` saves what was written. */
export function DocumentPane({ userId, item, leave, close, onClose, ask }: { userId: string; item: OpenedDocument; leave: Leave; /** Closes it at once. */ close: () => void; onClose?: () => void; ask: (about: About) => void }) {
  const { t } = useLocale(), [status, setStatus] = useState<ReactNode>(), [failed, setFailed] = useState(false)
  const about = (quote?: string): About => ({ kind: 'document', name: item.name, path: item.path, quote })
  const download = async () => {
    setFailed(false)
    try { await leave.current(); saveFile(await documentFile(userId, item), item.name) } catch { setFailed(true) }
  }
  const kind = previewOf(item)
  return <div className="document-pane">
    <header>{onClose && <><FileIcon name={item.name} /><h2 title={item.path}>{documentTitle(item.name)}</h2></>}<small role="status">{failed ? t('File unavailable.') : status}</small>
      <button type="button" className="icon-button" aria-label={t('Discuss')} title={t('Discuss')} onClick={() => ask(about())}><MessageCircle size={18} /></button>
      <button type="button" className="icon-button" aria-label={t('Download')} title={t('Download')} onClick={() => void download()}><Download size={18} /></button>
      {onClose && <button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} onClick={onClose}><X size={19} /></button>}</header>
    {kind === 'markdown' ? <Written userId={userId} item={item} leave={leave} onStatus={setStatus} close={close} ask={quote => ask(about(quote))} /> : <Shown userId={userId} item={item} image={kind === 'image'} ask={quote => ask(about(quote))} />}
  </div>
}

function Written({ userId, item, leave, onStatus, close, ask }: { userId: string; item: OpenedDocument; ask: (quote?: string) => void; leave: Leave; onStatus: (status: ReactNode) => void; close: () => void }) {
  const { t, language } = useLocale(), { called } = useChief(), editor = useRef<MarkdownEditorHandle>(null)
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
      <MarkdownEditor ref={editor} text={state.text} load={state.load} words={words} onChange={document.write} onOpenLink={href => window.open(href, '_blank', 'noopener,noreferrer')}
        showChanges={state.before !== undefined} passage={{ label: deskText(language, 'askAbout', { name: called }), onAsk: ask }} />
    </Suspense>
    {state.before !== undefined && <div className="document-changed" role="status"><span>{deskText(language, 'changedNow')}</span>
      <button type="button" className="model-secondary" onClick={document.undo}>{t('Undo')}</button><button type="button" className="primary-button" onClick={document.accept}>{deskText(language, 'keepChange')}</button></div>}
  </>
}

/** A picture, or a text that is only read. */
function Shown({ userId, item, image, ask }: { userId: string; item: OpenedDocument; image: boolean; ask: (quote: string) => void }) {
  const { t, language } = useLocale(), { called } = useChief(), page = useRef<HTMLDivElement>(null), [picked, setPicked] = useState<{ text: string; left: number; top: number }>()
  const [text, setText] = useState<string>(), [href, setHref] = useState(''), [failed, setFailed] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    let made = ''
    void documentFile(userId, item, abort.signal, image ? 1600 : undefined).then(async blob => {
      if (!image) { const content = await blob.text(); if (!abort.signal.aborted) setText(content); return }
      if (!abort.signal.aborted) setHref(made = URL.createObjectURL(blob))
    }).catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => { abort.abort(); if (made) URL.revokeObjectURL(made) }
  }, [userId, item, image])
  return failed ? <p className="document-note" role="alert">{t('File unavailable.')}</p>
    : href ? <div className="document-shown"><img src={href} alt={item.name} onError={() => { setHref(''); setFailed(true) }} /></div>
    : text === undefined ? <LoaderCircle className="spinner board-loading" /> : <div ref={page} className="document-shown" onMouseUp={() => requestAnimationFrame(() => {
      const selection = window.getSelection(), quote = selection?.toString().trim()
      if (!quote || !page.current?.contains(selection!.anchorNode)) { setPicked(undefined); return }
      const box = selection!.getRangeAt(0).getBoundingClientRect(), around = page.current.getBoundingClientRect()
      setPicked({ text: quote, left: Math.min(box.left - around.left, around.width - 130), top: box.bottom - around.top + page.current.scrollTop + 6 })
    })}><pre>{text}</pre>{picked && <button type="button" className="editor-ask" style={{ left: picked.left, top: picked.top }} onMouseDown={event => event.preventDefault()} onClick={() => { ask(picked.text); setPicked(undefined) }}>{deskText(language, 'askAbout', { name: called })}</button>}</div>
}
