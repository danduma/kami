import { useCallback, useEffect, useState } from 'react'
import { RowsSkeleton } from '../layout/Skeleton'
import { Download, ExternalLink, LoaderCircle, MessageCircle } from 'lucide-react'
import { fetchDocument, request } from '../api/controller'
import { FileIcon } from '../files/FileIcon'
import { useLocale } from '../locale'
import { byTopic } from '../topics/filter'
import { TopicFilter } from '../topics/TopicFilter'
import { useChief } from '../bots/chief'
import { documentLink, documentMessage, locationNames, previewOf, type DocumentsPage, type KamiDocument } from './documents'
import { saveFile } from './download'
import { openDocument } from './open'
import { documentTitle } from './text'
import { useDocuments } from './useDocuments'
import './documents.css'

type Props = { userId: string; chatTitle: (id: string) => string | undefined; onChat: (id: string) => void; ask: (text: string) => void; onConnections: () => void }
const awake = () => !document.hidden

/** What Kami made and the files of connected accounts, the newest first. */
export function DocumentsView({ userId, chatTitle, onChat, ask, onConnections }: Props) {
  const { t, language } = useLocale(), { called } = useChief()
  const [place, setPlace] = useState('')
  const read = useCallback((path: string, init?: RequestInit) => request<DocumentsPage>(path, init, userId), [userId])
  const { documents, locations, error, load, more, loadingMore } = useDocuments(read, place, awake)
  const [topic, setTopic] = useState<string>()
  const [busy, setBusy] = useState(''), [failed, setFailed] = useState('')

  async function download(item: KamiDocument) {
    setBusy(item.id); setFailed('')
    try {
      saveFile(await fetchDocument(userId, item.id), item.name)
    } catch { setFailed(item.id) } finally { setBusy('') }
  }
  const names = locationNames(locations ?? []), location = locations?.find(row => row.id === place)
  // Its account was disconnected.
  useEffect(() => { if (locations && place && place !== 'all' && !location) setPlace('') }, [locations, place, location])
  const rows = place ? documents ?? [] : byTopic(documents ?? [], topic)
  const troubled = (locations ?? []).filter(row => row.problem && (place === 'all' || place === row.id))
  return <div className="board page-enter documents">
    <header className="board-head"><h1>{t('Documents')}</h1></header>
    {!!locations?.length && <div className="topic-filter" role="group" aria-label={t('Show documents from')}>
      {[['', t('Made by {name}', { name: called })], ['all', t('All')], ...names].map(([id, name]) => <button key={id} type="button" aria-pressed={place === id} title={name} onClick={() => setPlace(id)}>{name}</button>)}
    </div>}
    {!place && <TopicFilter topic={topic} onTopic={setTopic} />}
    {troubled.map(row => <p key={row.id} className="feedback" role="status">{t('{name} could not be updated.', { name: names.get(row.id)! })} <button type="button" className="text-button" onClick={onConnections}>{t('Connections')}</button></p>)}
    {error && <p className="feedback" role="alert">{t(error)} <button type="button" className="text-button" onClick={() => void load()}>{t('Retry')}</button></p>}
    {!documents ? !error && <RowsSkeleton rows={7} /> : <>
      {!rows.length && <p className="board-empty">{t(place ? location?.updating ? 'Updating…' : 'No files here yet.' : topic ? 'No documents in this topic yet.' : 'Nothing here yet. Files that Kami makes for you appear here.')}</p>}
      <ul className="board-list">{rows.map(item => <li key={item.id} className="document-row">
        {item.location ? <ConnectedFile item={item} place={names.get(item.location) ?? ''} /> : <button type="button" className="document-open" disabled={busy === item.id} title={item.path} onClick={() => previewOf(item) ? openDocument(item) : void download(item)}>
          <FileIcon name={item.name} />
          <span><strong>{documentTitle(item.name)}</strong>{item.description && <small>{item.description}</small>}
            <small className="document-when">{new Date(item.updatedAt).toLocaleString(language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
            {failed === item.id && <small role="alert">{t('File unavailable.')}</small>}</span>
        </button>}
        {item.chat && <button type="button" className="text-button document-chat" aria-label={t('Open chat') + ': ' + (chatTitle(item.chat) || item.chatTitle || t('Chats'))} title={t('Open chat')} onClick={() => onChat(item.chat!)}>{chatTitle(item.chat) || item.chatTitle || t('Open chat')}</button>}
        <button type="button" className="icon-button" aria-label={t('Discuss') + ': ' + item.name} title={t('Discuss')} onClick={() => ask(documentMessage(item, names.get(item.location ?? '')))}><MessageCircle size={17} /></button>
        {!item.location && <button type="button" className="icon-button" disabled={busy === item.id} aria-label={t('Download') + ': ' + item.name} title={t('Download')} onClick={() => void download(item)}>{busy === item.id ? <LoaderCircle size={17} className="spinner" /> : <Download size={17} />}</button>}
      </li>)}</ul>
      {more && <button type="button" className="text-button" disabled={loadingMore} onClick={() => void more()}>{t(loadingMore ? 'Loading…' : 'Load more')}</button>}
      {locations && !locations.length && <button type="button" className="text-button documents-connect" onClick={onConnections}>{t('Connect Google Drive or OneDrive')}</button>}
    </>}
  </div>
}

/** Opens at its service, in another tab. */
function ConnectedFile({ item, place }: { item: KamiDocument; place: string }) {
  const { t, language } = useLocale(), link = documentLink(item)
  const about = [place, item.author, item.updatedAt ? new Date(item.updatedAt).toLocaleString(language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''].filter(Boolean).join(' · ')
  const content = <><FileIcon name={item.name} /><span><strong>{item.name}</strong><small className="document-when">{about}</small></span>{link && <ExternalLink className="document-away" size={15} aria-hidden="true" />}</>
  return link ? <a className="document-open" href={link} target="_blank" rel="noreferrer" title={t('Open in {name}', { name: place })}>{content}</a> : <div className="document-open">{content}</div>
}
