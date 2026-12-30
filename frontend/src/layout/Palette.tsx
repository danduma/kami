import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CornerDownLeft, FileText, MessageSquare, Search, Settings2, SquarePen } from 'lucide-react'
import { TopicIcon } from '../topics/TopicIcon'
import { HarnessAvatar } from '../HarnessAvatar'
import { request } from '../api/controller'
import { AppIcon } from '../apps/AppIcon'
import { useKnownApps } from '../apps/placesContext'
import { useChief } from '../bots/chief'
import { documentsAt, previewOf, type DocumentsPage, type KamiDocument } from '../documents/documents'
import { openDocument } from '../documents/open'
import { documentTitle } from '../documents/text'
import { useLocale } from '../locale'
import { settingsGroups, type SettingsPage } from '../settings/groups'
import { useTopics } from '../topics/useTopics'
import { deskText } from './deskText'
import { find, type Findable } from './find'
import { places, type RailPage } from './places'

type Entry = Findable & { key: string; group: string; icon: ReactNode; run: () => void }
type Props = {
  userId: string; mainChat: string; close: () => void
  onChat: (id: string) => void; onPlace: (page: RailPage) => void; onApp: (id: string) => void; onSettings: (page: SettingsPage) => void; onCreate: () => void; onAsk: (text: string) => void
}

/** Finds a chat, place, app, document or setting by its name, and goes there. */
export default function Palette({ userId, mainChat, close, onChat, onPlace, onApp, onSettings, onCreate, onAsk }: Props) {
  const { t, language } = useLocale(), { called } = useChief(), topics = useTopics(), apps = useKnownApps()
  const dialog = useRef<HTMLDialogElement>(null), list = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(''), [active, setActive] = useState(0), [documents, setDocuments] = useState<KamiDocument[]>([])
  useEffect(() => { dialog.current?.showModal() }, [])
  // The rest of the chats, and what Kami made, come while the owner types.
  useEffect(() => {
    if (topics.hasMore) topics.more()
  }, [topics, topics.rows.length, topics.hasMore])
  useEffect(() => {
    const abort = new AbortController()
    void request<DocumentsPage>(documentsAt(), { signal: abort.signal }, userId).then(page => setDocuments(page.documents ?? []), () => {})
    return () => abort.abort()
  }, [userId])

  const all = useMemo(() => {
    const chats = deskText(language, 'chats'), rows: Entry[] = [
      { key: 'main', group: chats, title: called, also: t('Main chat'), icon: <HarnessAvatar className="" size={18} />, run: () => onChat(mainChat) },
      ...topics.active().map(topic => ({ key: 'topic/' + topic.slug, group: chats, title: topic.title, also: t('Topics'), icon: <TopicIcon size={16} />, run: () => onChat(topic.sessionId) })),
      ...topics.rows.filter(row => row.sessionId !== mainChat && !row.isMain && !row.topicChat && row.title).map(row => ({ key: row.sessionId, group: chats, title: row.title!, also: row.topic && topics.title(row.topic), icon: <MessageSquare size={16} />, run: () => onChat(row.sessionId) })),
    ]
    const go: Entry[] = places.filter(place => place.id !== 'chats').map(({ id, label, Icon }) => ({ key: 'place/' + id, group: deskText(language, 'goTo'), title: t(label), icon: <Icon size={16} />, run: () => onPlace(id) }))
    const made: Entry[] = apps.filter(app => app.published).map(app => ({ key: 'app/' + app.id, group: t('Apps'), title: app.title, icon: <AppIcon app={app} size={16} />, run: () => onApp(app.id) }))
    const files: Entry[] = documents.filter(item => previewOf(item)).map(item => ({ key: 'document/' + item.id, group: t('Documents'), title: documentTitle(item.name), also: item.name + ' ' + (item.description ?? ''), icon: <FileText size={16} />, run: () => openDocument(item) }))
    const settings: Entry[] = settingsGroups.flatMap(group => group.pages.map(page => ({ key: 'settings/' + page.id, group: t('Settings'), title: t(page.label), also: t(group.label), icon: <Settings2 size={16} />, run: () => onSettings(page.id) })))
    return { chats: rows, rest: [...go, ...made, ...files, ...settings] }
  }, [language, t, called, mainChat, topics, topics.snapshot(), apps, documents])

  const search = text.trim(), create: Entry = { key: 'create', group: deskText(language, 'actions'), title: t('New chat'), icon: <SquarePen size={16} />, run: onCreate }
  // Without words it offers what one goes back to most.
  const entries = !search ? [...all.chats.slice(0, 8), create, ...all.rest.filter(row => row.key.startsWith('place/'))]
    : [...grouped(find([...all.chats, ...all.rest, create], search)), { key: 'ask', group: deskText(language, 'actions'), title: deskText(language, 'askThis', { name: called, text: search }), icon: <CornerDownLeft size={16} />, run: () => onAsk(search) }]
  const selected = Math.min(active, entries.length - 1)
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [selected, search])
  const choose = (entry: Entry) => { close(); entry.run() }
  return <dialog ref={dialog} className="palette" aria-label={deskText(language, 'search')} onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === dialog.current) close() }}>
    <div className="palette-field"><Search size={17} aria-hidden="true" />
      <input autoFocus role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={'palette-' + selected} aria-autocomplete="list" aria-label={deskText(language, 'search')} placeholder={deskText(language, 'search')} value={text}
        onChange={event => { setText(event.target.value); setActive(0) }} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive((selected + (event.key === 'ArrowDown' ? 1 : entries.length - 1)) % entries.length) }
          if (event.key === 'Enter') { event.preventDefault(); choose(entries[selected]) }
        }} /></div>
    <div ref={list} id="palette-list" className="palette-list" role="listbox" aria-label={deskText(language, 'search')}>
      {entries.map((entry, index) => <div key={entry.key} role="presentation">
        {entries[index - 1]?.group !== entry.group && <h3 role="presentation">{entry.group}</h3>}
        <div id={'palette-' + index} role="option" className="palette-row" aria-selected={index === selected} onPointerMove={() => { if (index !== selected) setActive(index) }} onClick={() => choose(entry)}>
          {entry.icon}<span>{entry.title}</span></div>
      </div>)}
    </div>
  </dialog>
}

/** Entries of one group stand together, the group with the best match first. */
function grouped(entries: Entry[]) {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) groups.set(entry.group, [...groups.get(entry.group) ?? [], entry])
  return [...groups.values()].flat()
}
