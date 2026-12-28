import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { AppWindow, CalendarClock, Globe, KeyRound, Plug, User } from 'lucide-react'
import { accessLabels, type ConnectionAccess } from '../api/connectionCalls'
import { Logo } from '../brands/Logo'
import { useLocale } from '../locale'
import { grantSwitches, permissionKey, permissionWords, type Permission, type PermissionsManager } from './permissions'

/** What is in force now. Every row is changed here, by the part of Kami that it belongs to. */
export function PermissionsPage({ manager }: { manager: PermissionsManager }) {
  const { t } = useLocale(), { permissions, typedYes, failed, busy, problem } = useSyncExternalStore(manager.subscribe, manager.get)
  if (!permissions) return <p className="kami-note" role={failed ? 'alert' : 'status'}>{t(failed ? 'Could not load this page.' : 'Loading…')} {failed && <button type="button" className="text-button" onClick={() => void manager.refresh()}>{t('Retry')}</button>}</p>
  return <div className="kami-permissions" aria-busy={busy.length > 0}>
    {failed && <p className="kami-note" role="alert">{t('This list could not be updated.')} <button type="button" className="text-button" onClick={() => void manager.refresh()}>{t('Retry')}</button></p>}
    {manager.groups().map(({ reach, title, rows }) => <section key={reach} className="kami-part"><h3>{t(title)}</h3>
      <ul className="kami-list">{rows.map(row => <Row key={permissionKey(row)} row={row} all={permissions} manager={manager} busy={busy.includes(permissionKey(row))} failed={problem === permissionKey(row)} />)}</ul></section>)}
    <section className="kami-part"><h3>{t('Answering a request')}</h3>
      <Switch label={t('Typing yes is enough')} help={t('A “yes” that you type then allows the request, if it is the only one that waits in that chat.')} on={typedYes === true} busy={busy.includes('typedYes')} onChange={manager.typedYes} />
      {problem === 'typedYes' && <Problem />}</section>
    <p className="kami-note">{t('Not on this list: buttons that Kami presses on websites, and files on its own computer, which you set in each chat.')}</p>
  </div>
}
function Problem() { const { t } = useLocale(); return <p className="kami-problem" role="alert">{t('Could not save the change. Try again.')}</p> }

function Row({ row, all, manager, busy, failed }: { row: Permission; all: Permission[]; manager: PermissionsManager; busy: boolean; failed: boolean }) {
  const { t, language } = useLocale(), [ending, setEnding] = useState(false), name = t('Access to {name}', { name: row.title })
  const icon: ReactNode = row.kind === 'account' ? <Logo id={row.service ?? ''} /> : row.kind === 'server' ? <Plug size={18} /> : row.kind === 'app' ? <AppWindow size={18} /> : row.kind === 'site' ? <Globe size={18} /> : row.kind === 'task' ? <CalendarClock size={18} /> : <User size={18} />
  return <li className="kami-permission"><span className="kami-icon">{icon}</span><div>
    <strong>{row.title}</strong>{permissionWords(row, all, t, language).map(line => <small key={line}>{line}</small>)}
    {row.shell && <small><KeyRound size={12} aria-hidden="true" /> {t('Command-line tools get its token too')}</small>}
    {row.kind === 'account' && <div className="kami-access" role="radiogroup" aria-label={name}>{(Object.keys(accessLabels) as ConnectionAccess[]).map((access, at, options) => <button key={access} type="button" role="radio" aria-checked={row.access === access} tabIndex={row.access === access ? 0 : -1} disabled={busy}
      onKeyDown={event => { const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? 2 : 0; if (step) { event.preventDefault(); (event.currentTarget.parentElement!.children[(at + step) % options.length] as HTMLElement).focus() } }}
      onClick={() => { if (row.access !== access) void manager.access(row, access) }}>{t(accessLabels[access])}</button>)}</div>}
    {row.kind === 'app' && row.grants && grantSwitches(row.grants).map(({ field, label }) => <Switch key={field} label={t(label)} name={row.title + ': ' + t(label)} on={row.grants![field]} busy={busy} onChange={on => manager.grant(row, field, on)} />)}
    {row.kind === 'site' && <Switch label={t('Change things there without asking')} name={row.title + ': ' + row.address} on={row.reach === 'free'} busy={busy} onChange={on => manager.site(row, on)} />}
    {ending && <div role="alert"><small>{t('This ends at once. What waits for this person’s approval then waits for you.')}</small>
      <div className="kami-ending"><button type="button" className="kami-undo" disabled={busy} onClick={() => void manager.end(row)}>{t('End')}</button><button type="button" className="kami-undo" autoFocus onClick={() => setEnding(false)}>{t('Cancel')}</button></div></div>}
    {failed && <Problem />}
  </div>{row.kind === 'person' && !ending && <button type="button" className="kami-undo" aria-label={t('End') + ': ' + row.title} onClick={() => setEnding(true)}>{t('End')}</button>}
    {row.kind === 'task' && <button type="button" className="kami-undo" disabled={busy} aria-label={t('End') + ': ' + row.title} onClick={() => void manager.end(row)}>{t('End')}</button>}</li>
}
function Switch({ label, name = label, help, on, busy, onChange }: { label: string; name?: string; help?: string; on: boolean; busy: boolean; onChange: (on: boolean) => unknown }) {
  return <div className="kami-switch"><span>{label}{help && <small>{help}</small>}</span>
    <label className="proactive-switch"><input type="checkbox" role="switch" aria-label={name} checked={on} disabled={busy} onChange={event => void onChange(event.target.checked)} /><span aria-hidden="true" /></label></div>
}
