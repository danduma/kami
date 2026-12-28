import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { Globe, X, ZoomIn, ZoomOut } from 'lucide-react'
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
  const [expanded, setExpanded] = useState(false), [zoom, setZoom] = useState(1), [switching, setSwitching] = useState(false), [failed, setFailed] = useState(false)
  const { site, sentence } = useBrowserWords(session)
  useEffect(() => { if (!expanded) return; const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false) }; document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key) }, [expanded])
  if (!session) return null
  const title = browserTitle(session, t('Browser')), doing = t(sentence.text, sentence.name === undefined ? undefined : { name: sentence.name }), shape = browserShape(session)
  const select = async (id: string) => { setSwitching(true); setFailed(false); try { await store.selectTab(browserKey, id); setZoom(1) } catch { setFailed(true) } finally { setSwitching(false) } }
  return <>
    <section className={'chat-browser-card' + (shape.wide ? ' wide' : '')} aria-label={t('Browser')} style={{ '--page': shape.page, '--shown': shape.shown } as CSSProperties}>
      <header><span className="browser-tile"><Globe size={19} strokeWidth={1.7} /></span><span className="browser-words"><strong>{site || t('Browser')}</strong><Sentence text={doing} /></span>
        <button type="button" className="browser-dismiss" aria-label={t('Close browser preview')} title={t('Close browser preview')} onClick={onClose}><X size={15} /></button></header>
      <button type="button" className="browser-picture" tabIndex={-1} aria-hidden="true" onClick={() => setExpanded(true)}><LivePage session={session} t={t} /></button>
      <button type="button" className="browser-open" onClick={() => setExpanded(true)}>{t('Open browser')}</button>
    </section>
    {expanded && <div className="browser-detail-backdrop" onClick={() => setExpanded(false)}><section className="browser-detail" role="dialog" aria-modal="true" aria-label={t('Browser')} onClick={event => event.stopPropagation()}>
      <header><Globe size={20} /><strong>{title}</strong><span>{t(session.connected ? 'Connected' : 'Disconnected')}</span><button type="button" aria-label={t('Collapse browser')} onClick={() => setExpanded(false)} autoFocus><X size={20} /></button></header>
      <nav className="browser-detail-tabs" aria-label={t('Browser tabs')}>{session.tabs.map(tab => <button type="button" key={tab.tabId} disabled={switching} aria-pressed={tab.active} title={tab.url} onClick={() => void select(tab.tabId)}>{tab.label || tab.title || tab.url || tab.tabId}</button>)}</nav>
      <div className="browser-detail-address">{session.url || t('Waiting for page…')}</div>
      <div className="browser-detail-viewport"><div style={{ '--page': shape.page, width: shape.wide ? `${zoom * 100}%` : `calc(${zoom} * min(100%, 62vh * ${shape.page}))` } as CSSProperties}><LivePage session={session} t={t} /></div></div>
      <footer>{failed ? <small role="status">{t('Could not switch browser tab. Try again.')}</small> : <Sentence text={doing} />}<button type="button" aria-label={t('Zoom out')} onClick={() => setZoom(value => Math.max(1, value - .5))}><ZoomOut size={18} /></button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label={t('Zoom in')} onClick={() => setZoom(value => Math.min(4, value + .5))}><ZoomIn size={18} /></button></footer>
    </section></div>}
  </>
}
