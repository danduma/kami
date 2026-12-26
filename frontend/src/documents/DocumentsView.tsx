import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, LoaderCircle, MessageCircle, X } from 'lucide-react'
import { fetchDocument, request } from '../api/controller'
import { MarkdownText } from '../chat/MarkdownText'
import { FileIcon } from '../files/FileIcon'
import { useLocale } from '../locale'
import { byTopic } from '../topics/filter'
import { TopicFilter } from '../topics/TopicFilter'
import { documentMessage, previewOf, type DocumentsPage, type KamiDocument } from './documents'
import { useDocuments } from './useDocuments'
import './documents.css'

type Props = { userId: string; chatTitle: (id: string) => string | undefined; onChat: (id: string) => void; ask: (text: string) => void }
const awake = () => !document.hidden

/** What Kami made, from every chat, the newest first. */
export function DocumentsView({ userId, chatTitle, onChat, ask }: Props) {
  const { t, language } = useLocale()
  const read = useCallback((path: string, init?: RequestInit) => request<DocumentsPage>(path, init, userId), [userId])
  const { documents, error, load, more, loadingMore } = useDocuments(read, awake)
  const [topic, setTopic] = useState<string>(), [shown, setShown] = useState<KamiDocument>()
  const [busy, setBusy] = useState(''), [failed, setFailed] = useState('')

  async function download(item: KamiDocument) {
    setBusy(item.id); setFailed('')
    try {
      const href = URL.createObjectURL(await fetchDocument(userId, item.id))
      const link = document.createElement('a')
      link.href = href
      link.download = item.name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch { setFailed(item.id) } finally { setBusy('') }
  }
  const rows = byTopic(documents ?? [], topic)
  return <div className="board page-enter documents">
    <header className="board-head"><h1>{t('Documents')}</h1></header>
    <TopicFilter topic={topic} onTopic={setTopic} />
    {error && <p className="feedback" role="alert">{t(error)} <button type="button" className="text-button" onClick={() => void load()}>{t('Retry')}</button></p>}
    {!documents ? !error && <LoaderCircle className="spinner board-loading" /> : <>
      {!rows.length && <p className="board-empty">{t(topic ? 'No documents in this topic yet.' : 'Nothing here yet. Files that Kami makes for you appear here.')}</p>}
      <ul className="board-list">{rows.map(item => <li key={item.id} className="document-row">
        <button type="button" className="document-open" disabled={busy === item.id} title={item.path} onClick={() => previewOf(item) ? setShown(item) : void download(item)}>
          <FileIcon name={item.name} />
          <span><strong>{item.name}</strong>{item.description && <small>{item.description}</small>}
            <small className="document-when">{new Date(item.updatedAt).toLocaleString(language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
            {failed === item.id && <small role="alert">{t('File unavailable.')}</small>}</span>
        </button>
        {item.chat && <button type="button" className="text-button document-chat" aria-label={t('Open chat') + ': ' + (chatTitle(item.chat) || item.chatTitle || t('Chats'))} title={t('Open chat')} onClick={() => onChat(item.chat!)}>{chatTitle(item.chat) || item.chatTitle || t('Open chat')}</button>}
        <button type="button" className="icon-button" aria-label={t('Discuss') + ': ' + item.name} title={t('Discuss')} onClick={() => ask(documentMessage(item))}><MessageCircle size={17} /></button>
        <button type="button" className="icon-button" disabled={busy === item.id} aria-label={t('Download') + ': ' + item.name} title={t('Download')} onClick={() => void download(item)}>{busy === item.id ? <LoaderCircle size={17} className="spinner" /> : <Download size={17} />}</button>
      </li>)}</ul>
      {more && <button type="button" className="text-button" disabled={loadingMore} onClick={() => void more()}>{t(loadingMore ? 'Loading…' : 'Load more')}</button>}
    </>}
    {shown && <Preview key={shown.id} userId={userId} item={shown} close={() => setShown(undefined)} download={() => void download(shown)} />}
  </div>
}

function Preview({ userId, item, close, download }: { userId: string; item: KamiDocument; close: () => void; download: () => void }) {
  const { t } = useLocale()
  const dialog = useRef<HTMLDialogElement>(null)
  const kind = previewOf(item)
  const [text, setText] = useState<string>(), [image, setImage] = useState(''), [failed, setFailed] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    const abort = new AbortController()
    let href = ''
    void fetchDocument(userId, item.id, abort.signal).then(async blob => {
      if (kind !== 'image') { const content = await blob.text(); if (!abort.signal.aborted) setText(content); return }
      if (abort.signal.aborted) return
      href = URL.createObjectURL(blob)
      setImage(href)
    }).catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => { abort.abort(); if (href) URL.revokeObjectURL(href) }
  }, [userId, item.id, kind])
  return <dialog ref={dialog} className="board-dialog document-preview" aria-label={item.name} onClose={close} onClick={event => { if (event.target === dialog.current) dialog.current?.close() }}>
    <div className="board-dialog-body"><header><h2>{item.name}</h2><span>
      <button type="button" className="icon-button" aria-label={t('Download')} title={t('Download')} onClick={download}><Download size={18} /></button>
      <button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} onClick={() => dialog.current?.close()}><X size={18} /></button></span></header>
      {failed ? <p className="feedback" role="alert">{t('File unavailable.')}</p>
        : image ? <img src={image} alt={item.name} onError={() => { setImage(''); setFailed(true) }} />
        : text === undefined ? <LoaderCircle className="spinner board-loading" />
        : kind === 'markdown' ? <div className="markdown"><MarkdownText text={text} /></div> : <pre>{text}</pre>}
    </div>
  </dialog>
}
