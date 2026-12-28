import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Maximize2 } from 'lucide-react'
import { MotionContext } from '../chat/Grow'
import { useLocale } from '../locale'
import { platform } from '../platform'
import { AppDocument } from './AppDocument'
import { AppIcon } from './AppIcon'
import { useAppCache, useCachedApp } from './cacheContext'
import { useLiveWidget } from './liveWidgets'
import { AppShell } from './shell'
import { shellText } from './shellText'
import { useShell } from './ShellView'
import { appChat, useWidgetProblem, WidgetContext, WidgetHeights, widgetSize, type WidgetEvents } from './widgetHost'
import './app-widget.css'

const store = platform.storage + '-widget-heights'
export const widgetHeights = new WidgetHeights(localStorage.getItem(store), text => {
  try { localStorage.setItem(store, text) } catch { /* Full: they are measured again. */ }
})

/** The height of the chat around `node`. A keyboard makes it smaller for a while, which does not count. */
function useChatHeight(node: React.RefObject<HTMLElement | null>) {
  const [height, setHeight] = useState(window.innerHeight)
  useEffect(() => {
    const chat = node.current?.closest('.transcript-scroll')
    if (!chat) return
    let width = 0, most = 0
    const sizes = new ResizeObserver(() => {
      if (!chat.clientHeight) return // Another page is shown.
      most = chat.clientWidth === width && matchMedia('(pointer: coarse)').matches ? Math.max(most, chat.clientHeight) : chat.clientHeight
      width = chat.clientWidth
      setHeight(most)
    })
    sizes.observe(chat)
    return () => sizes.disconnect()
  }, [node])
  return height
}

/** An app that runs inside a chat. Its card may be Kami's own, which then draws the frame around it: `flush`. */
export function AppWidget({ app: id, input, chat, place, flush = false, onSaving, onProblem }: WidgetEvents & {
  app: string
  input?: unknown
  /** The chat of its tools and approvals. Left out, it is the chat around it. */
  chat?: string
  /** Names this widget among all, to keep its height. */
  place: string
  flush?: boolean
}) {
  const host = useContext(WidgetContext)
  if (!host) throw Error('Widget provider is required')
  const { t, language } = useLocale(), cache = useAppCache(), entry = useCachedApp(id)
  const deleted = cache.isDeleted(id)
  const request = useMemo(() => cache.pageRequest(id), [cache, id])
  const shell = useMemo(() => new AppShell(), []), state = useShell(shell)
  const root = useRef<HTMLElement>(null), expand = useRef<HTMLButtonElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const seen = new IntersectionObserver(rows => setNear(rows.at(-1)!.isIntersecting), { root: root.current!.closest('.transcript-scroll'), rootMargin: '180px' })
    seen.observe(root.current!)
    return () => seen.disconnect()
  }, [])

  // What the owner writes stays: a new build waits until the field is left and all is saved.
  const busy = Boolean(state.focus || state.saving)
  const shown = useRef(entry)
  if (!busy || !shown.current.view) shown.current = entry
  const { view, generation } = shown.current, named = useRef('')
  if (view) named.current = view.app.title // A deleted app keeps its name here.
  const title = named.current || t('App')
  // Its page comes in with a little motion while the widget is new in the chat, and is simply there when it starts again.
  const [arrived] = useState(useContext(MotionContext).live), opened = useRef(false)
  useEffect(() => { if (state.ready) opened.current = true }, [state.ready])
  const live = useLiveWidget(shell, near && host.active || busy) && !deleted

  const from = { chat: chat ?? host.chat, input }
  shell.chat = appChat({ ...host, chat: from.chat }, Boolean(view?.app.market))
  shell.expand = () => host.open(id, from)
  shell.leave = () => expand.current?.focus()

  useEffect(() => { if (state.height) widgetHeights.set(place, state.height) }, [place, state.height])
  const { height, cut } = widgetSize(state.height, widgetHeights.get(place), view?.presentation, useChatHeight(root))
  const { grown } = host
  useEffect(grown, [grown, height, cut, Boolean(view), state.problem])
  const problem = useWidgetProblem(state, entry, deleted)
  useEffect(() => { onProblem?.(problem) }, [problem])
  useEffect(() => { if (state.saving !== undefined) onSaving?.(state.saving) }, [state.saving])

  return <section ref={root} className={'app-widget' + (flush ? ' app-widget-flush' : '')} aria-label={title}>
    <header>
      <AppIcon app={{ type: view?.app.type ?? 'other', presentation: view?.presentation }} size={16} />
      <strong>{title}</strong>
      {!deleted && <button ref={expand} type="button" className="icon-button" aria-label={shellText(language, 'expand')} title={shellText(language, 'expand')} onClick={shell.expand}><Maximize2 size={15} /></button>}
    </header>
    {deleted || problem?.message === 'app_unavailable' ? <div className="app-widget-note">{shellText(language, deleted ? 'deleted' : 'unavailable')}
      {!deleted && <button type="button" onClick={() => void cache.refresh(id).catch(() => {})}>{shellText(language, 'retry')}</button>}</div>
      : <div className="app-widget-page" style={{ '--app-height': height + 'px' } as CSSProperties}>
        {live && view?.html && <AppDocument key={generation} id={id} title={title} build={view.app.build} html={view.html} request={request} look={view.presentation} shell={shell} place="chat" input={input} fresh={arrived && !opened.current} />}
      </div>}
    {cut && !deleted && <button type="button" className="app-widget-all" onClick={shell.expand}>{shellText(language, 'showAll')}</button>}
  </section>
}
