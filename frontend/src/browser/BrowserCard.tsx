import { createPortal } from 'react-dom'
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { Globe, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import { useTakeOver } from './hands'
import { TakenPage } from './TakenPage'
import { browserText } from './words'
import { browserTitle, type BrowserSession, type SessionBrowserState } from './store'
import { browserShape, useBrowserFrames, useBrowserWords, type BrowserFrame } from './useBrowserView'
import './browser.css'

type Text = (text: string, values?: Record<string, string | number>) => string

/** The page as the Agent sees it. A new page fades in, and every other picture takes the place of the last one unseen. */
export function LivePage({ session, t }: { session: BrowserSession; t: Text }) {
  const { frames, settled } = useBrowserFrames(session)
  return <span className="browser-frames">
    {!frames.length && <span className="browser-placeholder"><Globe size={28} strokeWidth={1.5} />{t('Waiting for page…')}</span>}
    {frames.map((frame, at) => <Frame key={frame.id} frame={frame} label={at === frames.length - 1 ? t('Live browser page') : ''} settled={settled} />)}
  </span>
}
function Frame({ frame, label, settled }: { frame: BrowserFrame; label: string; settled: (id: number, ok?: boolean) => void }) {
  const [here, setHere] = useState(false)
  useEffect(() => {
    if (!here) return
    const timer = setTimeout(() => settled(frame.id), frame.fresh ? 320 : 0)
    return () => clearTimeout(timer)
  }, [here, frame, settled])
  return <img className={(here ? 'here' : '') + (frame.fresh ? ' fresh' : '')} src={frame.src} alt={label} onLoad={() => setHere(true)} onError={() => settled(frame.id, false)} />
}
function Sentence({ text }: { text: string }) {
  return <small role="status"><span key={text}>{text}</span></small>
}

export function BrowserCard({ store, browserKey, onClose, t }: { store: SessionBrowserState; browserKey: string; onClose: () => void; t: Text }) {
  const session = useSyncExternalStore(store.subscribe, () => store.get(browserKey))
  const [expanded, setExpanded] = useState(false)
  const { site, sentence } = useBrowserWords(session)
  if (!session) return null
  const doing = t(sentence.text, sentence.name === undefined ? undefined : { name: sentence.name }), shape = browserShape(session)
  return <>
    <section className={'chat-browser-card' + (shape.wide ? ' wide' : '')} aria-label={t('Browser')} style={{ '--page': shape.page, '--shown': shape.shown } as CSSProperties}>
      <header><span className="browser-tile"><Globe size={19} strokeWidth={1.7} /></span><span className="browser-words"><strong>{site || t('Browser')}</strong><Sentence text={doing} /></span>
        <button type="button" className="browser-dismiss" aria-label={t('Close browser preview')} title={t('Close browser preview')} onClick={onClose}><X size={15} /></button></header>
      <button type="button" className="browser-picture" tabIndex={-1} aria-hidden="true" onClick={() => setExpanded(true)}><LivePage session={session} t={t} /></button>
      <button type="button" className="browser-open" onClick={() => setExpanded(true)}>{t('Open browser')}</button>
    </section>
    {expanded && <BrowserDetail session={session} store={store} close={() => setExpanded(false)} t={t} />}
  </>
}

/** The whole page, its tabs, and the owner's own hands on it. */
function BrowserDetail({ session, store, close, t }: { session: BrowserSession; store: SessionBrowserState; close: () => void; t: Text }) {
  const { language } = useLocale(), { called } = useChief(), { sentence } = useBrowserWords(session), hold = useTakeOver(store, session, () => document.visibilityState === 'visible'), mine = hold.state === 'using'
  const [zoom, setZoom] = useState(1), [switching, setSwitching] = useState(false), [failed, setFailed] = useState(false)
  // While the owner uses the page, Escape is for the page.
  useEffect(() => { if (mine) return; const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }; document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key) })
  const title = browserTitle(session, t('Browser')), doing = t(sentence.text, sentence.name === undefined ? undefined : { name: sentence.name }), shape = browserShape(session)
  const select = async (id: string) => { setSwitching(true); setFailed(false); try { await store.selectTab(session.key, id); setZoom(1) } catch { setFailed(true) } finally { setSwitching(false) } }
  // Over everything: in the chat, the message box would cover it.
  return createPortal(<div className="browser-detail-backdrop" onClick={() => { if (!mine) close() }}><section className={'browser-detail' + (mine ? ' mine' : '')} role="dialog" aria-modal="true" aria-label={t('Browser')} onClick={event => event.stopPropagation()}>
      <header><Globe size={20} /><strong>{title}</strong><span>{t(session.connected ? 'Connected' : 'Disconnected')}</span><button type="button" aria-label={t('Collapse browser')} onClick={() => close()} autoFocus><X size={20} /></button></header>
      <nav className="browser-detail-tabs" aria-label={t('Browser tabs')}>{session.tabs.map(tab => <button type="button" key={tab.tabId} disabled={switching} aria-pressed={tab.active} title={tab.url} onClick={() => void select(tab.tabId)}>{tab.label || tab.title || tab.url || tab.tabId}</button>)}</nav>
      <div className="browser-detail-address">{session.url || t('Waiting for page…')}</div>
      <div className="browser-hold" role="status">{mine ? <><strong>{browserText(language, 'using', called)}</strong><button type="button" onClick={hold.giveBack}>{browserText(language, 'back')}</button></>
        : <><span>{hold.problem && browserText(language, hold.problem, called)}</span><button type="button" disabled={!session.connected || !session.frame || hold.state === 'asking'} onClick={() => void hold.take()}>{browserText(language, 'take')}</button></>}</div>
      <div className="browser-detail-viewport"><div style={{ '--page': shape.page, width: shape.wide ? `${zoom * 100}%` : `calc(${zoom} * min(100%, 62vh * ${shape.page}))` } as CSSProperties}>{mine ? <TakenPage session={session} act={hold.act}><LivePage session={session} t={t} /></TakenPage> : <LivePage session={session} t={t} />}</div></div>
      <footer>{failed ? <small role="status">{t('Could not switch browser tab. Try again.')}</small> : <Sentence text={doing} />}<button type="button" aria-label={t('Zoom out')} onClick={() => setZoom(value => Math.max(1, value - .5))}><ZoomOut size={18} /></button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label={t('Zoom in')} onClick={() => setZoom(value => Math.min(4, value + .5))}><ZoomIn size={18} /></button></footer>
    </section></div>, document.body)
}
