import { useEffect, useRef, useState } from 'react'
import { ChevronDown, LoaderCircle, MoreHorizontal, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { getPlugins, installPackage, removePackage, setPluginEnabled, updatePackage, type CatalogEntry } from '../api/extensions'
import { MarkdownText } from '../chat/ChatContent'
import type { TranscriptCache } from '../chat/transcriptCache'
import { firstLine, setup } from '../connections/market'
import { useLocale } from '../locale'
import { Authorizations } from './Authorizations'
import { useExtensionConfirm } from './Dialogs'
import { PluginIcon } from './PluginIcon'
import { PluginTutorial } from './PluginTutorial'
import { ExtensionFeedback, ExtensionState, useManagedView } from './shared'

/** The plugins of the page Connectors. `touched` is the package that was changed last, whose row shows what came of it. */
export function usePlugins(userId: string, cache: TranscriptCache) {
  const managed = useManagedView(userId, getPlugins, cache), [touched, setTouched] = useState<string>()
  return { ...managed, touched, act: (name: string, label: string, work: () => Promise<unknown>, success?: string) => { setTouched(name); return managed.run(label + ':' + name, work, success) } }
}
export type PluginList = ReturnType<typeof usePlugins>

/** One plugin in the list. Without `entry` it is installed, but no longer in the catalogue or the catalogue cannot be read. */
export function PluginRow({ userId, cache, plugins, name, entry, expanded, onToggle }: { userId: string; cache: TranscriptCache; plugins: PluginList; name: string; entry?: CatalogEntry; expanded: boolean; onToggle: (open: boolean) => void }) {
  const { t, language } = useLocale(), confirm = useExtensionConfirm()
  const [menu, setMenu] = useState(false), menuRef = useRef<HTMLDivElement>(null), menuTrigger = useRef<HTMLButtonElement>(null), row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!menu) return
    const outside = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenu(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenu(false); menuTrigger.current?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [menu])
  const view = plugins.view!, saved = view.settings.packages[name], info = view.status.packages.find(item => item.name === name), actual = view.status.instances.find(item => item.package === name)
  const title = entry?.name ?? info?.title ?? name, busy = !!plugins.busy, preparing = ['installing', 'loading'].includes(actual?.state ?? '')
  const installing = plugins.busy === 'install:' + name || actual?.state === 'installing', on = saved?.enabled && actual?.state === 'ready'
  const error = !installing && (actual?.error || (saved && view.status.error))
  // An installed plugin moves up to the others, and stays in sight with what it needs next.
  useEffect(() => { if (expanded && saved && plugins.touched === name) row.current?.scrollIntoView({ block: 'nearest' }) }, [!!saved])
  const update = () => { setMenu(false); if (entry) void plugins.act(name, 'install', () => updatePackage(userId, name, entry.pluginId), 'Plugin updated.') }
  const uninstall = async () => {
    setMenu(false)
    if (await confirm('Uninstall this package? Its credentials and workspace files will stay on disk.') && await plugins.act(name, 'remove', () => removePackage(userId, name), 'Plugin uninstalled.')) onToggle(false)
  }
  return <li className="provider-row" ref={row}>
    <div className="provider-row-main">
      <div className="provider-row-lead"><PluginIcon icon={entry?.icon} />
        <div className="provider-row-identity"><div className="provider-row-name"><h3>{title}</h3><span className="connector-origin">{entry ? t('Plugin by {name}', { name: entry.maintainer }) : t('Plugin')}</span></div>
          <p>{entry ? firstLine(entry, language) : info?.description || name}</p>
          {info?.availableVersion && <span className="plugin-update-tag">{t('Update available')}</span>}
        </div></div>
      <div className="provider-row-actions">
        {installing ? <span className="plugin-progress" role="status"><LoaderCircle size={15} />{t('Installing…')}</span>
          : saved ? <ExtensionState state={actual?.state ?? (saved.enabled ? 'unavailable' : 'disabled')} />
          : <button type="button" className="model-secondary" disabled={busy} aria-label={t('Install {name}', { name: title })} onClick={() => { if (!entry) return; onToggle(true); void plugins.act(name, 'install', () => installPackage(userId, entry.pluginId), 'Plugin installed.') }}><Plus size={14} aria-hidden="true" /> {t('Install')}</button>}
        <button type="button" className="provider-edit" aria-label={t('Details of {name}', { name: title })} aria-expanded={expanded} onClick={() => onToggle(!expanded)}>{t('Details')} <ChevronDown size={15} aria-hidden="true" /></button>
        {saved && <div className="plugin-more" ref={menuRef}>
          <button ref={menuTrigger} type="button" className="plugin-icon-button" aria-label={t('More options') + ': ' + title} aria-haspopup="menu" aria-expanded={menu} disabled={busy || preparing} onClick={() => setMenu(!menu)}><MoreHorizontal size={20} /></button>
          {menu && <div className="plugin-action-menu" role="menu">
            {info?.availableVersion && entry && <button role="menuitem" onClick={update}><RefreshCw size={16} />{t('Update plugin')}</button>}
            <button role="menuitem" className="danger" onClick={() => { void uninstall() }}><Trash2 size={16} />{t('Uninstall')}</button>
          </div>}
        </div>}
      </div>
    </div>
    {plugins.touched === name && <ExtensionFeedback error={plugins.error} notice={plugins.notice} />}
    {error && <p className="extension-diagnostic" role="alert">{error}</p>}
    {expanded && <div className="plugin-details">
      {info?.availableVersion && entry && <div className="plugin-update-banner"><div><strong>{t('Update available')}</strong><small>{info.version} → {info.availableVersion}</small></div><button type="button" className="model-secondary" disabled={busy || preparing} onClick={update}>{t('Update plugin')}</button></div>}
      {saved && <div className="plugin-activation"><strong>{t('Enable plugin')}</strong>
        <button type="button" className="plugin-switch" role="switch" aria-label={t('Enable plugin')} aria-checked={on} disabled={busy || preparing} onClick={() => { void plugins.act(name, 'settings', () => setPluginEnabled(userId, name, !on)) }}><span /></button></div>}
      {saved?.enabled && actual && <Authorizations user={userId} cache={cache} instanceIds={[actual.id]} />}
      {entry && setup(entry, language) && <details className="plugin-setup-guide markdown"><summary>{t('Connection setup')}</summary><MarkdownText text={setup(entry, language)} /></details>}
      {entry && <PluginTutorial tutorials={entry.tutorials} />}
      {entry && <dl className="plugin-detail-facts"><div><dt>{t('Version')}</dt><dd>{info?.present ? info.version : entry.version}</dd></div><div><dt>{t('Maintainer')}</dt><dd>{entry.maintainer}</dd></div><div><dt>{t('License')}</dt><dd>{entry.license}</dd></div></dl>}
    </div>}
  </li>
}
