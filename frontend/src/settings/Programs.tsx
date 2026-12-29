import { useCallback, useMemo, useState } from 'react'
import { Check, ExternalLink } from 'lucide-react'
import { request } from '../api/controller'
import { Logo } from '../brands/Logo'
import { matches } from '../connections/market'
import { hasUpdate, isBusy, isInstalled, programCalls, sizeText, stateWord, type Program, type Programs as Data } from '../connections/programs'
import { aboutProgram, programText, type ProgramText } from '../connections/programText'
import { useLocale } from '../locale'
import { Row, useChange, usePolled } from './Connections'

/** The larger programs that run beside Kami, on the page Connectors. */
export function Programs({ userId, query, onConnect }: { userId: string; query: string; onConnect: (service: string) => void }) {
  const { language } = useLocale(), [open, setOpen] = useState<string>()
  const calls = useMemo(() => programCalls((path, options) => request(path, options, userId)), [userId])
  const { data, reload } = usePolled(useCallback((signal: AbortSignal) => calls.list(signal), [calls]))
  const found = data?.programs.filter(one => { const about = aboutProgram(language, one); return matches(query, one.name, one.category, one.about, about.category, about.about) })
  if (!data || !found?.length) return null
  return <>
    <h3 className="connection-heading">{programText(language, 'title')}</h3>
    <p className="model-muted">{programText(language, 'intro')}</p>
    {data.unavailable && <p className="model-muted" role="note">{data.unavailable}</p>}
    <ul className="provider-list" aria-label={programText(language, 'title')}>{found.map(one => <Entry key={one.id} one={one} room={data.room} calls={calls} reload={reload} able={!data.unavailable}
      expanded={open === one.id} onToggle={() => setOpen(open === one.id ? undefined : one.id)} onConnect={() => onConnect(one.service)} />)}</ul>
  </>
}

function Entry({ one, room, calls, reload, able, expanded, onToggle, onConnect }: { one: Program; room: Data['room']; calls: ReturnType<typeof programCalls>; reload: () => void; able: boolean; expanded: boolean; onToggle: () => void; onConnect: () => void }) {
  const { t, language } = useLocale(), w = (key: ProgramText, values?: Record<string, string>) => programText(language, key, values)
  const about = aboutProgram(language, one), there = isInstalled(one), state = stateWord(one), busy = isBusy(one)
  return <li className="provider-row">
    <Row title={one.name} tag={about.category} text={state && state !== 'failed' ? w(state) + (one.runs ? ' · ' + one.runs : '') : about.about} icon={<Logo id={one.id} />} expanded={expanded}
      label={there ? t('Edit {name}', { name: one.name }) : w('install') + ': ' + one.name} action={there || state ? t('Edit') : w('install')} onToggle={onToggle}>
      {one.state === 'running' && <Check size={15} className="connection-ok" aria-hidden="true" />}
      {there && one.address && one.state === 'running' && <a className="model-secondary" href={one.address} target="_blank" rel="noopener noreferrer">{w('open')} <ExternalLink size={14} aria-hidden="true" /></a>}
    </Row>
    {one.problem && <p className="account-error" role="alert">{one.problem}</p>}
    {expanded && !busy && (there ? <Installed one={one} calls={calls} reload={reload} onConnect={onConnect} /> : <Install one={one} room={room} calls={calls} reload={reload} able={able} />)}
  </li>
}

function Install({ one, room, calls, reload, able }: { one: Program; room: Data['room']; calls: ReturnType<typeof programCalls>; reload: () => void; able: boolean }) {
  const { language } = useLocale(), { busy, error, change } = useChange(reload), w = (key: ProgramText, values?: Record<string, string>) => programText(language, key, values)
  const [email, setEmail] = useState(''), [fresh, setFresh] = useState(false), about = aboutProgram(language, one), last = one.copies[0], size = (bytes: number) => sizeText(bytes, language)
  return <form className="model-form provider-form" onSubmit={event => { event.preventDefault(); void change(() => calls.run(one.id, 'install', { ...email && { email }, ...fresh && { fresh } })) }}><fieldset disabled={busy || !able}>
    <div className="program-part"><p className="model-muted">{about.licence}</p>
    <p className="model-muted">{w('takes', { memory: size(one.memory), disk: size(one.disk), freeMemory: size(room.freeMemory), freeDisk: size(room.free) })} {w('own')}</p>
    {able && one.tight && <p className="account-error" role="note">{w(one.tight === 'both' ? 'tight' : one.tight === 'disk' ? 'tightDisk' : 'tightMemory')}</p>}</div>
    {last && <div className="connection-checks"><p className="model-muted">{w('continues', { date: day(last.at, language) })}</p><label><input type="checkbox" checked={fresh} onChange={event => setFresh(event.target.checked)} /><span>{w('fresh')}</span></label></div>}
    {one.needsEmail && (!last || fresh) && <label>{w('email')}<input type="email" required value={email} autoComplete="email" onChange={event => setEmail(event.target.value)} /><small>{w('emailHint')}</small></label>}
    {error && <p className="account-error" role="alert">{error}</p>}
    <div className="model-settings-actions"><button type="submit" className="account-submit">{w(one.state === 'failed' ? 'again' : 'install')}</button><Site one={one} /></div>
  </fieldset></form>
}

