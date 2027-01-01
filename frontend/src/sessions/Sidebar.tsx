import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { WaitingList } from '../agents/waiting'
import { SidebarResize } from './SidebarResize'
import { useChief } from '../bots/chief'
import { HarnessAvatar } from '../HarnessAvatar'
import { useLocale } from '../locale'
import { Archive, FolderInput, Layers2, LogOut, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react'
import { TopicIcon } from '../topics/TopicIcon'
import type { SessionRow } from '../api/controller'
import type { TranscriptCache } from '../chat/transcriptCache'
import { topicProblem, type Topic } from '../topics/topic'
import { ChatRow, type Asks, type OpenMenu } from '../topics/ChatRow'
import { MoveDialog, NameDialog } from '../topics/NameDialog'
import { TopicsList } from '../topics/TopicsList'
import { TopicLevel, LevelBack } from '../topics/TopicLevel'
import { ChatListSkeleton } from '../layout/Skeleton'
import { PlacesDock, SidebarName, SidebarTop, type Around } from '../layout/SidebarParts'
import { useDragging } from '../topics/useDragging'
import { useTopics } from '../topics/useTopics'
import '../topics/topics.css'

type Props = {
  waiting: WaitingList
  cache: TranscriptCache
  mainChat: string
  selected?: string
  creating: boolean
  error: string
  needsModel: boolean
  onSettings: () => void
  filesOverlay: boolean
  drawerOpen: boolean
  /** Starts a chat in a topic, or without one a side chat. */
  onCreate: (topic?: string) => void
  onChoose: (id: string) => void
  onDelete: (session: SessionRow) => Promise<boolean>
  onRename: (session: SessionRow, title: string) => Promise<void>
  onArchive: (topic: Topic) => Promise<void>
  onRetry: () => void
  onClose: () => void
  /** On a wide screen the sidebar is the whole navigation: these stand around its chats. */
  wide?: Around
}

type Target = { row: SessionRow; topic?: undefined } | { topic: Topic; row?: undefined }
type ContextMenu = Target & { x: number; y: number; anchor: HTMLElement }
/** What the owner chose to do with a chat or topic, while a dialog asks for the rest. */
type Doing = { kind: 'rename' | 'move' | 'make-topic' | 'delete'; row: SessionRow; anchor: HTMLElement } | { kind: 'rename-topic'; topic: Topic; anchor: HTMLElement } | { kind: 'new-topic'; anchor: HTMLElement }

export function Sidebar(props: Props) {
  const { language, t } = useLocale()
  const { called } = useChief()
  const topics = useTopics()
  useSyncExternalStore(props.waiting.subscribe, props.waiting.get)
  const { wide } = props, running = props.cache.running(), working = (chat: string) => running.includes(chat)
  const asks: Asks = id => props.waiting.asks(id) ?? props.cache.summary(id)?.pending
  const rowTitle = (row: SessionRow) => row.title || t('New chat')
  const [menu, setMenu] = useState<ContextMenu | null>(null)
  const [doing, setDoing] = useState<Doing | null>(null)
  const [problem, setProblem] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const drawerClose = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (props.drawerOpen) drawerClose.current?.focus() // Only a drawer has it.
  }, [props.drawerOpen])

  useEffect(() => {
    if (!menu) return
    const node = menuRef.current!, box = node.getBoundingClientRect()
    node.style.left = Math.max(8, Math.min(menu.x, window.innerWidth - box.width - 8)) + 'px'
    // On a small screen the tabs stand below the list, and above the menu.
    const tabs = document.querySelector('.navigation-rail')?.getBoundingClientRect().top || window.innerHeight
    node.style.top = Math.max(8, Math.min(menu.y, tabs - box.height - 8)) + 'px'
    node.querySelector('button')?.focus()
    function dismiss(event: PointerEvent) {
      if (!node.contains(event.target as Node)) setMenu(null)
    }
    function outsideViewport() { setMenu(null) }
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('resize', outsideViewport)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('resize', outsideViewport)
    }
  }, [menu])

  const menuOf = (target: Target): OpenMenu => (anchor, x, y) => setMenu({ ...target, anchor, x, y })
  function finish() {
    const anchor = doing?.anchor
    setDoing(null)
    requestAnimationFrame(() => (anchor?.isConnected ? anchor : document.querySelector<HTMLElement>('.new-chat'))?.focus())
  }
  async function attempt(action: () => Promise<unknown>, failed: string) {
    setProblem('')
    try { await action() } catch { setProblem(failed) }
  }

  const list = useRef<HTMLDivElement>(null), [landed, setLanded] = useState<{ topic: string }>()
  useDragging(list, {
    topic: (slug, after) => void attempt(() => topics.arrangeTopic(slug, after), 'Could not save the order. Try again.'),
    chat: (id, topic, after) => { setLanded({ topic }); void attempt(() => topics.arrangeChat(id, topic, after), 'Could not save the order. Try again.') },
  })

  // A chat cannot be moved into the topic where it already is.
  const others = (row: SessionRow) => topics.active().filter(topic => topic.slug !== row.topic)
  const chatRow = (row: SessionRow) => <ChatRow key={row.sessionId} id={row.sessionId} line={{ kind: 'chat', id: row.sessionId }} title={rowTitle(row)} {...wide ? { mark: row.app && <Layers2 className="row-kind" size={15} strokeWidth={1.65} aria-hidden="true" /> } : { icon: row.app ? <Layers2 size={16} strokeWidth={1.65} /> : <MessageSquare size={16} strokeWidth={1.65} /> }} selected={row.sessionId === props.selected}
    note={row.title ? undefined : new Date(row.createdAt).toLocaleString(language, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
    asking={asks(row.sessionId)} unread={topics.unread(row.sessionId)} working={working(row.sessionId)} menu={!row.app || row.topic || others(row).length > 0 ? menuOf({ row }) : undefined} onChoose={props.onChoose} />
  const side = topics.side().filter(row => row.sessionId !== props.mainChat)

  // On a wide screen the list goes into a topic that has more chats than its own. It follows the chat on the screen, until the owner
  // goes elsewhere in the list: that holds for as long as the same chat is open. A page beside it changes nothing.
  const lastChat = useRef(props.selected), [went, setWent] = useState<{ chat?: string; topic: string }>()
  if (props.selected) lastChat.current = props.selected
  const chatNow = lastChat.current, wanted = went && went.chat === chatNow ? went.topic : chatNow && topics.topicOf(chatNow)
  if (went && went.chat !== chatNow) setWent(undefined)
  const within = wide && wanted && topics.inside(wanted).length ? topics.active().find(topic => topic.slug === wanted) : undefined, level = within?.slug ?? ''
  const before = useRef({ level, loaded: topics.loaded }), moves = useRef('')
  if (before.current.level !== level) moves.current = before.current.loaded ? level ? ' goes-in' : ' goes-out' : ''
  before.current = { level, loaded: topics.loaded }
  const outside = useRef(0)
  const left = useRef('')
  useLayoutEffect(() => {
    if (wide && list.current) list.current.scrollTop = level ? 0 : outside.current
    // The button that led out of the topic is gone. The keyboard goes on from the topic.
    if (!level && left.current) list.current?.querySelector<HTMLElement>(`[data-line-id="${CSS.escape(left.current)}"] .chat-link`)?.focus({ preventScroll: true })
    left.current = ''
  }, [level])
  function enter(topic: Topic) {
    const there = props.selected && topics.topicOf(props.selected) === topic.slug
    if (there) setWent({ chat: chatNow, topic: topic.slug })
    else props.onChoose(topic.sessionId)
  }
  const leave = () => setWent({ chat: chatNow, topic: '' })
  const back = () => { left.current = level; leave() }
  const error = props.error || (topics.failed ? 'Could not load chats.' : '')

  function menuItem(label: string, icon: ReactNode, action: () => void, danger = false) {
    return <button type="button" role="menuitem" className={danger ? undefined : 'rename-chat-action'} onClick={() => { setMenu(null); action() }}>{icon} {t(label)}</button>
  }
  function chatMenu(row: SessionRow, anchor: HTMLElement) {
    const start = (kind: 'rename' | 'move' | 'make-topic' | 'delete') => () => setDoing({ kind, row, anchor })
    // The chat of an app has the title of the app, and lasts as long.
    return <>
      {!row.app && menuItem('Rename chat', <Pencil size={16} />, start('rename'))}
      {others(row).length > 0 && menuItem('Move to a topic', <FolderInput size={16} />, start('move'))}
      {row.topic ? menuItem('Move out of the topic', <LogOut size={16} />, () => void attempt(() => topics.move(row.sessionId, ''), 'Could not move the chat. Try again.'))
        : !row.app && menuItem('Make this a topic', <TopicIcon size={16} />, start('make-topic'))}
      {!row.app && menuItem('Delete chat', <Trash2 size={16} />, start('delete'), true)}
    </>
  }

  return (
    <>
      {props.drawerOpen && !wide && <button type="button" className="scrim" onClick={props.onClose} aria-label={t('Close chats')} />}
      <aside id="chat-sidebar" className={props.drawerOpen ? 'sidebar drawer-open' : 'sidebar'} aria-label={t('Chats')}
        inert={!props.drawerOpen || props.filesOverlay} aria-hidden={!props.drawerOpen}
        onKeyDown={event => { if (event.key === 'Escape' && !wide && !menu && !doing && !event.defaultPrevented) props.onClose() }}>
        {wide ? <><SidebarTop {...wide} /><div key={level} className={'sidebar-first' + moves.current}>{within ? <LevelBack topic={level} mainChat={props.mainChat} asks={asks} onBack={back} />
          : props.drawerOpen && <SidebarName account={wide.account} creating={props.creating} onCreate={() => props.onCreate()} />}</div></> : <><div className="sidebar-header">
          <h2>{t('Chats')}</h2>
          <button ref={drawerClose} type="button" className="icon-button drawer-close" onClick={props.onClose} aria-label={t('Close chats')}><X size={18} /></button>
        </div>
        <button type="button" className="new-chat" onClick={() => props.onCreate()} disabled={props.creating}>
          <Plus size={18} strokeWidth={1.7} /><span>{t('New chat')}</span>
        </button></>}
        <div ref={list} className="session-list" onScroll={event => { if (!level) outside.current = event.currentTarget.scrollTop }}>
          {error && <p className="sidebar-feedback" role="alert">{t(error)} <button type="button" className="text-button" onClick={props.needsModel ? props.onSettings : () => { topics.refresh(); props.onRetry() }}>{props.needsModel ? t('Open model settings') : t('Retry')}</button></p>}
          {problem && <p className="sidebar-feedback" role="alert">{t(problem)}</p>}
          <div key={level} className={'level' + moves.current}>
          {within ? <TopicLevel topic={within} selected={props.selected} asks={asks} working={working} creating={props.creating} chatRow={chatRow} menu={menuOf({ topic: within })} onChoose={props.onChoose} onNewChat={props.onCreate} /> : <>
          {props.mainChat && <ChatRow id={props.mainChat} title={called} working={working(props.mainChat)} icon={<HarnessAvatar className="main-chat-avatar" size={wide ? 28 : 20} />} selected={props.mainChat === props.selected} asking={asks(props.mainChat)} unread={topics.unread(props.mainChat)} onChoose={props.onChoose} />}
          {!topics.loaded && !error && <ChatListSkeleton main={Boolean(props.mainChat)} />}
          {topics.loaded && <>
            <TopicsList selected={props.selected} landed={landed} asks={asks} working={working} creating={props.creating} chatRow={chatRow} topicMenu={topic => menuOf({ topic })} onEnter={wide && enter} onChoose={props.onChoose}
              onNewTopic={() => setDoing({ kind: 'new-topic', anchor: document.activeElement as HTMLElement })} onNewChat={props.onCreate}
              onBringBack={topic => void attempt(() => topics.archive(topic.slug, false), 'Could not save the topic. Try again.')} />
            <section aria-labelledby="side-heading">
              <div className="section-heading" data-line="side"><h3 id="side-heading">{t('Side chats')}</h3></div>
              {side.map(chatRow)}
              {!side.length && !topics.hasMore && <p className="sidebar-feedback" data-line="other">{t('No side chats yet')}</p>}
            </section>
          </>}
          </>}
          </div>
          {topics.hasMore && <LoadMore key={topics.rows.length} more={topics.more} />}
        </div>
        {wide && <PlacesDock {...wide} onOpen={page => page === 'chats' && wide.page === 'chats' ? leave() : wide.onOpen(page)} />}
        <SidebarResize active={props.drawerOpen && !props.filesOverlay} />
      </aside>
      {menu && (
        <div className="context-menu" role="menu" aria-label={t(menu.topic ? 'Topic actions' : 'Chat actions')} ref={menuRef}
          onKeyDown={event => {
            if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); menu.anchor.focus(); setMenu(null) }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const actions = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
              const current = actions.indexOf(document.activeElement as HTMLButtonElement)
              actions[(current + (event.key === 'ArrowDown' ? 1 : actions.length - 1)) % actions.length]?.focus()
            }
          }}>
          {menu.topic ? <>
            {menuItem('New chat', <Plus size={16} />, () => props.onCreate(menu.topic.slug))}
            {menuItem('Rename topic', <Pencil size={16} />, () => setDoing({ kind: 'rename-topic', topic: menu.topic, anchor: menu.anchor }))}
            {menuItem('Archive topic', <Archive size={16} />, () => void attempt(() => props.onArchive(menu.topic), 'Could not save the topic. Try again.'))}
          </> : chatMenu(menu.row, menu.anchor)}
        </div>
      )}
      {doing?.kind === 'rename' && <NameDialog title="Rename chat" label="Chat title" initial={rowTitle(doing.row)} problem="Could not rename chat. Try again." save={title => props.onRename(doing.row, title)} close={finish} />}
      {doing?.kind === 'move' && <MoveDialog topics={others(doing.row)} move={slug => topics.move(doing.row.sessionId, slug)} close={finish} />}
      {doing?.kind === 'make-topic' && <NameDialog title="Make this a topic" label="Topic name" initial={doing.row.title} problem={topicProblem} save={title => topics.create(title, doing.row.sessionId)} close={finish} />}
      {doing?.kind === 'rename-topic' && <NameDialog title="Rename topic" label="Topic name" initial={doing.topic.title} problem={topicProblem} save={title => topics.rename(doing.topic.slug, title)} close={finish} />}
      {doing?.kind === 'new-topic' && <NameDialog title="New topic" label="Topic name" problem={topicProblem} save={async title => { props.onChoose((await topics.create(title)).sessionId) }} close={finish} />}
      {doing?.kind === 'delete' && <DeleteDialog title={rowTitle(doing.row)} remove={() => props.onDelete(doing.row)} close={finish} />}
    </>
  )
}

