import { useRef, useSyncExternalStore, type ComponentProps } from 'react'
import { Activity, PanelRight, X } from 'lucide-react'
import { AppIcon } from '../apps/AppIcon'
import type { AppRequest } from '../apps/bridge'
import { useKnownApps } from '../apps/placesContext'
import type { AppFrom, WidgetHost } from '../apps/widgetHost'
import type { About } from '../chat/about'
import { DocumentPane } from '../documents/DocumentViewer'
import { documentTitle } from '../documents/text'
import { FileIcon } from '../files/FileIcon'
import { deskText } from '../layout/deskText'
import { Page, separate } from '../layout/Page'
import { shortcutLabel } from '../layout/shortcuts'
import { useLocale } from '../locale'
import { AtWork } from './AtWork'
import { PanelResize } from './PanelResize'
import type { PanelTab, PanelTabs } from './tabs'
import './panel.css'

const AppPane = separate(() => import('./AppPane').then(module => module.default))
type Props = Omit<ComponentProps<typeof AtWork>, 'shown'> & {
  tabs: PanelTabs; /** Another page has the place for now. What is open here goes on. */ hidden: boolean; request: AppRequest
  onAsk: (about: About) => void; onAppPage: (id: string, from?: AppFrom) => void; onTalk: (chat: string, text?: string) => void; hostOf: (from?: AppFrom) => Pick<WidgetHost, 'chat' | 'send' | 'fill'> | undefined
}

/** The place beside the chat: Kami's work, and the documents and apps that the owner has open. */
export function SidePanel({ tabs, hidden, request, onAsk, onAppPage, onTalk, hostOf, ...work }: Props) {
  const { t, language } = useLocale(), state = useSyncExternalStore(tabs.subscribe, tabs.get), apps = useKnownApps()
  // Saves what is being written in a document before its tab goes.
  const leaving = useRef(new Map<string, { current: () => Promise<boolean> }>())
  const leaveOf = (key: string) => { let leave = leaving.current.get(key); if (!leave) leaving.current.set(key, leave = { current: async () => true }); return leave }
  const drop = (key: string) => { leaving.current.delete(key); tabs.close(key) }
  const close = async (key: string) => { if (await leaveOf(key).current()) drop(key); else tabs.select(key) }
  const name = (tab: PanelTab) => tab.kind === 'work' ? deskText(language, 'atWork') : tab.kind === 'document' ? documentTitle(tab.document.name) : apps.find(app => app.id === tab.app)?.title ?? t('App')
  const shown = state.open && !hidden, hide = deskText(language, 'closePanel')
  return <aside className="side-panel" aria-label={deskText(language, 'panel')} hidden={!shown}>
    {shown && <PanelResize key={state.active === 'work' ? 'work' : 'part'} kind={state.active === 'work' ? 'work' : 'part'} />}
    <div className="panel-tabs">
      <div role="tablist" aria-label={deskText(language, 'panel')} onKeyDown={event => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        if (!step) return
        const next = state.tabs[(state.tabs.findIndex(tab => tab.key === state.active) + step + state.tabs.length) % state.tabs.length]
        tabs.select(next.key); event.currentTarget.querySelector<HTMLElement>('[data-tab="' + CSS.escape(next.key) + '"]')?.focus()
      }}>{state.tabs.map(tab => {
        const active = tab.key === state.active, title = name(tab)
        return <span key={tab.key} className={active ? 'panel-tab active' : 'panel-tab'}>
          <button type="button" role="tab" data-tab={tab.key} aria-selected={active} aria-controls={'panel-' + tab.key} tabIndex={active ? 0 : -1} title={title} onClick={() => tabs.select(tab.key)} onAuxClick={event => { if (event.button === 1 && tab.kind !== 'work') void close(tab.key) }}>
            {tab.kind === 'work' ? <Activity size={15} aria-hidden="true" /> : tab.kind === 'document' ? <FileIcon name={tab.document.name} /> : <AppIcon app={apps.find(app => app.id === tab.app) ?? { type: 'other' }} size={15} />}<span>{title}</span></button>
          {tab.kind !== 'work' && <button type="button" className="panel-tab-close" aria-label={deskText(language, 'closeTab', { name: title })} title={deskText(language, 'closeTab', { name: title })} onClick={() => void close(tab.key)}><X size={13} /></button>}
        </span>
      })}</div>
      <button type="button" className="icon-button panel-toggle" aria-label={hide} title={hide + ' ' + shortcutLabel('panel')} aria-expanded onClick={() => tabs.show(false)}><PanelRight size={18} /></button>
    </div>
    {state.tabs.map(tab => <div key={tab.key} id={'panel-' + tab.key} role="tabpanel" className="panel-body" aria-label={name(tab)} hidden={tab.key !== state.active}>
      {tab.kind === 'work' ? <AtWork {...work} shown={shown && state.active === 'work'} />
        : tab.kind === 'document' ? <DocumentPane userId={work.userId} item={tab.document} leave={leaveOf(tab.key)} close={() => drop(tab.key)} ask={onAsk} />
        : <Page name={tab.key}><AppPane id={tab.app} from={tab.from} request={request} host={hostOf(tab.from)} onPage={() => onAppPage(tab.app, tab.from)} onTalk={onTalk} /></Page>}
    </div>)}
  </aside>
}
