import { useContext, useEffect, useRef, useState } from 'react'
import { BookOpen, Briefcase, ChessKnight, HeartPulse, Layers2, LayoutDashboard, Map, ShoppingCart, Wallet } from 'lucide-react'
import { appIconName } from './icons'
import type { AppPresentation } from './bridge'
import { useCachedApp, useAppCache } from './cacheContext'
import { AppDocument } from './AppDocument'
import { AppWidget, widgetHeights } from './AppWidget'
import { WidgetContext } from './widgetHost'
import { useMaking } from './useMaking'
import './app-card.css'

const icons = { book: BookOpen, cart: ShoppingCart, dashboard: LayoutDashboard, layers: Layers2, map: Map, chess: ChessKnight, briefcase: Briefcase, wallet: Wallet, heart: HeartPulse }
type Props = {
  app: AppPresentation
  /** Names this card among all. */
  place: string
  onOpen: (id: string) => void
  t: (key: string, values?: Record<string, string | number>) => string
}
/** An app in a chat: the page itself if the app says that it has a widget, and otherwise a picture that opens it. */
export function AppCard(props: Props) {
  const { app, place } = props, view = useCachedApp(app.id).view, host = useContext(WidgetContext)
  // Before the page is read, a height from last time tells that it was a widget.
  const widget = host && (view ? view.presentation?.widget : widgetHeights.get(place))
  return widget ? <AppWidget app={app.id} input={app.input} place={place} /> : <AppPicture {...props} />
}
/** A sketch of an app, whose parts take turns while an agent works on it. */
const sketch = ['title', 'tile', 'tile', 'row', 'row', 'row'] as const
function AppSketch() {
  return <span className="chat-app-sketch">{sketch.map((part, index) => <span key={index} className={'sketch-' + part} style={{ animationDelay: index * 220 + 'ms' }} />)}</span>
}
function AppPicture({ app, onOpen, t }: Props) {
  const cache = useAppCache(), entry = useCachedApp(app.id)
  const preview = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(288), [near, setNear] = useState(false)
  useEffect(() => {
    const node = preview.current
    if (!node) return
    const resize = new ResizeObserver(() => setWidth(node.clientWidth))
    const observer = new IntersectionObserver(([row]) => setNear(row.isIntersecting), { rootMargin: '180px' })
    resize.observe(node); observer.observe(node)
    return () => { resize.disconnect(); observer.disconnect() }
  }, [])
  const making = useMaking(entry.view?.app), made = useRef(false)
  if (making) made.current = true // Seen as it was made, the app comes in with a little motion.
  const view = entry.view, state = making && t(making === 'making' ? 'Being made' : 'Not ready yet'), title = view?.app.title ?? t('App')
  const Icon = icons[appIconName(view?.app.type)]
  return <button type="button" className="chat-app-card" data-making={making} onClick={() => onOpen(app.id)} aria-label={t('Open app: {title}', { title }) + (state ? '. ' + state : '')}>
    <span ref={preview} className="chat-app-preview" aria-hidden="true" inert>
      {making ? <AppSketch /> : view?.html && near ? <span className={'chat-app-document' + (made.current ? ' made' : '')} style={{ transform: `scale(${width / 390})` }}>
        <AppDocument key={entry.generation + ":" + view.app.position} id={app.id} title={title} build={view.app.build} html={view.html} request={cache.previewRequest} look={view.presentation} readOnly />
      </span> : <span className="chat-app-placeholder"><Icon size={32} strokeWidth={1.35} />{entry.error && <span>{t('Preview unavailable')}</span>}</span>}
    </span>
    <span className="chat-app-info"><Icon size={29} strokeWidth={1.65} aria-hidden="true" /><span className="chat-app-label"><strong>{title}</strong><span key={state}>{state ?? t('App')}</span></span></span>
  </button>
}