/** Asks for the next page once it comes into view. It stays a button for the keyboard. */
function LoadMore({ more }: { more: () => void }) {
  const { t } = useLocale(), button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const seen = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) more() }, { rootMargin: '0px 0px 200px' })
    seen.observe(button.current!)
    return () => seen.disconnect()
  }, [more])
  return <button ref={button} type="button" className="text-button more" onClick={more}>{t('Load more')}</button>
}

function DeleteDialog({ title, remove, close }: { title: string; remove: () => Promise<boolean>; close: () => void }) {
  const { t } = useLocale(), dialog = useRef<HTMLDialogElement>(null), [deleting, setDeleting] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="archive-dialog" aria-labelledby="archive-title" aria-describedby="archive-copy" onCancel={event => { event.preventDefault(); if (!deleting) close() }}>
    <h2 id="archive-title">{t('Delete chat?')}</h2>
    <p id="archive-copy"><strong>{title}</strong> {t('will disappear from the chat list. Its data will stay on disk.')}</p>
    <div className="dialog-actions">
      <button type="button" autoFocus disabled={deleting} onClick={close}>{t('Cancel')}</button>
      <button type="button" className="danger" disabled={deleting} onClick={async () => { setDeleting(true); try { await remove() } finally { close() } }}>{deleting ? t('Deleting…') : t('Delete chat')}</button>
    </div>
  </dialog>
}
