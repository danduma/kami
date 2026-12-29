import React from 'react'
import { app, type Amount, type AppRecord } from '../index.jsx'
import { Button, Empty, Loading, Problem } from '../ui/index.jsx'
import { useArea, useWide, type Live } from './data.ts'
import { money, problem } from './format.ts'
import { t } from './words.ts'
import type { ReactNode } from 'react'

export type Tone = 'good' | 'warn' | 'bad' | 'accent' | 'plain'
export const Pill = ({ tone = 'plain', children }: { tone?: Tone; children: ReactNode }) => <span className="b-pill" data-tone={tone}>{children}</span>

const drawings = {
  person: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 20a7.5 7.5 0 0115 0', firm: 'M4 21V6l8-3v18M12 9h7v12M2.5 21h19M8 9v.01M8 13v.01M8 17v.01M15.5 13v.01M15.5 17v.01', paper: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6', coin: 'M12 21a9 9 0 100-18 9 9 0 000 18zM15 9.5C14.5 8.3 13.4 8 12 8c-1.800 0-3 .8-3 2 0 2.900 6 1.200 6 4 0 1.300-1.300 2-3 2-1.500 0-2.700-.5-3.100-1.700M12 6.500v11',
  bank: 'M3 9.500L12 4l9 5.500M4 20h16M6 10v7M10 10v7M14 10v7M18 10v7', mail: 'M3 6h18v12H3zM3.500 6.500L12 13l8.500-6.500', call: 'M6 3h3l1.500 5-2 1.500a12 12 0 006 6l1.500-2 5 1.500v3A2.500 2.500 0 0118.500 20.500 15.500 15.500 0 013.500 5.500 2.500 2.500 0 016 3z', note: 'M5 4h14v11l-5 5H5zM14 20v-5h5', chat: 'M4 5h16v11H10l-4 4v-4H4z',
  repeat: 'M4 12a8 8 0 0113.700-5.600L20 9M20 4v5h-5M20 12a8 8 0 01-13.700 5.600L4 15M4 20v-5h5', question: 'M9 9a3 3 0 115 2.200c-1 .8-2 1.300-2 2.800M12 17.500v.01', megaphone: 'M4 10v4h3l8 4V6l-8 4zM18.500 9a4 4 0 010 6', box: 'M3.500 7.500L12 3l8.500 4.500v9L12 21l-8.500-4.500zM3.500 7.500L12 12l8.500-4.500M12 12v9', check: 'M5 12.500l4.500 4.500L19 7.500', arrow: 'M9 5l7 7-7 7',
}
export type Drawing = keyof typeof drawings
export const Icon = ({ name }: { name: Drawing }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={drawings[name]} /></svg>
/** A round mark before a row: a drawing, or the first letters of a name. */
export function Round({ icon, name, large }: { icon?: Drawing; name?: string; large?: boolean }) {
  const letters = (name ?? '').split(/\s+/).filter(word => /^[\p{L}\p{N}]/u.test(word)).slice(0, 2).map(word => [...word][0].toUpperCase()).join('')
  return <span className="b-round" data-large={large || undefined} aria-hidden="true">{icon ? <Icon name={icon} /> : letters || <Icon name="person" />}</span>
}
/** What stands at the end of a row: an amount, and a word below it. */
export const End = ({ amount, children }: { amount?: Amount | null; children?: ReactNode }) => <span className="b-end">{amount && <b>{money(amount)}</b>}{children}</span>

export function Search({ value, onChange, label }: { value: string; onChange: (text: string) => void; label: string }) {
  return <div className="b-search"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l4 4" /></svg>
    <input type="search" value={value} placeholder={label} aria-label={label} onChange={event => onChange(event.target.value)} /></div>
}
export function Chips<T extends string>({ label, options, value, onChange, wrap }: { label: string; options: { id: T; label: ReactNode; count?: number }[]; value: T | T[]; onChange: (id: T) => void; wrap?: boolean }) {
  return <div className="b-chips" role="group" aria-label={label} data-wrap={wrap || undefined}>
    {options.map(option => <button key={option.id} type="button" aria-pressed={Array.isArray(value) ? value.includes(option.id) : value === option.id} onClick={() => onChange(option.id)}>{option.label}{!!option.count && <small>{option.count}</small>}</button>)}
  </div>
}
export const Note = ({ tone, action, children }: { tone?: Tone; action?: ReactNode; children: ReactNode }) => <div className="b-note" data-tone={tone}><span>{children}</span>{action}</div>
export const Plain = ({ onPress, children, disabled }: { onPress: () => void; children: ReactNode; disabled?: boolean }) => <button type="button" className="b-plain" disabled={disabled} onClick={onPress}>{children}</button>
export const Line = ({ title, children }: { title: ReactNode; children?: ReactNode }) => <div className="b-line"><h2>{title}</h2>{children}</div>
/** A section whose title has a button beside it. */
export const Part = ({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) => <section className="k-section"><Line title={title}>{action}</Line>{children}</section>
export const Facts = ({ rows }: { rows: [ReactNode, ReactNode][] }) => <dl className="b-facts">{rows.filter(([, value]) => value !== undefined && value !== null && value !== '' && value !== false).map(([label, value], n) => <React.Fragment key={n}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl>

/** What was read, or that it is being read, or why it could not be. */
export function Wait<T>({ live, children }: { live: Live<T>; children: (value: T) => ReactNode }) {
  if (live.value !== undefined) return <>{children(live.value)}</>
  if (live.error) return <Problem action={<Button onPress={live.again}>{t('Try again')}</Button>}>{problem(live.error)}</Problem>
  return <Loading>{t('One moment …')}</Loading>
}
export const Wrong = ({ children }: { children?: string }) => children ? <Problem>{children}</Problem> : null

/** A list and, beside or above it, what is chosen in it. */
export function Split({ list, detail, empty }: { list: ReactNode; detail?: ReactNode; empty?: ReactNode }) {
  const wide = useWide()
  if (!wide) return <main className="k-page">{detail ?? list}</main>
  return <main className="b-split"><div>{list}</div><div key={detail ? 'one' : 'none'}>{detail ?? <Empty title={empty ?? t('Choose something on the left')} />}</div></main>
}

/** Says where an area lives, when that is not Kami. */
export function Elsewhere({ area }: { area: string }) {
  const home = useArea(area)
  if (home?.home !== 'outside') return null
  return <Note tone="accent" action={home.link ? <Button className="b-small" onPress={() => void app.ui.open(home.link!)}>{t('Open {name}', { name: home.connectionName ?? '' })}</Button> : undefined}>{t('These records live in {name}. Change them there, or ask Kami to.', { name: home.connectionName ?? '' })}</Note>
}
export type From = { connection: string; id: string; link?: string; read?: string; left?: string }
/** A record that belongs to another program is only read here. One that moved to Kami only came from there. */
export const foreign = (record?: AppRecord | null) => { const from = (record?.value as { from?: From } | undefined)?.from; return from?.left ? undefined : from }

/** Says something to Kami in the chat of this app, or shows how. */
export async function tellKami(text: string) {
  const done = await app.chat.send(text).catch(() => 'unavailable' as const)
  if (done === 'unavailable') app.ui.message(t('Ask Kami in the chat: “{text}”', { text }))
}