function Site({ one }: { one: Program }) {
  const { language } = useLocale()
  return <>{[[one.site, 'website'], [one.hosted, 'hosted']].map(([url, label]) => url && <a key={label} className="model-secondary" href={url} target="_blank" rel="noopener noreferrer">{programText(language, label as ProgramText)} <ExternalLink size={14} aria-hidden="true" /></a>)}</>
}

const day = (at: string, language: string) => new Date(at).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })

function Installed({ one, calls, reload, onConnect }: { one: Program; calls: ReturnType<typeof programCalls>; reload: () => void; onConnect: () => void }) {
  const { language } = useLocale(), { busy, error, change } = useChange(reload), w = (key: ProgramText, values?: Record<string, string>) => programText(language, key, values)
  const [address, setAddress] = useState(one.own ? one.address ?? '' : ''), [password, setPassword] = useState(''), [asking, setAsking] = useState<string>()
  const run = (...call: Parameters<typeof calls.run> extends [string, ...infer Rest] ? Rest : never) => { setAsking(undefined); void change(() => calls.run(one.id, ...call)) }
  const about = aboutProgram(language, one)
  return <div className="model-form provider-form"><fieldset disabled={busy}>
    {hasUpdate(one) && <div className="program-part"><p className="model-muted">{w('updateHint', { version: one.runs! })}</p><div><button type="button" className="account-submit" onClick={() => run('install')}>{w('update', { version: one.version })}</button></div></div>}
    <div className="program-part"><strong>{w('first')}</strong><p className="model-muted">{about.first}</p>
      {one.account && <p className="model-muted">{w('account', { name: one.account })} {password ? <code className="connection-code">{password}</code> : <button type="button" className="text-button" onClick={() => { void change(async () => setPassword((await calls.password(one.id)).password)) }}>{w('showPassword')}</button>}</p>}
      {one.linked ? <p className="model-muted">{w('linked')}.</p> : <div><button type="button" className="model-secondary" onClick={onConnect}>{w('connect')}</button></div>}
    </div>
    <form className="program-part" onSubmit={event => { event.preventDefault(); run('address', { address }) }}>
      <strong>{w('address')}</strong>{one.address && !one.own && <p className="model-muted"><code className="connection-code">{one.address}</code></p>}{one.local && !one.own && <p className="model-muted">{w('localOnly')}</p>}
      <input type="url" aria-label={w('address')} placeholder="https://" value={address} onChange={event => setAddress(event.target.value)} /><small className="model-muted">{w('addressHint')}</small>
      <div><button type="submit" className="model-secondary" disabled={address.trim() === (one.own ? one.address : '')}>{w('save')}</button></div>
    </form>
    <div className="program-part"><strong>{w('copies')}</strong><p className="model-muted">{w('copiesHint')}</p>
      {!one.copies.length && <p className="model-muted">{w('noneYet')}</p>}
      {one.copies.map(copy => <div key={copy.name} className="connection-permission program-copy"><span>{day(copy.at, language)} · {sizeText(copy.size, language)}</span>
        {asking !== copy.name && <button type="button" className="model-secondary" aria-label={w('restore') + ': ' + day(copy.at, language)} onClick={() => setAsking(copy.name)}>{w('restore')}</button>}
        {asking === copy.name && <div className="connection-confirm" role="alert"><p>{w('restoreHint', { date: day(copy.at, language) })}</p><button type="button" className="model-secondary danger" onClick={() => run('restore', { copy: copy.name })}>{w('restore')}</button><button type="button" className="model-secondary" autoFocus onClick={() => setAsking(undefined)}>{w('cancel')}</button></div>}</div>)}
      <div><button type="button" className="model-secondary" onClick={() => run('copy')}>{w('copyNow')}</button></div>
    </div>
    {error && <p className="account-error" role="alert">{error}</p>}
    {asking === 'remove' || asking === 'all' ? <div className="connection-confirm" role="alert">
      {asking === 'all' && <p>{w('removeAllHint')}</p>}
      {asking === 'remove' && <button type="button" className="model-secondary" onClick={() => run('remove')}>{w('removeKeep')}</button>}
      <button type="button" className="model-secondary danger" onClick={() => asking === 'all' ? run('remove', { forget: true }) : setAsking('all')}>{w('removeAll')}</button>
      <button type="button" className="model-secondary" autoFocus onClick={() => setAsking(undefined)}>{w('cancel')}</button>
    </div> : <div className="model-settings-actions">
      <button type="button" className="model-secondary" onClick={() => run(one.state === 'stopped' || one.state === 'failed' ? 'start' : 'stop')}>{w(one.state === 'stopped' || one.state === 'failed' ? 'start' : 'stop')}</button>
      <Site one={one} />
      <button type="button" className="model-secondary danger" onClick={() => setAsking('remove')}>{w('remove')}</button>
    </div>}
  </fieldset></div>
}
